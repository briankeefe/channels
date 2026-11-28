import assert from 'node:assert/strict';
import {button, draft, eventually, origin, run, status, trackMessageArrivals} from './browser.mjs';

await run('native-timeline', async ({page, screenshot}) => {
  const arrivals = await trackMessageArrivals(page);
  let continued = false;
  const first = '**Timeline first turn**' + '\nReading position fixture.'.repeat(55);
  let omitOlder = false;
  await page.routeWebSocket('**/api/ws?*', browser => {
    const stock = browser.connectToServer();
    browser.onMessage(raw => {
      const frame = JSON.parse(raw);
      if (frame.method !== 'session.transcript') return stock.send(raw);
      // Exercise the real stock cursor without generating 100 messages.
      continued ||= Boolean(frame.params.cursor);
      stock.send(JSON.stringify({...frame, params: {...frame.params, limit: 1}}));
    });
    stock.onMessage(raw => {
      const frame = JSON.parse(raw);
      if (!omitOlder || !Array.isArray(frame.result?.rows)) return browser.send(raw);
      frame.result.rows = frame.result.rows.filter(row => row.text !== first);
      browser.send(JSON.stringify(frame));
    });
  });
  await page.goto(`${origin}/#/topics`);
  await page.getByRole('button', {name: /^Fixture Matrix topic\b/}).click();
  await status(page, 'Ready');
  const bookmark = page.url();
  const user = page.getByRole('article', {name: 'User', exact: true});
  const assistant = page.getByRole('article', {name: 'Assistant', exact: true});
  const dots = page.locator('#typing-indicator');
  const send = button(page, 'Send');
  const actions = button(page, 'Topic actions');
  const attach = button(page, 'Attach files');
  assert.equal(await page.getByRole('article').count(), 0, 'Matrix topic opens with only its native history');
  assert.equal(await dots.isVisible(), false);
  const target = await attach.boundingBox();
  assert.deepEqual([target?.width, target?.height], [44, 44]);
  assert.equal(await send.isEnabled(), false);

  await page.evaluate(() => { window.captureArrival = true; });
  await draft(page).fill(first);
  await send.click();
  const pending = page.getByRole('article', {name: 'Unconfirmed user message', exact: true});
  await pending.waitFor();
  const outgoing = await pending.elementHandle();
  assert.deepEqual(await arrivals(), ['user'], 'Send animates before the model is released');
  assert.equal(await assistant.count(), 0);
  assert.equal(await pending.textContent(), first, 'No delivery label is painted in the bubble');
  await screenshot('outgoing-pending');
  await pending.evaluate(row => row.getAnimations().forEach(animation => animation.finish()));
  await dots.waitFor({state: 'visible'});
  assert.equal(await dots.locator('span').count(), 3);
  assert.equal(await button(page, 'Steer').isVisible(), true);
  assert.equal(await button(page, 'Steer').isEnabled(), false);
  assert.equal(await page.locator('#notice').textContent(), '');
  await actions.click();
  assert.equal(await button(page, 'Stop').isVisible(), true);
  await actions.click();
  await screenshot('reply-in-progress');
  assert.equal((await fetch(`${process.env.CHANNELS_TEST_MODEL}/release`, {method: 'POST'})).status, 204);
  await assistant.locator('strong').filter({hasText: /^Fixture reply$/}).waitFor();
  await assistant.getByRole('listitem').filter({hasText: /^Verified list item$/}).waitFor();
  await status(page, 'Ready');
  assert.equal(await pending.count(), 0);
  assert.ok(await user.evaluate((row, previous) => row === previous, outgoing), 'The exact echo settles the existing bubble');
  assert.deepEqual(await arrivals(), ['user', 'assistant']);
  const feed = page.locator('#feed');
  assert.ok(await feed.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight <= 1),
    'The latest messages stay in view at the bottom');
  await screenshot('incoming-reply');
  await page.locator('#thread').evaluate(thread => {
    for (const animation of thread.getAnimations({subtree: true})) animation.finish();
    window.captureArrival = false;
  });
  assert.equal(await user.textContent(), first, 'User Markdown must remain literal');
  assert.equal(await draft(page).inputValue(), '');
  assert.equal(await dots.isVisible(), false);
  assert.equal(await page.locator('#notice').textContent(), '');
  assert.ok(continued, 'The timeline must follow a stock cursor to include older rows');

  await actions.click();
  await button(page, 'Topic settings').click();
  await button(page, 'Start fresh').click();
  await button(page, 'Confirm start fresh').click();
  const separator = page.getByRole('separator', {name: 'Fresh context'});
  await separator.waitFor();
  await status(page, 'Ready');
  assert.equal(page.url(), bookmark);
  assert.equal(await user.textContent(), first);
  assert.deepEqual(await arrivals(), ['user', 'assistant'], 'Start fresh does not replay motion');
  await feed.evaluate(el => { el.scrollTop = 80; });
  const readingPosition = await feed.evaluate(el => el.scrollTop);
  assert.equal(readingPosition, 80, 'The fixture has enough history to scroll back');
  await draft(page).fill('Timeline second turn');
  await draft(page).press('Enter');
  await eventually(async () => await assistant.count() === 2, 'new context received a separate assistant reply');
  await status(page, 'Ready');
  assert.deepEqual(await arrivals(), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(await feed.evaluate(el => el.scrollTop), readingPosition, 'Arrivals must not jump a reader to the bottom');
  await page.emulateMedia({reducedMotion: 'reduce'});
  await draft(page).fill('Timeline reduced-motion turn');
  await draft(page).press('Enter');
  await eventually(async () => await assistant.count() === 3, 'reduced motion preserves both messages');
  await status(page, 'Ready');
  const rows = await page.getByRole('region', {name: 'Message history'}).locator('article, [role="separator"]').allTextContents();
  assert.deepEqual(rows.map(row => row.trim().split('\n')[0]),
    [first.split('\n')[0], 'Fixture reply', 'Fresh context', 'Timeline second turn', 'Fixture reply',
      'Timeline reduced-motion turn', 'Fixture reply']);
  assert.deepEqual(await arrivals(), ['user', 'assistant', 'user', 'assistant'], 'Reduced motion skips both arrivals');
  await page.emulateMedia({reducedMotion: 'no-preference'});
  omitOlder = true;
  await page.reload();
  await separator.waitFor();
  await status(page, 'Ready');
  assert.equal(await user.count(), 2);
  assert.deepEqual(await arrivals(), [], 'Initial history stays still');
  omitOlder = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await eventually(async () => await user.count() === 3, 'An older stock page restores the omitted row');
  await status(page, 'Ready');
  assert.deepEqual(await arrivals(), [], 'An older page inserted into live history stays still');
  await button(page, 'Search').click();
  await page.getByRole('searchbox').fill('Timeline first turn');
  await button(page, 'Find messages').click();
  await page.getByRole('button', {name: /Timeline first turn/}).click();
  await eventually(() => user.first().evaluate(row => row === document.activeElement), 'Search jumps to and focuses the old message');
  await screenshot('preserved-history');
  return {bookmark: new URL(bookmark).hash, transcriptCursor: continued, rowsAfterFreshContext: rows.length,
    animated: ['user', 'assistant'], readingPosition, reducedMotion: 'no arrivals', reloadMotion: 'no arrivals'};
});
