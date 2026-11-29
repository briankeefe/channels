from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from urllib.parse import urlsplit

from aiohttp.test_utils import TestClient, TestServer

from proxy import application


class PwaIconTest(IsolatedAsyncioTestCase):
    async def test_manifest_icons_have_new_urls_without_losing_old_routes(self):
        origin = 'http://channels.localhost'
        headers = {'Host': 'channels.localhost'}
        with TemporaryDirectory() as directory:
            profile = Path(directory)
            async with TestClient(
                TestServer(application(1, profile, origin, profile / 'topics.sqlite'))
            ) as client:
                async with client.get(
                    '/manifest.webmanifest', headers=headers
                ) as response:
                    manifest = await response.json(
                        content_type='application/manifest+json'
                    )
                self.assertEqual(
                    (manifest['id'], manifest['start_url'], manifest['scope']),
                    ('/', '/', '/'),
                )
                for icon in manifest['icons']:
                    url = icon['src']
                    with self.subTest(url=url):
                        original = urlsplit(url).path
                        self.assertNotEqual(url, original)
                        async with client.get(url, headers=headers) as response:
                            self.assertEqual(
                                (response.status, response.content_type),
                                (200, 'image/png'),
                            )
                            versioned_bytes = await response.read()
                        async with client.get(original, headers=headers) as response:
                            self.assertEqual(response.status, 200)
                            self.assertEqual(await response.read(), versioned_bytes)
                async with client.get(
                    '/ui.js?' + urlsplit(manifest['icons'][0]['src']).query,
                    headers=headers,
                ) as response:
                    self.assertEqual(response.status, 404)
                async with client.get('/push-worker.js', headers=headers) as response:
                    self.assertEqual(response.status, 200)
                    self.assertIn('javascript', response.content_type)
                for url in (
                    '/src/push-worker.js',
                    '/src/manifest.webmanifest',
                    '/proxy.py',
                    '/AGENTS.md',
                ):
                    async with client.get(url, headers=headers) as response:
                        self.assertEqual(response.status, 404)
