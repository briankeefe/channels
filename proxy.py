"""Serve the static Channels UI and only its stock Webapp routes, on IPv4 loopback."""
import argparse
import asyncio
import base64
import binascii
import fcntl
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

from aiohttp import (ClientError, ClientSession, ClientTimeout, DummyCookieJar, TraceConfig,
                     WSServerHandshakeError, WSMsgType, web)
from multidict import CIMultiDict

ROOT = Path(__file__).resolve().parent
ASSETS = {
    'index.html', 'ui.js', 'channels-view.js', 'hermes-client.js', 'appearance.js',
    'style.css', 'appearance.css', 'channel-drawer.css', 'dialogs.css', 'margin-notes.css', 'channels-shell.css',
    'margin-newsreader.woff2', 'margin-commissioner.woff2',
}
# No wildcard prefix, launch links, native token exchange, settings or filesystem API.
AUTH = {
    ('GET', '/login'): {'next'}, ('GET', '/auth/login'): {'provider', 'next'},
    ('GET', '/auth/callback'): {'code', 'state', 'error', 'error_description', 'iss', 'session_state'},
    ('POST', '/auth/password-login'): set(), ('POST', '/auth/logout'): set(),
    ('GET', '/api/auth/me'): set(), ('POST', '/api/auth/ws-ticket'): set(),
}
MEDIA = re.compile(r'/media/(?:(images)/([A-Za-z0-9][A-Za-z0-9_.-]{0,160}\.(?:png|jpe?g|gif|webp))|'
                   r'(videos)/([A-Za-z0-9][A-Za-z0-9_.-]{0,160}\.(?:mp4|webm)))')
IMAGE_BYTES = 5 << 20
IMAGE_LIMIT = 3
IMAGE_TYPES = {'png': 'image/png', 'jpg': 'image/jpeg', 'gif': 'image/gif', 'webp': 'image/webp'}
SUBMISSION = r'[a-f0-9]{32}'
DIGEST = r'[a-f0-9]{64}'
CHANNEL_IMAGE = rf'dashboard_[0-9]{{8}}_[0-9]{{6}}_[a-f0-9]{{8}}_channels_([01])_({DIGEST})\.(png|jpg|gif|webp)'
STAGED_IMAGE = re.compile(rf'([01])/({CHANNEL_IMAGE})/({DIGEST})')
IMAGE_UPLOAD = re.compile(rf'/media/uploads/({SUBMISSION})/([01])')
IMAGE_INPUT = re.compile(rf'/media/inputs/({SUBMISSION})/({DIGEST})/({CHANNEL_IMAGE})')
VISION_NOTE = re.compile(r"\[The user sent an image(?:~ Here's what I can see| but I couldn't quite see it|"
                         r" but something went wrong)[\s\S]*?image_url: ([^\r\n\]]+?)(?: ~)?\](?:\n\n|\Z)")
IMAGE_HEADERS = {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
                 'X-Content-Type-Options': 'nosniff'}
STAGING = ('cache/images', 'image_cache')
# The stock socket also accepts terminal/editor/provider controls. Route the small
# browser dialect, not the whole operator RPC surface or caller-selected profiles.
RPC = {
    'runtime.describe': set(),
    'session.list': {'scope', 'limit', 'cursor', 'picker'},
    'session.create': {'source', 'request_id'},
    'session.mutate': {'session_id', 'request_id', 'operation', 'expected_revision', 'payload', 'expected_target'},
    'session.resume': {'session_id', 'omit_messages'},
    'session.events.since': {'session_id', 'last_sequence', 'replay_epoch'},
    'session.transcript': {'session_id', 'order', 'limit', 'cursor'},
    'prompt.submit': {'topic_id', 'expected_target', 'session_id', 'text', 'submission_id', 'images'},
    'prompt.receipt': {'session_id', 'admission_id', 'include_result'},
    'session.interrupt': {'topic_id', 'expected_target', 'session_id', 'execution_generation'},
    'topic.history': {'session_id'},
    'topic.telegram_history': {'session_id', 'cursor'},
    'topic.fresh': {'session_id', 'expected_target'},
    'topic.initialize': {'session_id', 'expected_target'},
    'topic.metadata': {'session_id', 'expected_target', 'operation', 'payload'},
}
PROTOCOL = 'hermes-gateway-v1'
REQUEST_HEADERS = {'host', 'origin', 'cookie', 'content-type', 'range', 'if-range', 'accept',
                   'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest'}
RESPONSE_HEADERS = {'content-type', 'content-length', 'content-range', 'accept-ranges', 'location',
                    'content-disposition', 'set-cookie', 'www-authenticate', 'content-security-policy',
                    'x-frame-options', 'retry-after', 'last-modified', 'etag'}


def select_headers(source, allowed):
    # Preserve separate Set-Cookie fields, including rotations and logout deletions.
    return CIMultiDict((k, v) for k, v in source.items() if k.lower() in allowed)


LOCAL = re.compile(r'local-[a-f0-9]{64}')
NATIVE = re.compile(r'topic-[a-f0-9]{32}')
EMPTY = re.compile(r'empty-[a-f0-9]{32}')
MATRIX_CHAT = '-1003793107358'


def valid_label(text, limit):
    return (isinstance(text, str) and 0 < len(text) <= limit and bool(text.strip())
            and not any(unicodedata.category(c) in ('Cc', 'Cs') or unicodedata.bidirectional(c) in
                        ('RLE', 'LRE', 'RLO', 'LRO', 'PDF', 'RLI', 'LRI', 'FSI', 'PDI') for c in text))


class Refusal(Exception):
    def __init__(self, reason):
        self.error = {'code': -32001, 'message': reason.replace('_', ' '), 'data': {'reason': reason}}


def image_matches(mime, data):
    if mime == 'image/jpeg':
        return data.startswith(b'\xff\xd8\xff')
    if mime == 'image/png':
        return data.startswith(b'\x89PNG\r\n\x1a\n')
    if mime == 'image/gif':
        return data.startswith((b'GIF87a', b'GIF89a'))
    return mime == 'image/webp' and data.startswith(b'RIFF') and data[8:12] == b'WEBP'


class ImageAttachments:
    """Stock owns bytes, staging and admission. The proxy only issues scoped references."""
    def __init__(self, profile, key):
        self.profile, self.key = profile, key
        self.retained = profile / 'cache/documents/native-inputs'
        self.path = re.compile(re.escape(str(self.retained)) + rf'/({DIGEST})/({CHANNEL_IMAGE})')

    def sign(self, value):
        return hmac.digest(self.key, value.encode('ascii'), 'sha256').hex()

    def admission(self, uploads, submission, caption):
        if (not isinstance(submission, str) or not re.fullmatch(SUBMISSION, submission) or
                not isinstance(uploads, list) or not 1 <= len(uploads) <= IMAGE_LIMIT):
            raise Refusal('invalid_images')
        attachments = []
        for upload in uploads:
            match = STAGED_IMAGE.fullmatch(upload) if isinstance(upload, str) else None
            if not match:
                raise Refusal('invalid_images')
            layout, name, flag, _, ext, mac = match.groups()
            if flag != caption or not hmac.compare_digest(mac, self.sign(f'stage:{submission}:{layout}/{name}')):
                raise Refusal('invalid_images')
            attachments.append({'path': str(self.profile / STAGING[int(layout)] / name), 'mime': IMAGE_TYPES[ext]})
        return attachments

    async def upload(self, req, client, upstream, headers, submission, caption):
        mime = req.headers.get('Content-Type')
        if mime not in IMAGE_TYPES.values() or 'Content-Encoding' in req.headers:
            raise web.HTTPUnsupportedMediaType()
        length = req.content_length
        if length is None or length <= 0:
            raise web.HTTPBadRequest()
        if length > IMAGE_BYTES:
            raise web.HTTPRequestEntityTooLarge(max_size=IMAGE_BYTES, actual_size=length)
        try:
            async with asyncio.timeout(15):
                data = await req.content.readexactly(length)
        except asyncio.IncompleteReadError:
            raise web.HTTPBadRequest() from None
        if not image_matches(mime, data):
            raise web.HTTPUnsupportedMediaType()
        digest = hashlib.sha256(data).hexdigest()
        stem = f'channels_{caption}_{self.sign(f"input:{submission}:{caption}:{digest}")}'
        payload = {'data_url': 'data:' + mime + ';base64,' + base64.b64encode(data).decode('ascii'),
                   'filename': stem}
        headers = CIMultiDict(headers)
        headers['Content-Type'] = 'application/json'
        async with client.post(upstream + '/api/chat/image-upload', headers=headers, json=payload,
                               allow_redirects=False) as stock:
            if stock.status in (401, 403):
                return web.Response(status=stock.status, headers=IMAGE_HEADERS)
            if stock.status != 200:
                raise web.HTTPBadGateway()
            result = await stock.json()
        if not isinstance(result, dict):
            raise web.HTTPBadGateway()
        name = result.get('name')
        match = re.fullmatch(CHANNEL_IMAGE, name) if isinstance(name, str) else None
        if (result.get('ok') is not True or not match or not name.endswith(f'_{stem}.{match[3]}') or
                IMAGE_TYPES[match[3]] != mime or result.get('bytes') != length or result.get('mime_type') != mime):
            raise web.HTTPBadGateway()
        for index, directory in enumerate(STAGING):
            if result.get('path') == str(self.profile / directory / name):
                value = f'{index}/{name}'
                mac = self.sign(f'stage:{submission}:{value}')
                return web.json_response({'upload': f'{value}/{mac}'}, headers=IMAGE_HEADERS)
        raise web.HTTPBadGateway()

    def input_valid(self, submission, digest, flag, mac):
        return hmac.compare_digest(mac, self.sign(f'input:{submission}:{flag}:{digest}'))

    def project(self, result):
        """Show only stock user-row references to bytes staged by Channels for that submission."""
        for row in result['rows']:
            row.pop('channel_images', None)
            if row.get('role') != 'user' or row.get('row_kind') != 'message' or row.get('truncated'):
                continue
            metadata = row.get('display_metadata')
            submission = metadata.get('submission_id') if isinstance(metadata, dict) else None
            raw = row.get('text')
            if not isinstance(submission, str) or not re.fullmatch(SUBMISSION, submission) or not isinstance(raw, str):
                continue
            def ref(path):
                m = self.path.fullmatch(path)
                if m and self.input_valid(submission, m[1], m[3], m[4]):
                    return m
                return None
            paths = []
            # Native vision: the stock projection keeps either @image lines or the
            # native hint suffix and one [screenshot] stand-in per stored image.
            if not any(tag in raw for tag in ('@image:', '[Image attached at: ', '[The user sent an image')):
                continue
            lines = raw.split('\n')
            end = len(lines)
            while end and lines[end - 1] == '[screenshot]':
                end -= 1
            screenshots = len(lines) - end
            while end and len(paths) <= IMAGE_LIMIT:
                line = lines[end - 1]
                if line.startswith('@image:'):
                    path = line[7:]
                    if len(path) > 1 and path[0] in '`"\'' and path[-1] == path[0]:
                        path = path[1:-1]
                elif line.startswith('[Image attached at: ') and line.endswith(']'):
                    path = line[20:-1]
                else:
                    break
                match = ref(path)
                if not match:
                    break
                paths.append(match)
                end -= 1
            if paths and screenshots in (0, len(paths)):
                paths.reverse()
                caption = '\n'.join(lines[:end]).rstrip('\n')
            else:
                # Stock's text-mode vision prepends descriptions instead of native parts.
                paths, caption = [], raw
                while len(paths) <= IMAGE_LIMIT and (note := VISION_NOTE.match(caption)):
                    match = ref(note[1])
                    if not match:
                        break
                    paths.append(match)
                    caption = caption[note.end():]
            if 1 <= len(paths) <= IMAGE_LIMIT and all(m[3] == paths[0][3] for m in paths):
                row['text'] = caption if paths[0][3] == '1' else ''
                row['channel_images'] = [
                    {'url': f'/media/inputs/{submission}/{m[1]}/{m[2]}',
                     'name': f'Attached image {i}', 'type': IMAGE_TYPES[m[5]]}
                    for i, m in enumerate(paths, 1)
                ]

    async def read(self, client, upstream, headers, submission, digest, name, flag, mac, ext):
        if not self.input_valid(submission, digest, flag, mac):
            raise web.HTTPNotFound()
        path = str(self.retained / digest / name)
        async with client.get(upstream + '/api/media', params={'path': path}, headers=headers,
                              allow_redirects=False) as stock:
            if stock.status in (401, 403, 404):
                return web.Response(status=stock.status, headers=IMAGE_HEADERS)
            if stock.status != 200 or not 0 < (stock.content_length or 0) <= ((IMAGE_BYTES + 2) // 3) * 4 + 128:
                raise web.HTTPBadGateway()
            body = await stock.json()
        mime = IMAGE_TYPES[ext]
        prefix = f'data:{mime};base64,'
        payload = body.get('data_url') if isinstance(body, dict) else None
        if not isinstance(payload, str) or not payload.startswith(prefix):
            raise web.HTTPBadGateway()
        try:
            raw = base64.b64decode(payload[len(prefix):], validate=True)
        except binascii.Error:
            raise web.HTTPBadGateway() from None
        if (not 0 < len(raw) <= IMAGE_BYTES or not image_matches(mime, raw) or
                hashlib.sha256(raw).hexdigest() != digest):
            raise web.HTTPBadGateway()
        return web.Response(body=raw, content_type=mime, headers=IMAGE_HEADERS)


class MatrixIndex:
    """Read only the atomically published, restricted index; never open a Hermes store here."""
    def __init__(self, path, profile):
        self.profile = profile
        self.path = path
        self.stamp = None
        self.generated = 0
        self.local = frozenset()
        self.pins = frozenset()
        self.recent = {}
        self.rows = {}

    def refresh(self):
        if self.path is None:
            return False
        try:
            info = self.path.stat()
            stamp = (info.st_ino, info.st_mtime_ns)
            if stamp != self.stamp:
                if info.st_size > 1 << 20:
                    return False
                data = json.loads(self.path.read_bytes())
                if (data['version'] != 2 or data['chat_id'] != MATRIX_CHAT or data['profile_id'] != self.profile
                        or not isinstance(data['local'], list) or not isinstance(data['topics'], list)):
                    return False
                local = frozenset(data['local'])
                if not all(LOCAL.fullmatch(sid) for sid in local):
                    return False
                pins = frozenset(data.get('pins', ()))
                if not pins <= local:
                    return False
                recent = data.get('recent', {})
                if not isinstance(recent, dict) or not recent.keys() <= local or not all(
                        type(t) in (int, float) and t >= 0 for t in recent.values()):
                    return False
                rows = {}
                for row in data['topics']:
                    thread, name = row['thread'], row['name']
                    if (row.keys() != {'thread', 'name'} or type(thread) is not int or not 0 < thread < 2**31
                            or thread in rows or not valid_label(name, 256)):
                        return False
                    # channel_directory._session_entry_name emits "<chat> / topic <id>"
                    # when the actual topic name is unknown. Aliases can be plain names.
                    label = name.removeprefix('The Matrix / ').strip()
                    generic = name.rsplit(' / ', 1)[-1].strip().casefold() == f'topic {thread}'
                    rows[thread] = ((f'Topic {thread}', 'fallback') if not label or generic
                                    else (label, 'directory'))
                self.generated = float(data['generated_at'])
                self.pins = pins
                self.recent = recent
                self.stamp, self.local, self.rows = stamp, local, rows
            return 0 <= time.time() - self.generated < 150
        except (OSError, KeyError, ValueError, TypeError, RecursionError):
            return False


class Topics:
    """Private metadata and links, never message content. Stock owns every execution."""
    def __init__(self, path, matrix, profile, history_socket=None):
        self.profile = str(profile)
        self.matrix = MatrixIndex(matrix, self.profile)
        self.history_socket = history_socket
        self.imported_stamp = None
        self.file = os.fdopen(os.open(path, os.O_RDWR | os.O_CREAT, 0o600), 'r+b')
        fcntl.flock(self.file, fcntl.LOCK_EX | fcntl.LOCK_NB)  # one serving proxy per registry
        self.db = sqlite3.connect(path)
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS segments (
                topic TEXT NOT NULL, segment TEXT NOT NULL UNIQUE, recent REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS topic_segments ON segments(topic);
            CREATE TABLE IF NOT EXISTS web_roots (id TEXT PRIMARY KEY, created REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS picker_updates (id TEXT PRIMARY KEY, pinned INTEGER, pin_time REAL, recent REAL);
            CREATE TABLE IF NOT EXISTS registry_owner (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1), profile TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS image_authority (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1), secret BLOB NOT NULL CHECK(length(secret)=32)
            );
            CREATE TABLE IF NOT EXISTS native_topics (
                id TEXT PRIMARY KEY NOT NULL, chat_id TEXT NOT NULL, thread INTEGER NOT NULL,
                title TEXT NOT NULL, name_source TEXT NOT NULL CHECK(name_source IN ('fallback','directory','custom')),
                pinned INTEGER NOT NULL DEFAULT 0, recent REAL NOT NULL DEFAULT 0, empty_target TEXT NOT NULL,
                UNIQUE(chat_id, thread)
            );
        ''')
        with self.db:
            self.db.execute('INSERT OR IGNORE INTO registry_owner VALUES(1,?)', (self.profile,))
            if self.db.execute('SELECT profile FROM registry_owner WHERE singleton=1').fetchone() != (self.profile,):
                raise ValueError('topic registry belongs to another profile')
            key = self.db.execute('SELECT secret FROM image_authority WHERE singleton=1').fetchone()
            if key is None:
                key = (secrets.token_bytes(32),)
                self.db.execute('INSERT INTO image_authority VALUES(1,?)', key)
        self.images = ImageAttachments(profile, key[0])
        self.refresh()
        self.lock = asyncio.Lock()
        self.peers = set()

    def refresh(self):
        index = self.matrix
        if not index.refresh():
            return False
        if index.stamp != self.imported_stamp:
            with self.db:
                self.db.executemany('''
                    INSERT INTO native_topics(id, chat_id, thread, title, name_source, empty_target)
                    VALUES('topic-'||lower(hex(randomblob(16))), ?, ?, ?, ?, 'empty-'||lower(hex(randomblob(16))))
                    ON CONFLICT(chat_id,thread) DO UPDATE SET title=excluded.title,name_source=excluded.name_source
                    WHERE name_source!='custom' AND (title!=excluded.title OR name_source!=excluded.name_source)
                ''', ((MATRIX_CHAT, thread, title, source) for thread, (title, source) in index.rows.items()))
            self.imported_stamp = index.stamp
        return True

    def native_rows(self):
        return [dict(session_id=root, title=title, name_source=source, pinned=bool(pin), last_active_at=recent)
                for root, title, source, pin, recent in self.db.execute('''
                    SELECT id,title,name_source,pinned,MAX(recent,COALESCE(
                        (SELECT MAX(s.recent) FROM segments s WHERE s.topic=n.id),0))
                    FROM native_topics n ORDER BY thread
                ''')]

    def history(self, root):
        segments = [] if NATIVE.fullmatch(root) else [root]
        segments.extend(r[0] for r in self.db.execute(
            'SELECT segment FROM segments WHERE topic=? ORDER BY rowid', (root,)))
        return segments

    def current(self, root):
        row = self.db.execute('SELECT segment FROM segments WHERE topic=? ORDER BY rowid DESC LIMIT 1', (root,)).fetchone()
        if row:
            return row[0]
        if NATIVE.fullmatch(root):
            row = self.db.execute('SELECT empty_target FROM native_topics WHERE id=?', (root,)).fetchone()
            if not row:
                raise Refusal('topic_not_listed')
            return row[0]
        return root

    def hidden(self, sid):
        return self.db.execute('SELECT 1 FROM segments WHERE segment=?', (sid,)).fetchone() is not None

    async def changed(self, root):
        frame = {'jsonrpc': '2.0', 'method': 'topic.changed', 'params': {'session_id': root}}
        await asyncio.gather(*(p.browser.send_json(frame) for p in self.peers
                               if p.profile == self.profile and root in p.listed), return_exceptions=True)

    def close(self):
        self.db.close()
        self.file.close()


class ChannelSocket:
    """One ticketed stock socket. Events pass through while a bounded request is in flight."""
    def __init__(self, browser, stock, topics):
        self.browser, self.stock, self.topics = browser, stock, topics
        self.listed = set()
        self.children = {}
        self.missing_live = set()
        self.stock_gui = set()
        self.seq = 0
        self.pending = None
        self.profile = None
        # One opaque continuation per owner socket. No content, Telegram session ID or row ID in browser storage.
        self.history_cursor = None

    async def read_stock(self):
        async for msg in self.stock:
            if msg.type != WSMsgType.TEXT:
                break
            frame = json.loads(msg.data)
            if 'method' in frame:
                sid = frame.get('params', {}).get('session_id')
                if (frame['method'] == 'event' and self.profile == self.topics.profile
                        and (sid in self.listed or sid in self.children)):
                    await self.browser.send_str(msg.data)
            elif self.pending and not self.pending.done() and frame.get('id') == str(self.seq):
                self.pending.set_result(frame)

    async def call(self, method, params):
        self.seq += 1
        self.pending = asyncio.get_running_loop().create_future()
        await self.stock.send_json({'jsonrpc': '2.0', 'id': str(self.seq), 'method': method, 'params': params})
        frame = await asyncio.wait_for(self.pending, 25)
        if 'error' in frame:
            exc = Refusal('stock_refused')
            exc.error = frame['error']
            raise exc
        return frame['result']

    async def telegram_history(self, root, params, fresh):
        continuation, self.history_cursor = self.history_cursor, None
        if not NATIVE.fullmatch(root) or not fresh or not self.topics.history_socket:
            raise Refusal('telegram_history_unavailable')
        row = self.topics.db.execute('SELECT thread FROM native_topics WHERE id=? AND chat_id=?',
                                     (root, MATRIX_CHAT)).fetchone()
        if row is None or row[0] not in self.topics.matrix.rows:
            raise Refusal('telegram_history_unavailable')
        before, epoch = 0, ''
        if 'cursor' in params:
            if not continuation or continuation[:2] != (root, params['cursor']):
                raise Refusal('telegram_history_unavailable')
            _, _, before, epoch = continuation
        # The broker rechecks the directory, route, session and rows in the read-only worker.
        # Neither registry membership nor the last publication authorizes a historical segment.
        try:
            async with asyncio.timeout(18):
                reader, writer = await asyncio.open_unix_connection(self.topics.history_socket, limit=384*1024)
                try:
                    writer.write(json.dumps(dict(profile=self.profile, thread=row[0], before=before, epoch=epoch)).encode()+b'\n')
                    await writer.drain()
                    page = json.loads(await reader.readline())
                finally:
                    writer.close()
                    await writer.wait_closed()
            if not isinstance(page, dict) or page.keys() != {'messages', 'before', 'epoch'}:
                raise ValueError()
            msgs, older, version = page['messages'], page['before'], page['epoch']
            if (not isinstance(msgs, list) or len(msgs)>24 or not isinstance(version, str)
                    or not re.fullmatch('[0-9a-f]{64}', version) or (epoch and version!=epoch)
                    or type(older) is not int or not 0 <= older < (before or 2**63)
                    or any(not isinstance(m, dict) or m.keys() != {'role','text','order'} or
                           type(m['order']) is not int or not 0 < m['order'] < 2**53 or
                           m['role'] not in ('user','assistant') or not isinstance(m['text'], str)
                           or not 0 < len(m['text']) <= 2000 for m in msgs)):
                raise ValueError()
        except (OSError, ValueError, KeyError, TypeError, RecursionError):
            raise Refusal('telegram_history_unavailable') from None
        token = None
        if older:
            token = secrets.token_hex(16)
            self.history_cursor = (root, token, older, version)
        return {'messages': msgs, 'cursor': token}

    def allowed_root(self, root, fresh):
        index = self.topics.matrix
        if not index.path or (root in index.local if fresh else root in self.stock_gui):
            return True
        # Bridge new Webapp creations until the publisher's next snapshot. Once that
        # snapshot covers creation, it wins even on a socket that had listed the old root.
        return self.topics.db.execute('SELECT 1 FROM web_roots WHERE id=? AND created>=?',
                                      (root, index.generated)).fetchone() is not None

    async def add_segment(self, root, active):
        # Lost create reply or crash before INSERT retries the identical hidden binding.
        fresh = await self.call('session.create', {'source': 'gui', 'hidden': True,
                                'request_id': 'channels-fresh:' + root + ':' + active})
        child = fresh['session_id']
        if (not LOCAL.fullmatch(child) or child != fresh['stored_session_id'] or child == active
                or fresh['message_count'] or fresh['pending'] or fresh['running'] or self.topics.hidden(child)):
            raise Refusal('fresh_context_unconfirmed')
        with self.topics.db:
            self.topics.db.execute('INSERT INTO segments VALUES(?,?,?)', (root, child, time.time()))
        self.children[child] = root
        return {'target': child}

    async def update_topic(self, method, root, sid, params):
        """Fence local and stock writes together; no other socket can rotate the target mid-admission."""
        topics, db = self.topics, self.topics.db
        async with topics.lock:
            active = topics.current(root)
            if params.pop('expected_target', None) != active or (
                    method in ('prompt.submit', 'session.interrupt') and sid != active):
                raise Refusal('stale_topic')
            if method == 'topic.metadata':
                with db:
                    if params['operation'] == 'rename':
                        db.execute("UPDATE native_topics SET title=?,name_source='custom' WHERE id=?",
                                   (params['payload']['title'].strip(), root))
                    else:
                        db.execute('UPDATE native_topics SET pinned=? WHERE id=?', (params['payload']['pinned'], root))
                result = {'session_id': root}
            elif method == 'topic.initialize':
                if not EMPTY.fullmatch(active):
                    raise Refusal('stale_topic')
                result = await self.add_segment(root, active)
            elif method == 'topic.fresh':
                if EMPTY.fullmatch(active):
                    # No old conversation to preserve. Invalidate stale mounts without creating any stock session.
                    target = 'empty-' + secrets.token_hex(16)
                    with db:
                        db.execute('UPDATE native_topics SET empty_target=?,recent=? WHERE id=?',
                                   (target, time.time(), root))
                    result = {'target': target}
                else:
                    snap = await self.call('session.resume', {'session_id': active, 'omit_messages': True})
                    if snap['session_id'] != active or snap['running'] or any(
                            p['status'] != 'terminal' for p in snap['pending']):
                        raise Refusal('topic_busy')
                    result = await self.add_segment(root, active)
            else:
                if method == 'prompt.submit':
                    text = params.get('text')
                    if not isinstance(text, str):
                        raise Refusal('invalid_params')
                    if 'images' in params:
                        params['attachments'] = topics.images.admission(params.pop('images'),
                            params.get('submission_id'), '1' if text.strip() else '0')
                result = await self.call(method, params)
                with db:
                    if method == 'prompt.submit' and active != root:
                        db.execute('UPDATE segments SET recent=? WHERE segment=?', (time.time(), active))
                    elif topics.matrix.path and method == 'prompt.submit':
                        db.execute('INSERT INTO picker_updates(id,recent) VALUES(?,?) '
                                   'ON CONFLICT(id) DO UPDATE SET recent=excluded.recent', (root, time.time()))
                    elif topics.matrix.path and method == 'session.mutate' and params['operation'] == 'sidebar':
                        db.execute('INSERT INTO picker_updates(id,pinned,pin_time) VALUES(?,?,?) '
                                   'ON CONFLICT(id) DO UPDATE SET pinned=excluded.pinned,pin_time=excluded.pin_time',
                                   (root, params['payload']['pinned'], time.time()))
        await topics.changed(root)
        return result

    async def dispatch(self, method, params):
        if method not in RPC or not isinstance(params, dict) or params.keys() - RPC[method]:
            raise Refusal('invalid_params')
        if method == 'runtime.describe':
            result = await self.call(method, params)
            self.profile = result.get('profile_id')
            return result
        if self.profile is None:
            self.profile = (await self.call('runtime.describe', {})).get('profile_id')
        if self.profile != self.topics.profile:
            raise Refusal('profile_mismatch')
        index = self.topics.matrix
        sid = params.get('session_id')
        if 'session_id' in RPC[method] and (not isinstance(sid, str) or not (
                LOCAL.fullmatch(sid) or method.startswith('topic.') and NATIVE.fullmatch(sid))):
            raise Refusal('invalid_params')
        fresh_index = self.topics.refresh() if index.path and (sid or method == 'session.list') else False
        if sid:
            # A hidden segment is never a root. The per-socket map is populated only
            # by a listed topic's history, initialize or fresh, never by its stock shape.
            root = self.children.get(sid, sid)
            if (root not in self.listed or not (NATIVE.fullmatch(root) or self.allowed_root(root, fresh_index))
                    or (method.startswith('topic.') or method == 'session.mutate') and sid != root
                    or method in ('prompt.submit', 'session.interrupt') and params.pop('topic_id', sid) != root):
                raise Refusal('topic_not_listed')
            if method in ('topic.initialize', 'topic.metadata') and not NATIVE.fullmatch(root):
                raise Refusal('invalid_params')
        if method == 'session.create' and (params.get('source') != 'gui' or
                not isinstance(params.get('request_id'), str) or not re.fullmatch('[a-f0-9]{32}', params['request_id'])):
            raise Refusal('invalid_params')
        if method in ('session.mutate', 'topic.metadata'):
            payload = params.get('payload')
            op = params.get('operation')
            if not isinstance(payload, dict) or not (
                op == 'rename' and payload.keys() == {'title'} and isinstance(payload['title'], str)
                or op == 'sidebar' and payload.keys() == {'pinned'} and type(payload['pinned']) is bool
            ):
                raise Refusal('invalid_params')
            if method == 'topic.metadata' and op == 'rename' and not valid_label(payload['title'], 100):
                raise Refusal('invalid_params')
        if method == 'topic.telegram_history':
            return await self.telegram_history(root, params, fresh_index)
        if method == 'topic.history':
            segments = self.topics.history(root)
            self.children.update((child, root) for child in segments if child != root)
            result = {'segments': segments}
            if NATIVE.fullmatch(root):
                result['target'] = segments[-1] if segments else self.topics.current(root)
            return result
        if 'expected_target' in RPC[method]:
            return await self.update_topic(method, root, sid, params)
        if method == 'session.list' and index.path:
            # Picker mode would read first prompts/latest replies for cron and messaging lanes.
            # Request the metadata-only stock inventory; pins/activity come from the local projection.
            params.pop('picker', None)
        result = await self.call(method, params)
        if method in ('session.resume', 'session.transcript') and result.get('session_id') != sid:
            # Stock can resolve legacy aliases. A licensed Channels segment is not permission
            # to return a different session's snapshot or history.
            raise Refusal('binding_changed')
        if method == 'session.transcript':
            self.topics.images.project(result)
        if method == 'session.list':
            live = params.get('scope', 'live') == 'live'
            if live:
                self.missing_live = (set(index.local) if fresh_index and len(result['sessions']) == 200 else set())
            # Stock live is capped at 200 before filtering, and stored omits live rows.
            # Recover displaced interactive roots only after exhausting both feeds. Stock still
            # authorizes each exact ID; neither transcripts nor titles are used for discovery.
            self.missing_live.difference_update(r['session_id'] for r in result['sessions'])
            if not live and not result.get('next_cursor') and fresh_index:
                for root in sorted(self.missing_live & index.local):
                    if self.topics.hidden(root):
                        continue
                    try:
                        info = await self.call('session.info', {'session_id': root})
                    except Refusal as exc:
                        if exc.error.get('data', {}).get('reason') in ('not_found', 'permission_denied'):
                            continue
                        raise
                    if info.get('source') in ('gui', 'cli', 'tui', 'local', 'acp') and not info.get('archived'):
                        result['sessions'].append({'session_id': root, 'source': 'local', 'title': info.get('title'),
                            'pinned': root in index.pins, 'last_active_at': info.get('last_active_at')})
                self.missing_live.clear()
            listed = []
            for row in result['sessions']:
                root = row['session_id']
                if not LOCAL.fullmatch(root) or row.get('source') == 'cron' or self.topics.hidden(root):
                    continue
                if index.path and not fresh_index and row.get('source') == 'local' and root not in self.stock_gui:
                    # Directory outage: stock's exact GUI launch source can still recover a
                    # Webapp topic. Do not infer GUI provenance from a local ID, label or age.
                    try:
                        info = await self.call('session.info', {'session_id': root})
                    except Refusal:
                        continue
                    if info.get('source') == 'gui' and not info.get('archived') and not info.get('hidden'):
                        self.stock_gui.add(root)
                if (index.path and row.get('source') not in ('local', 'gui', 'cli', 'tui', 'desktop', 'acp')
                        or not self.allowed_root(root, fresh_index)):
                    self.listed.discard(root)
                    self.stock_gui.discard(root)
                    continue
                # The stock picker also contains previews, paths and messaging sessions.
                # The Channels index needs only bound-topic presentation fields.
                self.listed.add(root)
                item = {k: row[k] for k in ('session_id', 'title', 'pinned', 'last_active_at', 'started_at') if k in row}
                if index.path:
                    update = self.topics.db.execute('SELECT pinned,pin_time,recent FROM picker_updates WHERE id=?',
                                                    (root,)).fetchone()
                    item['pinned'] = (bool(update[0]) if update and (update[1] or 0) > index.generated
                                      else root in index.pins)
                    item['last_active_at'] = max(item.get('last_active_at') or item.get('started_at') or 0,
                                                 index.recent.get(root, 0), (update and update[2]) or 0)
                recent, = self.topics.db.execute('SELECT MAX(recent) FROM segments WHERE topic=?', (root,)).fetchone()
                if recent is not None:
                    item['last_active_at'] = max(item.get('last_active_at') or 0, recent)
                listed.append(item)
            if live:
                native = self.topics.native_rows()
                self.listed.update(row['session_id'] for row in native)
                listed.extend(native)
            result['sessions'] = listed
        elif method == 'session.create':
            sid = result['session_id']
            if not LOCAL.fullmatch(sid) or sid != result['stored_session_id'] or self.topics.hidden(sid):
                raise Refusal('local_context_unconfirmed')
            self.listed.add(result['session_id'])
            with self.topics.db:
                self.topics.db.execute('INSERT OR IGNORE INTO web_roots VALUES(?,?)', (result['session_id'], time.time()))
        return result

    async def reply(self, frame):
        answer = {'jsonrpc': '2.0', 'id': frame['id']}
        try:
            answer['result'] = await self.dispatch(frame['method'], frame.get('params', {}))
        except Refusal as exc:
            answer['error'] = exc.error
        await self.browser.send_json(answer)

    async def read_browser(self):
        viewer = viewer_id = None
        try:
            async for msg in self.browser:
                if msg.type != WSMsgType.TEXT:
                    break
                try:
                    frame = json.loads(msg.data)
                except (ValueError, RecursionError):
                    break
                if (not isinstance(frame, dict) or frame.get('jsonrpc') != '2.0'
                        or not isinstance(frame.get('method'), str) or not isinstance(frame.get('id'), (str, int))):
                    break
                if frame['method'] != 'topic.telegram_history' or self.profile is None:
                    await self.reply(frame)
                    continue
                # The private viewer never calls stock once the socket's profile is known.
                # Keep slow disk/Docker reads off the serialized stock admission/replay lane.
                if viewer:
                    if not viewer.done():
                        viewer.cancel()
                        await self.browser.send_json({'jsonrpc':'2.0', 'id':viewer_id,
                            'error':Refusal('telegram_history_unavailable').error})
                    await asyncio.gather(viewer, return_exceptions=True)
                viewer_id, viewer = frame['id'], asyncio.create_task(self.reply(frame))
        finally:
            if viewer:
                viewer.cancel()
                await asyncio.gather(viewer, return_exceptions=True)


async def websocket(request, client, upstream, headers, topics):
    if request.method != 'GET' or request.query_string not in ('', 'native_dial=browser'):
        raise web.HTTPBadRequest()
    protocols = [p.strip() for p in request.headers.get('Sec-WebSocket-Protocol', '').split(',')]
    if len(protocols) != 2 or PROTOCOL not in protocols or not any(
            re.fullmatch(r'hermes-gateway-ticket\.[A-Za-z0-9_-]{1,128}', p) for p in protocols):
        raise web.HTTPForbidden()
    ws = web.WebSocketResponse(protocols=[PROTOCOL], max_msg_size=1 << 20)
    if not ws.can_prepare(request).ok:
        raise web.HTTPBadRequest()
    # The credential is presented upstream, never selected downstream or recorded in a log.
    async with client.ws_connect(upstream + '/api/ws?native_dial=browser', protocols=protocols,
                                 headers=headers, max_msg_size=32 << 20) as stock:
        if stock.protocol != PROTOCOL:
            raise web.HTTPBadGateway()
        await ws.prepare(request)
        peer = ChannelSocket(ws, stock, topics)
        topics.peers.add(peer)
        pumps = [asyncio.create_task(peer.read_browser()), asyncio.create_task(peer.read_stock())]
        try:
            await asyncio.wait(pumps, return_when=asyncio.FIRST_COMPLETED)
        finally:
            topics.peers.discard(peer)
            for task in pumps:
                task.cancel()
            await asyncio.gather(*pumps, return_exceptions=True)
            await ws.close()
        return ws


def application(upstream_port, profile_home, origin, state, matrix=None, history_socket=None):
    app = web.Application(client_max_size=32 << 10, handler_args={'auto_decompress': False})
    upstream = f'http://127.0.0.1:{upstream_port}'
    public = urlsplit(origin)

    async def no_redirect(*_):
        raise web.HTTPBadGateway()  # Never follow upstream redirects, including on an upgrade.

    async def clients(_):
        nonlocal client, topics
        topics = Topics(state, matrix, profile_home, history_socket)
        trace = TraceConfig()
        trace.on_request_redirect.append(no_redirect)
        async with ClientSession(cookie_jar=DummyCookieJar(), auto_decompress=False,
                                 skip_auto_headers={'Accept-Encoding'}, timeout=ClientTimeout(total=None, sock_connect=5, sock_read=60),
                                 trace_configs=[trace]) as client:
            try:
                yield
            finally:
                topics.close()
    client = topics = None
    app.cleanup_ctx.append(clients)

    async def serve(req):
        if req.headers.getall('Host', []) != [public.netloc]:
            raise web.HTTPForbidden()
        path = req.rel_url.raw_path
        if req.method == 'POST' or path == '/api/ws':
            if req.headers.getall('Origin', []) != [origin]:
                raise web.HTTPForbidden()
        asset = 'index.html' if path == '/' else path[1:]
        if req.method in ('GET', 'HEAD') and asset in ASSETS and not req.query_string:
            return web.FileResponse(ROOT / asset, headers={
                'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
            })
        headers = select_headers(req.headers, REQUEST_HEADERS)
        # The externally configured scheme, never a caller-supplied forwarding header.
        headers['X-Forwarded-Proto'] = public.scheme
        params = req.query
        try:
            if path == '/api/ws':
                return await websocket(req, client, upstream, headers, topics)
            if not params and not req.query_string:
                if req.method == 'POST' and (upload := IMAGE_UPLOAD.fullmatch(path)):
                    return await topics.images.upload(req, client, upstream, headers, *upload.groups())
                if req.method == 'GET' and (image := IMAGE_INPUT.fullmatch(path)):
                    return await topics.images.read(client, upstream, headers, *image.groups())
            match = MEDIA.fullmatch(path)
            if match and req.method in ('GET', 'HEAD') and not params:
                images, image, videos, video = match.groups()
                path = '/api/files/download' if image else '/api/files/stream'
                params = {'path': str(profile_home / 'cache/generated' / (images or videos) / (image or video))}
            else:
                allowed = AUTH.get((req.method, path))
                if allowed is None or any(key not in allowed or len(params.getall(key)) != 1 for key in params):
                    raise web.HTTPNotFound()
            data = await req.read() if req.method == 'POST' else None
            async with client.request(req.method, upstream + path, params=params, headers=headers,
                                      data=data, allow_redirects=False) as stock:
                outgoing = select_headers(stock.headers, RESPONSE_HEADERS)
                outgoing.update({'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
                                 'X-Content-Type-Options': 'nosniff'})
                response = web.StreamResponse(status=stock.status, headers=outgoing)
                await response.prepare(req)
                async for chunk in stock.content.iter_chunked(64 << 10):
                    await response.write(chunk)
                await response.write_eof()
                return response
        except WSServerHandshakeError as error:
            if error.status in (401, 403):
                raise web.HTTPForbidden(text='Stock Webapp refused this ticket.') from None
            raise web.HTTPBadGateway(text='Stock Webapp upgrade failed.') from None
        except (ClientError, TimeoutError):
            raise web.HTTPBadGateway(text='Stock Webapp unavailable.') from None

    app.router.add_route('*', '/{path:.*}', serve)
    return app


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, required=True)
    parser.add_argument('--upstream-port', type=int, required=True, help='Fixed stock Webapp port on 127.0.0.1')
    parser.add_argument('--topic-state', required=True, type=Path, help='Private durable topic-link SQLite path')
    parser.add_argument('--matrix-index', type=Path, help='Private, read-only Matrix projection (not a Hermes store)')
    parser.add_argument('--history-socket', type=Path, help='Private fixed Matrix viewer socket; no HTTP endpoint')
    parser.add_argument('--profile-home', type=Path, required=True, help='Absolute stock profile path, used only in upstream media URLs')
    parser.add_argument('--public-origin', help='Exact external origin (default: http://127.0.0.1:PORT)')
    args = parser.parse_args()
    origin = args.public_origin or f'http://127.0.0.1:{args.port}'
    if not (0 < args.port <= 65535 and 0 < args.upstream_port <= 65535 and args.port != args.upstream_port
            and args.profile_home.is_absolute() and '..' not in args.profile_home.parts
            and args.topic_state.is_absolute()
            and re.fullmatch(r'https?://[A-Za-z0-9.-]+(:[0-9]+)?', origin)):
        parser.error('Expected distinct listener ports, absolute profile and state paths, and an exact HTTP(S) origin')
    web.run_app(application(args.upstream_port, args.profile_home, origin, args.topic_state, args.matrix_index, args.history_socket), host='127.0.0.1', port=args.port,
                access_log=None)
