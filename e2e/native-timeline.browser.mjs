import assert from 'node:assert/strict';
import {button, draft, eventually, origin, run, status} from './browser.mjs';

await run('native-timeline', async ({page, screenshot}) => {
  let continued = false;
  await page.routeWebSocket('**/api/ws?*', browser => {
    const stock = browser.connectToServer();
    browser.onMessage(raw => {
      const frame = JSON.parse(raw);
      if (frame.method !== 'session.transcript') return stock.send(raw);
      // Exercise the real stock cursor without generating 100 messages.
      continued ||= Boolean(frame.params.cursor);
      stock.send(JSON.stringify({...frame, params: {...frame.params, limit: 1}}));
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

  const first = '**Timeline first turn**';
  await draft(page).fill(first);
  await send.click();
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
  assert.equal(await user.textContent(), first, 'User Markdown must remain literal');
  assert.equal(await draft(page).inputValue(), '');
  assert.equal(await dots.isVisible(), false);
  assert.equal(await page.locator('#notice').textContent(), '');
  assert.ok(continued, 'The timeline must follow a stock cursor to include older rows');

  await actions.click();
  await button(page, 'Topic settings').click();
  const settingsBack = button(page, 'Back');
  assert.deepEqual(await settingsBack.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.paddingInlineStart, style.paddingInlineEnd, el.getBoundingClientRect().height];
  }), ['6px', '6px', 44]);
  await screenshot('topic-settings-back');
  if (process.argv[2] === 'desktop') {
    const background = () => settingsBack.evaluate(el => getComputedStyle(el).backgroundColor);
    const resting = await background();
    await settingsBack.hover();
    const hovered = await background();
    assert.notEqual(hovered, resting);
    await screenshot('topic-settings-back-hover');
    await page.mouse.down();
    assert.notEqual(await background(), hovered);
    await screenshot('topic-settings-back-pressed');
    await page.mouse.up();
  } else await settingsBack.tap();
  await settingsBack.waitFor({state: 'hidden'});
  assert.equal(page.url(), bookmark);
  await actions.click();
  await button(page, 'Topic settings').click();
  await button(page, 'Start fresh').click();
  await button(page, 'Confirm start fresh').click();
  const separator = page.getByRole('separator', {name: 'Fresh context'});
  await separator.waitFor();
  await status(page, 'Ready');
  assert.equal(page.url(), bookmark);
  assert.equal(await user.textContent(), first);
  await draft(page).fill('Timeline second turn');
  await draft(page).press('Enter');
  await eventually(async () => await assistant.count() === 2, 'new context received a separate assistant reply');
  await status(page, 'Ready');
  const rows = await page.getByRole('region', {name: 'Message history'}).locator('article, [role="separator"]').allTextContents();
  assert.deepEqual(rows.map(row => row.trim().split('\n')[0]),
    [first, 'Fixture reply', 'Fresh context', 'Timeline second turn', 'Fixture reply']);
  await page.reload();
  await separator.waitFor();
  await status(page, 'Ready');
  assert.equal(await user.count(), 2);
  await button(page, 'Search').click();
  await page.getByRole('searchbox').fill('Timeline first turn');
  await button(page, 'Find messages').click();
  await page.getByRole('button', {name: /Timeline first turn/}).click();
  await eventually(() => user.first().evaluate(row => row === document.activeElement), 'Search jumps to and focuses the old message');
  await screenshot('preserved-history');
  return {bookmark: new URL(bookmark).hash, transcriptCursor: continued, rowsAfterFreshContext: rows.length};
});
