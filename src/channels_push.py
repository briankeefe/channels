"""Opt-in, content-free delivery for Hermes replies and cron notes."""

import asyncio
import base64
import binascii
import hashlib
import json
import logging
import re
import time
from urllib.parse import urlsplit

from aiohttp import web

PROVIDERS = {
    'fcm.googleapis.com',
    'updates.push.services.mozilla.com',
    'web.push.apple.com',
}
TOKEN = re.compile(r'[A-Za-z0-9_-]+')
TOPIC = re.compile(r'(?:topic-[a-f0-9]{32}|local-[a-f0-9]{64})')
MAX_DEVICES = 16
WINDOW = 900
# Keep the existing scheduled cutoff column; no finite event can pass it when off.
SCHEDULED_OFF = float('inf')


def key(value, size):
    if not isinstance(value, str) or len(value) > 88 or not TOKEN.fullmatch(value):
        raise ValueError('invalid subscription key')
    raw = base64.urlsafe_b64decode(value + '=' * (-len(value) % 4))
    if len(raw) != size or base64.urlsafe_b64encode(raw).decode().rstrip('=') != value:
        raise ValueError('invalid subscription key')
    return raw


def subscription(body):
    from cryptography.hazmat.primitives.asymmetric.ec import (
        EllipticCurvePublicKey,
        SECP256R1,
    )

    endpoint = body['endpoint']
    if (
        not isinstance(endpoint, str)
        or len(endpoint) > 2048
        or not endpoint.isascii()
        or any(c <= ' ' for c in endpoint)
    ):
        raise ValueError('invalid endpoint')
    url = urlsplit(endpoint)
    if (
        url.scheme != 'https'
        or url.netloc not in PROVIDERS
        or not re.fullmatch(r'/[A-Za-z0-9_./:%=~-]+', url.path)
        or any(part in {'.', '..'} for part in url.path.split('/'))
        or url.query
        or url.fragment
    ):
        raise ValueError('unsupported push endpoint')
    keys = body['keys']
    key(keys['auth'], 16)
    EllipticCurvePublicKey.from_encoded_point(SECP256R1(), key(keys['p256dh'], 65))
    return {
        'endpoint': endpoint,
        'keys': {'auth': keys['auth'], 'p256dh': keys['p256dh']},
    }


class Push:
    def __init__(self, topics, config):
        from py_vapid import Vapid
        from pywebpush import webpush

        self.webpush = webpush
        self.topics = topics
        self.db = topics.db
        self.subject = config['subject']
        if not (
            isinstance(self.subject, str)
            and re.fullmatch(r'mailto:[^\s@]+@[^\s@]+', self.subject)
        ):
            raise ValueError('push subject must be a mailto contact')
        self.private = config['private_key']
        vapid = Vapid.from_string(self.private)
        from cryptography.hazmat.primitives import serialization

        self.public = (
            base64.urlsafe_b64encode(
                vapid.public_key.public_bytes(
                    serialization.Encoding.X962,
                    serialization.PublicFormat.UncompressedPoint,
                )
            )
            .decode()
            .rstrip('=')
        )
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS push_devices (
                id TEXT PRIMARY KEY, data TEXT NOT NULL, started REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS push_reply_devices (
                device TEXT PRIMARY KEY, started REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS push_sent (
                device TEXT NOT NULL, event TEXT NOT NULL, at REAL NOT NULL,
                PRIMARY KEY (device,event)
            );
            CREATE TRIGGER IF NOT EXISTS push_remove_reply_device AFTER DELETE ON push_devices
            BEGIN
                DELETE FROM push_reply_devices WHERE device=old.id;
            END;
        ''')

    def status(self, body):
        action = body.get('action')
        if action == 'key':
            return {'publicKey': self.public}
        if action not in ('status', 'set'):
            raise ValueError('invalid action')
        sub = subscription(body)
        device = hashlib.sha256(sub['endpoint'].encode()).hexdigest()
        if action == 'set':
            kind, enabled = body['kind'], body['enabled']
            if kind not in ('scheduled', 'replies') or type(enabled) is not bool:
                raise ValueError('invalid notification preference')
            now = time.time()
            with self.db:
                if enabled:
                    if not self.db.execute(
                        'SELECT 1 FROM push_devices WHERE id=?', (device,)
                    ).fetchone() and (
                        self.db.execute('SELECT count(*) FROM push_devices').fetchone()[
                            0
                        ]
                        >= MAX_DEVICES
                    ):
                        raise ValueError('too many subscribed devices')
                    self.db.execute(
                        'INSERT INTO push_devices(id,data,started) VALUES (?,?,?) '
                        'ON CONFLICT(id) DO UPDATE SET data=excluded.data',
                        (device, json.dumps(sub), SCHEDULED_OFF),
                    )
                if kind == 'scheduled':
                    self.db.execute(
                        'UPDATE push_devices SET started=? WHERE id=? AND (started=?)=?',
                        (
                            now if enabled else SCHEDULED_OFF,
                            device,
                            SCHEDULED_OFF,
                            enabled,
                        ),
                    )
                elif enabled:
                    self.db.execute(
                        'INSERT OR IGNORE INTO push_reply_devices VALUES (?,?)',
                        (device, now),
                    )
                else:
                    self.db.execute(
                        'DELETE FROM push_reply_devices WHERE device=?', (device,)
                    )
                state = self.preferences(device)
                if not any(state.values()):
                    self.remove(device)
                return state
        return self.preferences(device)

    def preferences(self, device):
        row = self.db.execute(
            'SELECT d.started,r.device FROM push_devices d LEFT JOIN push_reply_devices r '
            'ON r.device=d.id WHERE d.id=?',
            (device,),
        ).fetchone()
        return {
            'scheduled': bool(row and row[0] != SCHEDULED_OFF),
            'replies': bool(row and row[1] is not None),
        }

    def remove(self, device):
        with self.db:
            self.db.execute('DELETE FROM push_devices WHERE id=?', (device,))
            self.db.execute('DELETE FROM push_sent WHERE device=?', (device,))

    def send(self, sub, topic, event=None):
        import requests
        from pywebpush import WebPushException

        class NoRedirect(requests.Session):
            def request(self, *args, **kwargs):
                kwargs['allow_redirects'] = False
                return super().request(*args, **kwargs)

        try:
            with NoRedirect() as session:
                session.trust_env = False
                payload = (
                    {'topic': topic, 'event': event}
                    if event
                    else {'topic': topic, 'test': True}
                )
                response = self.webpush(
                    sub,
                    json.dumps(payload),
                    vapid_private_key=self.private,
                    vapid_claims={'sub': self.subject},
                    ttl=300,
                    timeout=8,
                    content_encoding='aes128gcm',
                    requests_session=session,
                )
                return response.status_code
        except WebPushException as error:
            return error.response.status_code if error.response is not None else 0
        except (requests.RequestException, ValueError):
            return 0

    async def dispatch(self):
        if not self.topics.matrix.refresh():
            return
        now = time.time()
        with self.db:
            self.db.execute('DELETE FROM push_sent WHERE at<?', (now - WINDOW,))
        deferred = set()
        reply_cutoff = (
            '(SELECT r.started FROM push_reply_devices r WHERE r.device=d.id)'
        )
        for events, cutoff in (
            (self.topics.matrix.cron, 'd.started'),
            (self.topics.matrix.replies, reply_cutoff),
        ):
            for sid, event, stamp in reversed(events):
                if not now - WINDOW < stamp <= now:
                    continue
                row = self.db.execute(
                    '''SELECT t.id FROM topics t
                    WHERE t.id=coalesce((SELECT topic FROM segments WHERE segment=?),?)''',
                    (sid, sid),
                ).fetchone()
                if not row or not TOPIC.fullmatch(row[0]):
                    continue
                devices = self.db.execute(
                    f'''SELECT id FROM push_devices d WHERE {cutoff}<? AND NOT EXISTS
                        (SELECT 1 FROM push_sent s WHERE s.device=d.id AND s.event=?)''',
                    (stamp, event),
                ).fetchall()
                for (device,) in devices:
                    if device in deferred:
                        continue
                    # Another device's provider request may have yielded to a preference change.
                    sub = self.db.execute(
                        f'SELECT data FROM push_devices d WHERE id=? AND {cutoff}<?',
                        (device, stamp),
                    ).fetchone()
                    if not sub:
                        continue
                    code = await asyncio.to_thread(
                        self.send, json.loads(sub[0]), row[0], event
                    )
                    if code in (404, 410):
                        self.remove(device)
                    elif 200 <= code < 300 or (400 <= code < 500 and code != 429):
                        with self.db:
                            self.db.execute(
                                'INSERT OR IGNORE INTO push_sent SELECT id,?,? FROM push_devices WHERE id=?',
                                (event, stamp, device),
                            )
                    else:
                        deferred.add(device)

    async def run(self):
        while True:
            try:
                await self.dispatch()
            except Exception:
                logging.getLogger(__name__).warning('Web Push delivery cycle failed')
            await asyncio.sleep(15)

    async def handle(self, request):
        try:
            body = await request.json()
            if body == {'action': 'unread-count'}:
                result = {'unreadCount': self.topics.unread_count()}
            elif isinstance(body, dict) and body.get('action') == 'mark-read':
                if (
                    body.keys() != {'action', 'topic', 'event'}
                    or not isinstance(body['topic'], str)
                    or not TOPIC.fullmatch(body['topic'])
                ):
                    raise ValueError('invalid notification target')
                await self.topics.mark_read(body['topic'], body['event'])
                result = {}
            else:
                result = self.status(body)
        except (ValueError, TypeError, KeyError, AttributeError, binascii.Error):
            raise web.HTTPBadRequest(text='Invalid notification settings.') from None
        return web.json_response(result, headers={'Cache-Control': 'no-store'})
