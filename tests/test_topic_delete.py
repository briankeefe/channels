import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest

from proxy import MATRIX_CHAT, ChannelSocket, Refusal, Topics


class TopicDeleteTest(unittest.TestCase):
    def test_restart_cannot_restore_deleted_topics_from_old_provenance(self):
        with TemporaryDirectory() as directory:
            profile = Path(directory)
            state, index = profile / 'topics.sqlite', profile / 'matrix.json'
            index.write_text(
                json.dumps(
                    dict(
                        version=2,
                        chat_id=MATRIX_CHAT,
                        profile_id=directory,
                        generated_at=time.time(),
                        local=[],
                        topics=[dict(thread=7, name='Imported')],
                    )
                )
            )
            topics = Topics(state, index, profile)
            created_request = 'b' * 32
            legacy = 'local-' + 'a' * 64
            imported = topics.rows()[0]['session_id']
            created = topics.create('Created', created_request)['session_id']
            try:
                with topics.db:
                    topics.db.execute(
                        "INSERT INTO topics VALUES (?, 'Legacy', 'custom', 0, 0, ?, NULL, NULL)",
                        (legacy, legacy),
                    )
                for root in (legacy, imported, created):
                    topics.delete(root)
                # Simulate the older import sources still containing identities after deletion.
                with topics.db:
                    topics.db.execute(
                        "INSERT INTO native_topics VALUES (?, ?, 7, 'Old import', 'directory', 0, 0, ?)",
                        ('topic-' + 'c' * 32, MATRIX_CHAT, 'empty-' + 'e' * 32),
                    )
                    topics.db.execute('INSERT INTO web_roots VALUES (?,0)', (legacy,))
            finally:
                topics.close()
            topics = Topics(state, index, profile)
            try:
                asyncio.run(ChannelSocket(None, None, topics).import_web_topics())
                self.assertEqual(topics.rows(), [])
                with self.assertRaises(Refusal):
                    topics.create('Created', created_request)
                self.assertNotEqual(
                    topics.create('Created', 'd' * 32)['session_id'], created
                )
            finally:
                topics.close()
