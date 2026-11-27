"""Read-only projections of the authorized Matrix directory, routes and current text."""
import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3
import sys
import time
import unicodedata
import uuid


CHAT = '-1003793107358'
PREFIX = f'agent:main:telegram:group:{CHAT}:'
LOCAL_PREFIX = 'gateway.local_policy.v1:'
STOCK_ID = re.compile(r'[0-9]{8}_[0-9]{6}_[a-f0-9]{8}')
LOCAL_ID = re.compile(r'local-[a-f0-9]{64}')
MAX_DIRECTORY_BYTES = 2 << 20
MAX_THREADS = 512
MAX_ROUTES = 4096
MAX_LOCAL = 2048  # bound the complete index (local IDs, pins and recency) below 1 MiB
PAGE_ROWS = 24
SCAN_ROWS = 128
INPUT_BYTES = 32 * 1024
TEXT_CHARS = 2000


def _gateway_owner(owner, message_id, thread):
    # gateway/run_turn_prepare: verify the namespace of a keyed delivery when
    # the writer supplied its UUIDv5 stamp. Keyless turns receive UUIDv4.
    if not isinstance(owner, str) or len(owner) != 36:
        return False
    try:
        value = uuid.UUID(owner)
    except ValueError:
        return False
    if str(value) != owner:
        return False
    if message_id is None:
        return value.version == 4
    if not isinstance(message_id, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', message_id):
        return False
    return any(value == uuid.uuid5(uuid.NAMESPACE_URL, json.dumps(
        ['telegram', profile, None, CHAT, str(thread), message_id])) for profile in (None, 'default'))


def _thread(value):
    if isinstance(value, str) and re.fullmatch(r'[1-9][0-9]{0,9}', value):
        n = int(value)
        if n < 2**31:
            return n
    return None


def _unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError('duplicate JSON field')
    return result


def _directory(profile):
    with (profile / 'channel_directory.json').open('rb') as source:
        data = source.read(MAX_DIRECTORY_BYTES + 1)
    if len(data) > MAX_DIRECTORY_BYTES:
        raise ValueError('directory exceeds limit')
    rows = json.loads(data.decode('utf-8'), object_pairs_hook=_unique_object)['platforms']['telegram']
    if not isinstance(rows, list) or len(rows) > 16384:
        raise ValueError('invalid directory')
    names = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError('invalid directory entry')
        key = row.get('id')
        if not isinstance(key, str) or not key.startswith(CHAT + ':'):
            continue
        thread = _thread(key[len(CHAT) + 1:])
        declared = _thread(row.get('thread_id'))
        if thread is None or declared != thread:
            # A malformed pair cannot bless either thread via another record.
            for n in (thread, declared):
                if n is not None:
                    names[n] = None
            continue
        name = row.get('name')
        if (row.get('type') != 'group' or not isinstance(name, str) or not name.strip()
                or len(name) > 256 or any(unicodedata.category(c) in ('Cc', 'Cs') or
                    unicodedata.bidirectional(c) in ('RLE', 'LRE', 'RLO', 'LRO', 'PDF', 'RLI', 'LRI', 'FSI', 'PDI')
                    for c in name) or len(name.encode('utf-8')) > 512):
            name = None
        names[thread] = name if names.get(thread, name) == name else None
    if len(names) > MAX_THREADS:
        raise ValueError('too many directory threads')
    return names


# Fetch only a thread slot, a per-user flag, and (when proven) a canonical target.
# An unthreaded group participant can have a numeric key suffix too: test the
# actual origin on BOTH sides of the route. Never use prev_session_id, search
# other transcripts, or substitute the latest session with the same peer stamp.
_ROUTES = '''
WITH scoped AS (
    SELECT session_key, substr(session_key, length(:prefix)+1) AS tail, entry_json AS e
    FROM gateway_routing WHERE scope=:scope AND (session_key=:key OR session_key GLOB :pattern)
), lanes AS (
    SELECT *, instr(tail, ':') AS split FROM scoped
)
SELECT CASE WHEN split THEN substr(tail, 1, split-1) ELSE tail END, split != 0,
    CASE WHEN split=0
        AND json_extract(e,'$.session_key')=lanes.session_key
        AND json_extract(e,'$.platform')='telegram' AND json_extract(e,'$.chat_type')='group'
        AND json_extract(e,'$.origin.platform')='telegram' AND json_extract(e,'$.origin.chat_type')='group'
        AND json_extract(e,'$.origin.chat_id')=:chat AND json_extract(e,'$.origin.thread_id')=tail
        AND json_extract(e,'$.transport_profile')='default'
        AND coalesce(json_extract(e,'$.origin.profile'),'default')='default'
        AND s.session_key=lanes.session_key AND s.source='telegram' AND s.chat_type='group'
        AND s.chat_id=:chat AND s.thread_id=tail AND s.profile_name='default' AND s.transport_profile='default'
        AND s.hidden=0 AND s.archived=0 AND s.ended_at IS NULL AND s.end_reason IS NULL
        AND json_extract(s.origin_json,'$.platform')='telegram' AND json_extract(s.origin_json,'$.chat_type')='group'
        AND coalesce(json_extract(s.origin_json,'$.profile'),'default')='default'
        AND json_extract(s.origin_json,'$.chat_id')=:chat AND json_extract(s.origin_json,'$.thread_id')=tail
        AND NOT EXISTS (SELECT 1 FROM json_tree(e) WHERE key IS NOT NULL
                        GROUP BY parent,key HAVING count(*)>1)
        AND NOT EXISTS (SELECT 1 FROM json_tree(s.origin_json) WHERE key IS NOT NULL
                        GROUP BY parent,key HAVING count(*)>1)
        AND NOT EXISTS (SELECT 1 FROM gateway_routing other
            WHERE (other.scope IS NOT :scope OR other.session_key IS NOT lanes.session_key)
            AND EXISTS (SELECT 1 FROM json_each(other.entry_json)
                        WHERE key='session_id' AND value=s.id))
    THEN s.id END
FROM lanes LEFT JOIN sessions s ON s.id=json_extract(e,'$.session_id') LIMIT :limit
'''


# A local-* shape alone includes cron. The immutable create receipt proves the
# creation surface even when peer refresh rewrites sessions.source to 'local'.
# Select identity fields only; the policy also stores the original launch request
# and potentially sensitive configuration, neither of which may leave SQLite.
_LOCAL = '''
WITH receipts AS (
    SELECT key, json_extract(value,'$.session_id') AS root,
        json_extract(value,'$.entry.session_id') AS target, json_extract(value,'$.route') AS route,
        json_extract(value,'$.request_id') AS request, json_extract(value,'$.principal_id') AS principal
    FROM state_meta WHERE key GLOB :pattern AND json_extract(value,'$.profile_id')=:profile
        AND json_extract(value,'$.policy.source') IN ('gui','desktop')
        AND json_extract(value,'$.entry.session_key')=json_extract(value,'$.route')
        AND json_extract(value,'$.entry.origin.platform')='local' AND json_extract(value,'$.entry.origin.chat_type')='dm'
        AND json_extract(value,'$.entry.origin.chat_id')=json_extract(value,'$.session_id')
        AND json_extract(value,'$.entry.origin.user_id')=json_extract(value,'$.principal_id')
)
SELECT r.root,r.principal,r.request,s.pinned,coalesce(s.last_activity_at,s.started_at) FROM receipts r
JOIN gateway_routing g ON g.scope='' AND g.session_key=r.route
JOIN sessions s ON s.id=r.target
WHERE r.key=:receipt || r.root AND r.route='agent:main:local:dm:' || r.root
    AND length(r.principal) BETWEEN 1 AND 256 AND r.principal!='cron-owner'
    AND length(r.request) BETWEEN 1 AND 256 AND r.request NOT GLOB 'cron:*' AND r.request NOT GLOB 'channels-fresh:*'
    AND json_extract(g.entry_json,'$.session_id')=r.target AND json_extract(g.entry_json,'$.session_key')=r.route
    AND json_extract(g.entry_json,'$.origin.platform')='local' AND json_extract(g.entry_json,'$.origin.chat_type')='dm'
    AND json_extract(g.entry_json,'$.origin.chat_id')=r.root AND json_extract(g.entry_json,'$.origin.user_id')=r.principal
    AND s.session_key=r.route AND s.chat_id=r.root AND s.chat_type='dm' AND s.user_id=r.principal
    AND s.profile_name='default' AND s.source IN ('gui','desktop','local') AND s.created_source='desktop'
    AND s.hidden=0 AND s.archived=0 AND s.thread_id IS NULL
LIMIT :limit
'''


@contextmanager
def _snapshot(profile):
    state = profile / 'state.db'
    # Do not create missing WAL sidecars. The production reader additionally
    # mounts all inputs read-only. immutable=1 would silently miss committed WAL.
    with state.open('rb') as header:
        if header.read(20)[18:20] == b'\x02\x02' and not all(
                state.with_name(state.name + suffix).is_file() for suffix in ('-shm', '-wal')):
            raise ValueError('WAL sidecars unavailable')
    with closing(sqlite3.connect(state.as_uri() + '?mode=ro', uri=True, timeout=2)) as db:
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA temp_store=MEMORY')
        deadline = time.monotonic() + 5
        db.set_progress_handler(lambda: time.monotonic() >= deadline, 8192)
        db.create_function('matrix_gateway_owner', 3, _gateway_owner, deterministic=True)
        db.execute('BEGIN')
        yield db


def _routes(db, profile, names, thread=None):
    key = PREFIX + ('' if thread is None else str(thread))
    pattern = PREFIX + '*' if thread is None else key + ':*'
    routes = {}
    for i, (slot, per_user, sid) in enumerate(db.execute(_ROUTES, {
            'scope': str(profile / 'sessions'), 'prefix': PREFIX, 'key': key,
            'pattern': pattern, 'chat': CHAT, 'limit': MAX_ROUTES + 1})):
        if i >= MAX_ROUTES:
            raise ValueError('too many routes')
        n = _thread(slot)
        if n in names:
            routes[n] = (sid if n not in routes and not per_user and
                         isinstance(sid, str) and STOCK_ID.fullmatch(sid) else None)
    return routes


def _cron_notes(db):
    # ponytail: bounded tail scan, use per-session indexed cursors if the profile exceeds it between polls.
    # Never select content. The admission identity survives transcript compaction.
    rows = db.execute('''
        SELECT session_id,timestamp,display_metadata
        FROM messages WHERE id>(SELECT coalesce(max(id),0)-8192 FROM messages)
        AND display_kind='internal_notification' AND length(display_metadata)<=4096
        ORDER BY id DESC
    ''')
    notes = []
    for sid, stamp, raw in rows:
        if not isinstance(sid, str) or not LOCAL_ID.fullmatch(sid):
            continue
        try:
            metadata = json.loads(raw)
            if any(isinstance(identity, str) and identity.startswith('["cron",')
                   for identity in metadata['completion_note']):
                admission = metadata['completion_admission']
                if isinstance(admission, str) and re.fullmatch(r'[a-f0-9]{32}', admission):
                    notes.append((sid, admission, stamp))
                    if len(notes) == 512:
                        break
        except (ValueError, TypeError, KeyError, RecursionError):
            continue
    return notes


def _reply_activity(db, since):
    # Same bounded tail as cron notes; only reply identity and timing leave Hermes.
    return [(sid, f'reply:{rowid}', stamp) for sid, rowid, stamp in db.execute('''
        SELECT session_id,id,timestamp FROM messages
        WHERE id>(SELECT coalesce(max(id),0)-8192 FROM messages)
          AND session_id GLOB 'local-*' AND role='assistant' AND active=1
          AND display_kind IS NULL AND tool_calls IS NULL AND length(trim(content))>0
          AND timestamp>=? ORDER BY id DESC LIMIT 512
    ''', (since,)) if LOCAL_ID.fullmatch(sid)]


def _project(profile):
    profile = profile.resolve(strict=True)
    names = _directory(profile)
    generated_at = time.time()
    with _snapshot(profile) as db:
        routes = _routes(db, profile, names)
        topics = [{'thread': n, 'name': names[n]}
                  for n, sid in sorted(routes.items()) if sid and names[n]]
        recent = {}
        pins = []
        for i, (sid, actor, request, pinned, stamp) in enumerate(db.execute(_LOCAL, {
                'profile': str(profile), 'receipt': LOCAL_PREFIX, 'pattern': LOCAL_PREFIX+'local-*',
                'limit': MAX_LOCAL + 1})):
            if i >= MAX_LOCAL:
                raise ValueError('too many local roots')
            if not all(isinstance(v, str) for v in (sid, actor, request)) or not LOCAL_ID.fullmatch(sid):
                continue
            if not isinstance(stamp, (float, int)) or not math.isfinite(stamp) or stamp < 0:
                continue
            identity = json.dumps([str(profile), actor, request], separators=(',', ':')).encode()
            if sid == 'local-' + hashlib.sha256(identity).hexdigest():
                recent[sid] = stamp
                if pinned == 1:
                    pins.append(sid)
        notes = _cron_notes(db)
        replies = _reply_activity(db, generated_at - 86400)
    snapshot = {'version': 2, 'profile_id': str(profile), 'chat_id': CHAT, 'topics': topics,
                'local': sorted(recent), 'pins': sorted(pins),
                'recent': recent, 'cron': notes, 'replies': replies, 'generated_at': generated_at}
    return snapshot, len(names), len(names.keys() - routes.keys())


def project(profile: Path):
    """Return the fixed-schema snapshot for the private publisher, or fail closed."""
    return _project(profile)[0]


# gateway/session_recovery._session_create_kwargs creates an empty reset target,
# with both these markers. Compression/branch publish copies of earlier turns
# WITHOUT a reliable per-row "introduced here" bit (even timestamps can be
# minted anew). Refuse those targets, not merely their flagged summary rows.
# The parent subquery is metadata-only. It never selects a transcript.
_SEGMENT = '''
SELECT s.started_at,s.transcript_revision,s.rewind_count,s.parent_session_id,
       json_extract(g.entry_json,'$.created_at')
FROM sessions s JOIN gateway_routing g ON g.scope=:scope AND g.session_key=s.session_key
WHERE s.id=:sid AND s.created_source='telegram'
    AND (model_config IS NULL OR json_type(model_config)='object')
    AND NOT EXISTS (SELECT 1 FROM json_each(s.model_config)
                    WHERE key IN ('_compressed_from','_branched_from','_delegate_from','_chat_adopted'))
    AND NOT EXISTS (SELECT 1 FROM json_each(s.model_config) GROUP BY key HAVING count(*)>1)
    AND (s.parent_session_id IS NULL AND json_type(s.model_config,'$._reset_from') IS NULL
        OR s.parent_session_id!=s.id AND json_extract(s.model_config,'$._reset_from')=s.parent_session_id
        AND EXISTS (SELECT 1 FROM sessions p WHERE p.id=s.parent_session_id
            AND p.ended_at IS NOT NULL AND p.end_reason IN
                ('session_reset','session_switch','daily','idle','suspended','resume_pending_expired')
            AND p.session_key=s.session_key AND p.source='telegram' AND p.chat_type='group'
            AND p.chat_id=s.chat_id AND p.thread_id=s.thread_id
            AND p.profile_name='default' AND p.transport_profile='default'
            AND json_extract(p.origin_json,'$.platform')='telegram'
            AND NOT EXISTS (SELECT 1 FROM json_tree(p.origin_json) WHERE key IS NOT NULL
                            GROUP BY parent,key HAVING count(*)>1)
            AND json_extract(p.origin_json,'$.chat_type')='group'
            AND json_extract(p.origin_json,'$.chat_id')=s.chat_id
            AND json_extract(p.origin_json,'$.thread_id')=s.thread_id
            AND coalesce(json_extract(p.origin_json,'$.profile'),'default')='default'))
'''


def _segment(db, sid, profile):
    row = db.execute(_SEGMENT, {'sid':sid, 'scope':str(profile/'sessions')}).fetchone()
    if not row or not isinstance(row[4], str):
        return None
    # _route_create / reset_session stamp the ID and entry from the same
    # datetime; the session INSERT follows. switch_session re-stamps the peer
    # columns but sets a *new* created_at AFTER that target's birth. Recovery
    # synthesizes created_at from started_at rounded to the nearest µs. Neither
    # is original-route evidence, even when the ID's seconds happen to match.
    try:
        created = datetime.fromisoformat(row[4])
        # The deployed gateway clock is UTC. Never guess a historic timezone
        # (even if a familiar offset would make the values line up).
        absolute = created if created.tzinfo else created.replace(tzinfo=timezone.utc)
        delay = row[0] - absolute.timestamp()
        if created.strftime('%Y%m%d_%H%M%S') != sid[:15] or not math.isfinite(delay) or delay <= 1e-6:
            return None
        peer_only = delay > 60
        if peer_only and created.tzinfo is not None:
            return None
    except (ValueError, TypeError, OverflowError, OSError):
        return None
    return row, peer_only


# A legacy naive creation clock alone cannot authorize a whole transcript.
# Allow only a user row independently stamped by this topic's actual
# Telegram delivery. _CANDIDATE verifies every gateway_input_owner via
# matrix_gateway_owner. No inference from a neighboring user to an assistant.
_KEYED = ''' AND m.role='user' AND m.platform_message_id IS NOT NULL AND
    CASE WHEN json_valid(m.display_metadata) THEN
        json_type(m.display_metadata,'$.gateway_input_owner')='text' END'''

# Only plain active, original display rows. Stock display_order is the first
# physical occurrence (possibly still NULL on legacy rows: never backfill it).
# display_metadata is a closed schema, validated inside SQLite; no metadata
# value is materialized in the reader. Unlike stock resume/compaction display,
# do not unwrap carriers, consult withheld/typed_ask fields, or render media.
_CANDIDATE = '''
m.role IN ('user','assistant') AND m.active=1 AND m.compacted=0 AND m._compressed_summary=0
AND m.observed=0 AND m.display_kind IS NULL
AND m.tool_calls IS NULL AND m.tool_call_id IS NULL AND m.tool_name IS NULL
AND m.effect_disposition IS NULL AND m.tool_call_uid IS NULL AND m.tool_call_uids IS NULL
AND m.absorbed_message_uids IS NULL AND (m.display_order IS NULL OR m.display_order=m.id)
AND (m.finish_reason IS NULL OR m.finish_reason IN ('stop','end_turn','completed'))
AND (m.display_metadata IS NULL OR CASE WHEN length(CAST(m.display_metadata AS BLOB))<=1024
        AND json_valid(m.display_metadata) THEN json_type(m.display_metadata)='object'
    AND NOT EXISTS (SELECT 1 FROM json_each(m.display_metadata) j
        WHERE NOT (m.role='user' AND (
            j.key='gateway_input_owner' AND j.type='text'
                AND matrix_gateway_owner(j.value,m.platform_message_id,:thread)
            OR j.key='reply_expected' AND j.type='true')))
    AND NOT EXISTS (SELECT 1 FROM json_each(m.display_metadata) GROUP BY key HAVING count(*)>1) END)
AND typeof(m.content)='text' AND length(CAST(m.content AS BLOB)) BETWEEN 1 AND :bytes
-- Stock commentary can cause display_content to differ from the persisted
-- assistant content. Omit unknown/non-final provider records; no sidecar is
-- ever returned to Python. Refuse large records instead of parsing them.
AND (m.codex_message_items IS NULL OR CASE WHEN length(CAST(m.codex_message_items AS BLOB))<=:bytes
    AND json_valid(m.codex_message_items)
    THEN json_type(m.codex_message_items)='array' AND NOT EXISTS (
        SELECT 1 FROM json_each(m.codex_message_items) j
        WHERE CASE WHEN j.type='object' THEN NOT (
            coalesce(json_extract(j.value,'$.type'),'')='message'
            AND coalesce(json_extract(j.value,'$.role'),'')='assistant'
            AND coalesce(json_extract(j.value,'$.phase'),'final') IN ('final','final_answer'))
        ELSE 1 END) END)
'''

_MARKUP = re.compile(r'[\[\]{}<>\\]|```|://|[A-Za-z0-9+/_=-]{64,}|(?:^|[^\w])(?:~?/|[A-Za-z]:\\)\S|'
                     r'(?i:\b(?:data|file|media|attachment):|\bBearer\s+|\b(?:www\.|https?:)|'
                     r'\b(?:api (?:call )?failed|provider authentication failed|non-retryable error|'
                     r'error code\s*:|http\s*[45]\d\d\b|unexpected status\s+\d+)|'
                     r'\b(?:system|developer|tool|reasoning|analysis|thinking)\s*:|'
                     r'\bassistant\s+to=|\bgateway_input_owner\b|'
                     r'\b(?:NO[_ ]REPLY|SILENT|HEARTBEAT_OK)\b|静默|沉默|审核)|'
                     r'agent:main:|local-[a-f0-9]{64}|\b[0-9]{8}_[0-9]{6}_[a-f0-9]{6,12}\b')
_SYSTEM_COPY = (
    'Continue from the compressed conversation context above.',
    "You've reached the maximum number of tool-calling iterations allowed.",
    'Your previous turn indicated a tool call but none was included.',
    'You just executed tool calls but returned an empty response.',
    'This turn did not complete. Some actions may already have run;',
    'Your request was not processed. Send it again if you still want me to carry it out.',
    'An automated delivery was interrupted and was not run again.',
    'Operation interrupted: waiting for model response (',
)


@lru_cache(maxsize=1)
def _redactor():
    # The shape passes used by the stock forced egress scrub. No process-local
    # vault registry exists here; do not hydrate secrets or read configuration.
    # -I ignores PYTHONPATH; trust only the deployed, read-only stock code,
    # never import a module beside the database or from a supplied profile.
    sys.path.insert(0, '/opt/hermes')
    try:
        from agent.redact import redact_credential_shapes
    finally:
        sys.path.pop(0)
    return redact_credential_shapes


def _viewer_text(raw, sender_length):
    # Inspect the ENTIRE bounded value before truncation. Never split a secret
    # at the display boundary, keep a partially masked token, or stringify a
    # structured body. The reserved stock prefix is a NUL (legacy: controls).
    if any(c not in '\n\t' and unicodedata.category(c) in ('Cc','Cf','Cs') for c in raw):
        return None
    if _redactor()(raw, force=True, redact_url_credentials=True) != raw:
        return None
    # gateway/session.label_shared_sender: drop only the exact persisted peer
    # label as compared inside SQL. No name/id is sent as a display field.
    text = raw[sender_length:].strip()
    if (not text or _MARKUP.search(text) or CHAT in text or text.startswith(_SYSTEM_COPY)
            or text.startswith('"') and text.endswith('"')):
        return None
    return text if len(text) <= TEXT_CHARS else text[:TEXT_CHARS-1] + '…'


def _page(db, sid, thread, before, peer_only):
    # Bound physical work, not just visible results: a tool-only interval
    # yields an advancing empty page, without decoding a single tool body.
    where = 'AND m.id < :before' if before else ''
    params = {'sid':sid, 'thread':thread, 'before':before, 'bytes':INPUT_BYTES}
    ids = [key for key, in db.execute(f'''SELECT m.id FROM messages m WHERE m.session_id=:sid
        {where} ORDER BY m.id DESC LIMIT {SCAN_ROWS+1}''', params)]
    if not ids:
        return [], 0
    floor = ids[min(SCAN_ROWS,len(ids))-1]
    rows = db.execute(f'''
        SELECT m.id,m.role,m.content,
            CASE WHEN m.role='user' AND substr(m.content,1,length(label))=label THEN length(label) ELSE 0 END
        FROM messages m CROSS JOIN (
            SELECT '[' || json_extract(origin_json,'$.user_name') || '] ' AS label
            FROM sessions WHERE id=:sid)
        WHERE m.session_id=:sid AND m.id BETWEEN :floor AND :ceiling
        AND {_CANDIDATE} {_KEYED if peer_only else ''}
        ORDER BY m.id DESC''', {**params, 'floor':floor, 'ceiling':ids[0]})
    last = floor if len(ids)>SCAN_ROWS else 0
    messages = []
    for key, role, content, sender_length in rows:
        text = _viewer_text(content, sender_length)
        if text:
            messages.append({'role':role, 'text':text, 'order':key})
            if len(messages) == PAGE_ROWS:
                last = key if key>ids[-1] else 0
                break
    messages.reverse()
    return messages, last


def history(profile, thread, before=0, epoch=''):
    if (type(thread) is not int or not 0 < thread < 2**31 or type(before) is not int
            or not 0 <= before < 2**63 or not isinstance(epoch, str)
            or not (epoch == '' if before == 0 else re.fullmatch(r'[0-9a-f]{64}', epoch))):
        raise ValueError('invalid position')
    profile = profile.resolve(strict=True)
    with _snapshot(profile) as db:
        names = _directory(profile)
        sid = _routes(db, profile, names, thread).get(thread) if names.get(thread) else None
        segment = _segment(db, sid, profile) if sid else None
        if not segment:
            raise ValueError('unproven segment')
        birth, peer_only = segment
        if peer_only and not db.execute('SELECT 1 FROM messages m WHERE m.session_id=:sid AND '+
                _CANDIDATE+_KEYED+' LIMIT 1', {'sid':sid, 'thread':thread, 'bytes':INPUT_BYTES}).fetchone():
            raise ValueError('no independently proven rows')
        # Stock conversation_revision for this physical target only; includes
        # appends, rewinds and in-place content / display metadata rewrites.
        state = (profile / 'state.db').stat()
        active = db.execute('SELECT count(*),max(id) FROM messages WHERE session_id=? AND active=1',
                            (sid,)).fetchone()
        identity = [str(profile), state.st_dev, state.st_ino, thread, sid, names[thread], *birth, peer_only, *active]
        current = hashlib.sha256(json.dumps(identity, separators=(',', ':')).encode()).hexdigest()
        if before and epoch != current:
            raise ValueError('source changed')
        messages, cursor = _page(db, sid, thread, before, peer_only)
        return {'messages':messages, 'before':cursor, 'epoch':current}


def history_counts(profile):
    profile = profile.resolve(strict=True)
    with _snapshot(profile) as db:
        names = _directory(profile)
        routes = _routes(db, profile, names)
        mapped = topics = empty = total = first = peer_topics = 0
        for n, sid in routes.items():
            if not sid or not names[n]:
                continue
            mapped += 1
            segment = _segment(db, sid, profile)
            if not segment:
                continue
            _, peer_only = segment
            count, = db.execute('SELECT count(*) FROM messages m WHERE m.session_id=:sid AND '+
                                _CANDIDATE+(_KEYED if peer_only else ''),
                                {'sid':sid, 'thread':n, 'bytes':INPUT_BYTES}).fetchone()
            if count:
                topics += 1
                peer_topics += peer_only
                total += count
                if n == 8:
                    first = len(_page(db, sid, n, 0, peer_only)[0])
            elif not peer_only:
                empty += 1
        return {'directory_threads':len(names), 'mapped_topics':mapped, 'denied_mapped_topics':mapped-topics-empty,
                'topics_without_candidate_rows':empty,
                'topics_with_candidate_rows':topics, 'candidate_rows':total,
                'peer_only_topics':peer_topics, 'initiating_thread_first_page_rows':first}


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse normally quotes an invalid argument, possibly private.
        self.exit(2)


def main():
    parser = _Parser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--dry-run', action='store_true', help='only counts and approved benign sample names (default)')
    mode.add_argument('--project', action='store_true', help='private publisher only: emit projected JSON')
    mode.add_argument('--history', nargs=3, metavar=('THREAD', 'BEFORE', 'EPOCH'),
                      help='private broker only: emit one exact projected page')
    mode.add_argument('--history-counts', action='store_true', help='aggregate coverage only; no text emitted')
    parser.add_argument('profile', type=Path, nargs='?', default=Path('/opt/data'))
    args = parser.parse_args()
    if args.history or args.history_counts:
        try:
            if args.history_counts:
                result = history_counts(args.profile)
            else:
                thread, before, epoch = args.history
                result = history(args.profile, int(thread), int(before), '' if epoch == '-' else epoch)
            frame = json.dumps(result, ensure_ascii=False, separators=(',', ':')).encode()
        except Exception:
            # No SQLite exception, private path, bad value, or partial
            # page on either pipe. No fallback to a native history RPC.
            return 1
        sys.stdout.buffer.write(frame + b'\n')
        return 0
    try:
        result, directory_count, missing = _project(args.profile)
    except (OSError, ValueError, KeyError, TypeError, RecursionError, sqlite3.Error):
        print('Matrix metadata unavailable; no projection emitted.', file=sys.stderr)
        return 1
    if not args.project:
        topics = result['topics']
        result = {'directory_threads': directory_count, 'without_route': missing,
                  'mapped': len(topics), 'excluded_or_ambiguous': directory_count - missing - len(topics),
                  'local_roots': len(result['local']), 'samples': [r['name'] for r in topics
                      if r['thread'] in (1, 8) and r['name'] == f"The Matrix / topic {r['thread']}"]}
    print(json.dumps(result, ensure_ascii=False, separators=(',', ':')))
    return 0


if __name__ == '__main__':
    sys.exit(main())
