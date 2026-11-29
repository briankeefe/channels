from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from proxy import Topics


class TopicRegistryLockTest(unittest.TestCase):
    def test_one_serving_proxy_per_registry(self):
        with TemporaryDirectory() as directory:
            profile = Path(directory)
            state = profile / 'links.sqlite'
            alias = profile / 'alias.sqlite'
            alias.symlink_to(state)
            topics = Topics(state, None, profile)
            try:
                self.assertEqual(state.stat().st_mode & 0o777, 0o600)
                for path in (state, alias):
                    with self.subTest(path=path), self.assertRaises(BlockingIOError):
                        Topics(path, None, profile)
            finally:
                topics.close()
            Topics(alias, None, profile).close()


if __name__ == '__main__':
    unittest.main()
