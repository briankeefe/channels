from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from proxy import Topics


class TopicRegistryLockTest(unittest.TestCase):
    def test_one_serving_proxy_per_registry(self):
        with TemporaryDirectory() as directory:
            profile = Path(directory)
            state = profile / 'links.sqlite'
            topics = Topics(state, None, profile)
            try:
                self.assertEqual(state.stat().st_mode & 0o777, 0o600)
                with self.assertRaises(BlockingIOError):
                    Topics(state, None, profile)
            finally:
                topics.close()
            Topics(state, None, profile).close()


if __name__ == '__main__':
    unittest.main()
