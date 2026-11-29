import contextlib
import fcntl
import io
import json
import re
import shlex
import signal
import sqlite3
import subprocess
import tarfile
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

import deploy_poseidon as release


class RolloutTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.old, self.new = '1' * 40, '2' * 40
        self.releases = self.root / 'releases'
        self.previous = self.releases / self.old
        self.previous.mkdir(parents=True)
        self.candidate = self.releases / self.new
        self.state = self.root / 'topic-state'
        self.state.mkdir()
        self.db = self.enterContext(
            contextlib.closing(sqlite3.connect(self.state / 'links.sqlite'))
        )
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('CREATE TABLE topics(name TEXT)')
        self.db.execute("INSERT INTO topics VALUES ('before')")
        self.db.commit()  # The baseline row may be in WAL, not the database file.
        self.drop_in = self.root / '50-channels-release.conf'
        self.original = (
            b'[Service]\nExecStart=\nExecStart=/usr/bin/docker run --read-only --mount '
            + release.app_token(self.previous)
            + b' --network host -- some-image -IB /app/proxy.py'
            b' --port 990 --upstream-port 991 --profile-home /opt/data'
            b' --topic-state /topic-state/links.sqlite\nExecStartPost=/bin/true\n'
        )
        self.restarts = []
        self.fail_restart = self.fail_assets = self.fail_rollback = False

        fixture = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                name = release.ASSETS.get(self.path)
                if name:
                    directory = Path(fixture.running_args[1]).relative_to('/app').parent
                    body = (fixture.mounted / directory / name).read_bytes()
                    if (
                        fixture.fail_assets
                        and fixture.mounted == fixture.candidate
                        and self.path == '/ui.js'
                    ):
                        body = b'stale bytes under an HTTP 200'
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    self.send_response(401 if self.path == '/api/auth/me' else 404)
                    self.end_headers()

            def log_message(self, *_):
                pass

        server = self.enterContext(ThreadingHTTPServer(('127.0.0.1', 0), Handler))
        thread = threading.Thread(
            target=server.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True
        )
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.origin = f'http://127.0.0.1:{server.server_port}'
        self.original = self.original.replace(
            b' --port', f' --public-origin {self.origin} --port'.encode()
        )
        self.drop_in.write_bytes(self.original)
        self.loaded = self.original
        self.mounted = self.previous
        self.running_args = self.launch_args()
        stage = self.root / 'source'
        (stage / 'src').mkdir(parents=True)
        (self.previous / 'proxy.py').touch()
        (stage / 'src/proxy.py').touch()
        stream = io.BytesIO()
        for name in release.ASSETS.values():
            (self.previous / name).write_text(f'old {name}')
            (stage / 'src' / name).write_text(f'new {name}')
        with tarfile.open(fileobj=stream, mode='w') as tar:
            tar.add(stage / 'src', arcname='src')
        self.archive = stream.getvalue()
        self.payload = dict(
            old=self.old,
            sha=self.new,
            old_manifest=release.tree(self.previous),
            manifest=release.tree(stage),
            archive_sha256=release.digest(self.archive),
        )
        self.enterContext(patch.object(release, 'run', self.sandbox_command))
        for sig in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM):
            self.addCleanup(signal.signal, sig, signal.getsignal(sig))

    def launch_args(self):
        words = shlex.split(self.loaded.splitlines()[2].decode())
        return words[words.index('some-image') + 1 :]

    def sandbox_command(self, cmd, *args, **_):
        if cmd == 'tailscale':
            address = urlsplit(self.origin)
            return json.dumps(
                {
                    'TCP': {str(address.port): {'HTTPS': True}},
                    'Web': {
                        address.netloc: {
                            'Handlers': {'/': {'Proxy': 'http://127.0.0.1:990'}}
                        }
                    },
                }
            ).encode()
        if cmd == 'docker':
            mounts = [
                {
                    'Source': str(self.mounted),
                    'Destination': '/app',
                    'RW': False,
                    'Type': 'bind',
                },
                {
                    'Source': str(self.state),
                    'Destination': '/topic-state',
                    'RW': True,
                    'Type': 'bind',
                },
            ]
            if len(self.restarts) % 2:  # Docker can vary the order of effective mounts.
                mounts.reverse()
            return json.dumps(
                [
                    {
                        'Id': str(len(self.restarts)),
                        'State': {'Running': True},
                        'Mounts': mounts,
                        'HostConfig': {
                            'NetworkMode': 'host',
                            'Mounts': [
                                {
                                    'Target': '/app',
                                    'Source': str(self.mounted),
                                    'ReadOnly': True,
                                }
                            ],
                        },
                        'Image': 'image-id',
                        'Path': '/opt/hermes/.venv/bin/python',
                        'Config': {
                            'Hostname': str(len(self.restarts)),
                            'Cmd': self.running_args,
                        },
                        'Args': self.running_args,
                    }
                ]
            ).encode()
        self.assertEqual(cmd, 'systemctl')
        action = args[0]
        if action == 'show':
            prop = args[3]
            if prop == 'DropInPaths':
                return str(self.drop_in).encode()
            if prop == 'NeedDaemonReload':
                return b'no' if self.loaded == self.drop_in.read_bytes() else b'yes'
            self.assertEqual(prop, 'ExecStart')
            return (
                b'{ argv[]='
                + self.loaded.splitlines()[2].split(b'=', 1)[1]
                + b' ; ignore_errors=no ; }'
            )
        if action == 'cat':
            base = self.original.replace(
                release.app_token(self.previous),
                release.app_token(self.releases / ('0' * 40)),
            )
            return b'# base service\n' + base + self.drop_in.read_bytes()
        if action == 'daemon-reload':
            self.loaded = self.drop_in.read_bytes()
        elif action == 'restart':
            app = Path(
                re.search(rb'type=bind,src=(.*?),dst=/app,readonly', self.loaded)[
                    1
                ].decode()
            )
            self.restarts.append(app)
            if (app == self.candidate and self.fail_restart) or (
                app == self.previous and self.fail_rollback
            ):
                raise subprocess.CalledProcessError(1, (cmd, *args))
            launched = self.launch_args()
            self.assertTrue((app / Path(launched[1]).relative_to('/app')).is_file())
            self.running_args = launched
            self.mounted = app
            if app == self.candidate:
                self.db.execute("INSERT INTO topics VALUES ('during activation')")
                self.db.commit()
        else:
            self.assertEqual(action, 'is-active')
        return b''

    def activate(self):
        with contextlib.redirect_stdout(io.StringIO()) as log:
            release.deploy(
                self.root,
                self.drop_in,
                self.origin,
                self.payload,
                self.archive,
                attempts=1,
            )
        return log.getvalue()

    def test_activation_preserves_unit_and_backs_up_wal(self):
        self.assertIn(f'LIVE_SHA={self.new}', self.activate())
        self.assertEqual(self.mounted, self.candidate)
        self.assertEqual(self.restarts, [self.candidate])
        self.assertEqual(self.running_args[1], '/app/src/proxy.py')
        self.assertEqual(
            self.drop_in.read_bytes(),
            self.original.replace(
                str(self.previous).encode(), str(self.candidate).encode()
            ).replace(b'/app/proxy.py', b'/app/src/proxy.py'),
        )
        (backup,) = self.root.glob('.rollback-*/links.sqlite')
        with contextlib.closing(sqlite3.connect(backup)) as snapshot:
            self.assertEqual(
                snapshot.execute('SELECT name FROM topics').fetchall(), [('before',)]
            )
        self.assertEqual(
            self.db.execute('SELECT name FROM topics').fetchall(),
            [('before',), ('during activation',)],
        )
        self.assertEqual(release.tree(self.candidate), self.payload['manifest'])
        self.payload.update(old=self.new, old_manifest=self.payload['manifest'])
        self.assertIn('already active and healthy', self.activate())
        self.assertEqual(self.restarts, [self.candidate])

    def test_restart_failure_restores_previous_mount(self):
        self.fail_restart = True
        with self.assertRaisesRegex(
            RuntimeError, f'rolled back and verified LIVE_SHA={self.old}'
        ):
            self.activate()
        self.assertEqual(self.restarts, [self.candidate, self.previous])
        self.assertEqual(self.drop_in.read_bytes(), self.original)
        self.assertEqual(self.mounted, self.previous)

    def test_wrong_canonical_asset_rolls_back_without_rewinding_database(self):
        self.fail_assets = True
        with self.assertRaisesRegex(
            RuntimeError, f'wrong status or bytes at /ui.js.*LIVE_SHA={self.old}'
        ):
            self.activate()
        self.assertEqual(self.mounted, self.previous)
        self.assertEqual(self.drop_in.read_bytes(), self.original)
        self.assertEqual(self.running_args[1], '/app/proxy.py')
        self.assertEqual(
            self.db.execute('SELECT name FROM topics').fetchall(),
            [('before',), ('during activation',)],
        )

    def test_failed_recovery_reports_unknown_live_sha(self):
        self.fail_assets = self.fail_rollback = True
        with self.assertRaisesRegex(
            RuntimeError, 'rollback NOT verified.*LIVE_SHA_UNVERIFIED'
        ):
            self.activate()
        self.assertEqual(self.drop_in.read_bytes(), self.original)
        self.assertEqual(self.mounted, self.candidate)

    def test_staged_bytes_and_transfer_are_checked_before_restart(self):
        self.archive += b'transfer corruption'
        with self.assertRaisesRegex(RuntimeError, 'transfer checksum mismatch'):
            self.activate()
        self.payload['archive_sha256'] = release.digest(self.archive)
        self.payload['manifest']['src/ui.js'] = [
            False,
            release.digest(b'not the verified file'),
        ]
        with self.assertRaisesRegex(RuntimeError, 'staged release bytes differ'):
            self.activate()
        self.assertFalse(self.candidate.exists())
        self.assertEqual(self.restarts, [])

    def test_live_only_file_and_content_refuse_without_writes(self):
        unexpected = self.previous / 'live-only.conf'
        unexpected.touch()
        with self.assertRaisesRegex(RuntimeError, 'live release bytes differ'):
            self.activate()
        unexpected.unlink()
        (self.previous / 'ui.js').write_text('locally edited')
        with self.assertRaisesRegex(RuntimeError, 'live release bytes differ'):
            self.activate()
        self.assertEqual(self.restarts, [])
        self.assertEqual(self.drop_in.read_bytes(), self.original)

    def test_lock_contention_refuses_before_staging(self):
        with (self.root / '.release.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.activate()
        self.assertEqual(self.restarts, [])
        self.assertFalse(self.candidate.exists())


class GitReleaseTest(unittest.TestCase):
    def test_squash_equivalence_and_rejections(self):
        with tempfile.TemporaryDirectory() as work, contextlib.chdir(work):
            release.git('init', '-q', '--initial-branch=main')
            release.git('config', 'user.name', 'Fixture')
            release.git('config', 'user.email', 'fixture@example.invalid')

            def tree(content):
                blob = release.run(
                    'git', 'hash-object', '-w', '--stdin', input=content
                ).strip()
                return (
                    release.run(
                        'git', 'mktree', input=b'100644 blob ' + blob + b'\tui.js\n'
                    )
                    .decode()
                    .strip()
                )

            def commit(contents, message, *parents):
                args = [arg for parent in parents for arg in ('-p', parent)]
                return (
                    release.git('commit-tree', tree(contents), '-m', message, *args)
                    .decode()
                    .strip()
                )

            root = commit(b'base', 'root')
            live = commit(b'live', 'feature head', root)
            squash = commit(b'live', 'squash on main', root)
            new = commit(b'new', 'candidate', squash)
            unrelated = commit(b'other', 'live-only feature', root)
            ignored = commit(b'new', 'merge without live changes', root, live)
            release.preserve(live, new)
            release.preserve(squash, new)
            with self.assertRaisesRegex(RuntimeError, 'downgrade'):
                release.preserve(new, squash)
            for old, candidate in ((unrelated, new), (live, ignored)):
                with self.assertRaisesRegex(RuntimeError, 'no identical live Git tree'):
                    release.preserve(old, candidate)
            merge = commit(b'new', 'main tip', new, unrelated)
            release.git('update-ref', 'refs/heads/main', merge)

            def transport(mode, data=None):
                if mode == '--live-sha':
                    return live
                self.assertEqual(mode, '--activate')
                header, archive = data.split(b'\n', 1)
                payload = json.loads(header)
                self.assertEqual((payload['old'], payload['sha']), (live, new))
                self.assertEqual(
                    payload['old_manifest']['ui.js'], [False, release.digest(b'live')]
                )
                self.assertEqual(
                    payload['manifest']['ui.js'], [False, release.digest(b'new')]
                )
                self.assertEqual(payload['archive_sha256'], release.digest(archive))
                return 0

            with (
                patch.object(release, 'REPO', work),
                patch.object(release, 'remote', side_effect=transport) as ssh,
                patch.object(
                    release,
                    'validate_candidate',
                    side_effect=lambda d: self.assertEqual(
                        (d / 'ui.js').read_bytes(), b'new'
                    ),
                ),
            ):
                with self.assertRaisesRegex(RuntimeError, 'not a release commit'):
                    release.main(unrelated)
                ssh.assert_not_called()
                self.assertEqual(release.main(new), 0)
                self.assertEqual(ssh.call_count, 2)
