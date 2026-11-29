import assert from 'node:assert/strict';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {button, eventually, origin, run, status} from './browser.mjs';

await run('internal-transcript', async ({page, screenshot}) => {
  const fixture = process.env.CHANNELS_TEST_FIXTURE;
  const stock = new DatabaseSync(join(fixture, 'profile/state.db'), {
    readOnly: true
  });
  const transcript = stock.prepare('SELECT * FROM messages ORDER BY id');
  const original = transcript.all();
  const continued = new Set();
  await page.routeWebSocket('**/api/ws?*', browser => {
    const server = browser.connectToServer();
    browser.onMessage(raw => {
      const frame = JSON.parse(raw);
      if (frame.method !== 'session.transcript') return server.send(raw);
      // Use stock cursors and split each turn across pages.
      if (frame.params.cursor) continued.add(frame.params.cursor);
      server.send(
        JSON.stringify({...frame, params: {...frame.params, limit: 1}})
      );
    });
  });
  await page.goto(`${origin}/#/topics`);
  await page.getByRole('button', {name: /^Fixture Matrix topic\b/}).click();
  await status(page, 'Ready');
  assert.ok(continued.size >= original.length - 1);
  const feed = page.getByRole('region', {name: 'Message history'});
  const articles = feed.getByRole('article');
  const texts = await articles
    .locator(':scope > p, :scope > .reply-copy')
    .allTextContents();
  assert.deepEqual(
    texts.map(text => text.trim()),
    [
      'Field notes for the lighthouse visit.',
      'The observation deck opens at noon.',
      'The lighthouse checklist is ready. The literal [SILENT] is documented below.',
      'Synthetic process packet: a human quoting the notification format.',
      '[SILENT]',
      'Scheduled lighthouse weather: clear skies.'
    ]
  );
  assert.deepEqual(
    await articles.evaluateAll(rows =>
      rows.map(row => row.getAttribute('aria-label'))
    ),
    ['User', 'Assistant', 'Assistant', 'User', 'Assistant', 'Scheduled result']
  );
  await screenshot('transcript');
  await button(page, 'Search').click();
  const query = page.getByRole('searchbox', {
    name: 'Search messages in this topic'
  });
  const search = async (text, expected) => {
    await query.fill(text);
    await query.press('Enter');
    await eventually(
      async () =>
        (await page.locator('#work-status').textContent()) === expected,
      `Search for ${text}: ${expected}`
    );
  };
  await search('private-beacon', '0 matches');
  await search('unattended completion', '0 matches');
  await search('Synthetic process packet', '1 match');
  await search('[SILENT]', '2 matches');
  await search('clear skies', '1 match');
  await page
    .getByRole('button', {name: /Scheduled result.*clear skies/})
    .click();
  await eventually(
    () =>
      feed
        .getByRole('article', {name: 'Scheduled result'})
        .evaluate(row => row === document.activeElement),
    'Search jump focuses the scheduled result'
  );
  assert.deepEqual(transcript.all(), original, 'Hermes records remain intact');
  stock.close();
});
