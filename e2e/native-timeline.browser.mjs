import assert from 'node:assert/strict';
import {button, draft, eventually, origin, run, status, trackMessageArrivals} from './browser.mjs';

await run('native-timeline', async ({context, page, screenshot}) => {
  const desktop = process.argv[2] === 'desktop';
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
  const topic = page.getByRole('button', {name: /^Fixture Matrix topic\b/});
  const rail = page.getByRole('navigation', {name: 'Topics'});
  const feed = page.getByRole('region', {name: 'Message history'});
  await topic.waitFor();
  const initialRail = await rail.boundingBox();
  const initialTopic = await topic.boundingBox();
  assert.equal(await feed.isVisible(), false);
  if (desktop) {
    assert.ok(initialRail.width < page.viewportSize().width / 2, 'Desktop index uses the same narrow rail as Chat');
    assert.equal(await page.getByRole('main').innerText(), '', 'The desktop conversation pane stays blank until a topic opens');
  } else assert.equal(initialRail.width, page.viewportSize().width, 'Phone Topics uses one pane');
  await screenshot('topics-index');
  await topic.focus();
  await page.keyboard.press('Enter');
  await status(page, 'Ready');
  const bookmark = page.url();
  assert.equal(await feed.evaluate(node => node === document.activeElement), true);
  if (desktop) {
    assert.deepEqual(await rail.boundingBox(), initialRail);
    assert.deepEqual(await topic.boundingBox(), initialTopic, 'Selection does not reflow the desktop row');
  } else assert.equal(await rail.isVisible(), false);
  const back = button(page, 'Back to Topics');
  const search = button(page, 'Search');
  assert.equal(await back.isVisible(), !desktop);
  if (await back.isVisible()) {
    await back.focus();
    await page.keyboard.press('Enter');
    await eventually(() => topic.evaluate(node => node === document.activeElement), 'Back focuses the originating topic');
    await page.keyboard.press('Enter');
    await status(page, 'Ready');
    assert.equal(page.url(), bookmark);
    await back.focus();
    await page.keyboard.press('Tab');
    assert.equal(await search.evaluate(node => node === document.activeElement), true, 'The title is not a tab stop');
  }
  const heading = page.getByRole('heading', {level: 1, name: 'Fixture Matrix topic', exact: true});
  assert.equal(await heading.isVisible(), true);
  const user = page.getByRole('article', {name: 'User', exact: true});
  const assistant = page.getByRole('article', {name: 'Assistant', exact: true});
  const live = page.locator('.tool-live');
  const send = button(page, 'Send');
  const actions = button(page, 'Topic actions');
  const attach = button(page, 'Attach files');
  const files = button(page, 'Files');
  const filesInHeader = await files.isVisible();
  const settings = button(page, 'Topic settings');
  await actions.focus();
  await page.keyboard.press('Enter');
  await eventually(() => settings.evaluate(node => node === document.activeElement), 'Opening Topic actions focuses the first action');
  assert.equal(await button(page, 'Pin topic').isVisible(), true);
  await page.keyboard.press('Escape');
  await eventually(() => actions.evaluate(node => node === document.activeElement), 'Escape returns focus to Topic actions');
  assert.equal(await settings.isVisible(), false);
  await page.keyboard.press('Enter');
  await settings.click();
  await page.keyboard.press('Escape');
  await eventually(() => actions.evaluate(node => node === document.activeElement), 'Leaving Topic settings returns focus to Topic actions');
  if (!filesInHeader) await page.keyboard.press('Enter');
  await files.click();
  await button(page, 'Back to chat').click();
  await eventually(() => (filesInHeader ? files : actions).evaluate(node => node === document.activeElement), 'Leaving Files returns focus to its trigger');
  assert.equal(await page.getByRole('article').count(), 0, 'Matrix topic opens with only its native history');
  assert.equal(await live.isVisible(), false);
  const target = await attach.boundingBox();
  assert.deepEqual([target?.width, target?.height], [44, 44]);
  assert.equal(await send.isEnabled(), false);
  const message = draft(page);
  assert.equal((await feed.innerText()).trim(), '', 'Empty history has no explanatory copy');
  assert.equal(await message.getAttribute('placeholder'), null);
  assert.equal(await page.getByRole('status').filter({hasText: /^Ready$/}).count(), 1);
  const composer = page.locator('.compose-box');
  const edges = () => composer.evaluate(el => {
    const style = getComputedStyle(el);
    return {border: style.borderBottomStyle, outline: style.outlineStyle, width: style.outlineWidth};
  });
  assert.equal((await edges()).border, 'solid', 'Idle composer remains bounded');
  await screenshot('empty-conversation');
  await attach.focus();
  await page.keyboard.press('Tab');
  assert.equal(await message.evaluate(el => el.matches(':focus-visible')), true);
  assert.deepEqual(await edges(), {border: 'solid', outline: 'solid', width: '2px'});
  assert.equal(await message.evaluate(el => getComputedStyle(el).boxShadow), 'none', 'Focus does not underline the input');
  for (const key of ['a', 'b', 'Backspace', 'Backspace']) {
    await message.press(key);
    assert.equal(await send.isEnabled(), Boolean(await message.inputValue()));
    assert.equal(await send.locator('.send-arrow').isVisible(), true, 'Draft edits keep the Send arrow');
    assert.equal(await send.locator('.send-spinner').isVisible(), false, 'Draft edits do not show sending progress');
  }
  await screenshot('empty-conversation-focused');
  const chooser = page.waitForEvent('filechooser');
  await attach.click();
  await (await chooser).setFiles({
    name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('Unsent attachment'),
  });
  assert.equal(await send.isEnabled(), true, 'An attachment-only draft can be sent');
  assert.equal(await send.locator('.send-arrow').isVisible(), true);
  assert.equal(await send.locator('.send-spinner').isVisible(), false, 'Staging an attachment is not sending');
  await button(page, 'Remove draft.txt').click();
  assert.equal(await send.isEnabled(), false);
  await message.focus();
  await page.emulateMedia({forcedColors: 'active'});
  assert.deepEqual(await edges(), {border: 'solid', outline: 'solid', width: '2px'});
  await page.emulateMedia({forcedColors: null});
  if (!desktop) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {bottom: 34}});
    assert.equal(await composer.evaluate(el => getComputedStyle(el.closest('form')).paddingBottom), '34px');
    await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {}});
    await cdp.detach();
  }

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
  await live.waitFor();
  assert.equal(await live.innerText(), '', 'A tool-free reply shows only its progress indicator');
  await status(page, 'Receiving reply');
  assert.equal(await button(page, 'Steer').isVisible(), true);
  assert.equal(await button(page, 'Steer').isEnabled(), false);
  assert.equal(await page.locator('#notice').textContent(), '');
  await actions.click();
  assert.equal(await button(page, 'Stop').isVisible(), true);
  await screenshot('topic-actions');
  await actions.click();
  await screenshot('reply-in-progress');
  assert.equal((await fetch(`${process.env.CHANNELS_TEST_MODEL}/release`, {method: 'POST'})).status, 204);
  await assistant.locator('strong').filter({hasText: /^Fixture reply$/}).waitFor();
  await assistant.getByRole('listitem').filter({hasText: /^Verified list item$/}).waitFor();
  await status(page, 'Ready');
  assert.equal(await pending.count(), 0);
  assert.ok(await user.evaluate((row, previous) => row === previous, outgoing), 'The exact echo settles the existing bubble');
  assert.deepEqual(await arrivals(), ['user', 'assistant']);
  assert.ok(await feed.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight <= 1),
    'The latest messages stay in view at the bottom');
  await screenshot('incoming-reply');
  await page.locator('#thread').evaluate(thread => {
    for (const animation of thread.getAnimations({subtree: true})) animation.finish();
    window.captureArrival = false;
  });
  assert.equal(await user.textContent(), first, 'User Markdown must remain literal');
  assert.equal(await draft(page).inputValue(), '');
  assert.equal(await live.isVisible(), false);
  assert.equal(await page.locator('details.tool-trace').count(), 0);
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
  if (desktop) {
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
  const header = page.locator(desktop ? '.chat-head' : '#topic-header');
  const initialHeader = await header.boundingBox();
  assert.equal(initialHeader.y, 0);
  const scrollTop = () => feed.evaluate(node => node.scrollTop);
  await feed.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const bottom = await scrollTop();
  assert.ok(bottom > 0, 'The transcript has room to scroll');
  await feed.focus();
  await page.keyboard.press('PageUp');
  await eventually(async () => await scrollTop() < bottom, 'PageUp scrolls the transcript');
  assert.deepEqual(await header.boundingBox(), initialHeader, 'Header stays at the viewport top during scrolling');
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'Only the transcript scrolls');
  await screenshot('scrolled-chat');
  if (desktop) {
    await page.keyboard.press('Home');
    await eventually(async () => await scrollTop() === 0, 'Home reaches the start of the transcript');
    await button(page, 'New topic').click();
    await page.getByRole('textbox', {name: 'Channel name'}).fill('Second layout topic');
    await button(page, 'Create topic').click();
    await status(page, 'Ready');
    const other = button(page, 'Second layout topic');
    assert.equal(await other.getAttribute('aria-current'), 'true');
    assert.deepEqual(await rail.boundingBox(), initialRail);
    await topic.focus();
    await page.keyboard.press('Enter');
    await status(page, 'Ready');
    assert.equal(page.url(), bookmark);
    assert.equal(await topic.getAttribute('aria-current'), 'true');
    assert.equal(await other.getAttribute('aria-current'), null);
    assert.equal(await scrollTop(), 0, 'Switching topics restores the earlier transcript position');
    await screenshot('switched-topic');
  }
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
  const searchHeader = await page.locator('#workspace .work-head').boundingBox();
  assert.equal(searchHeader.y, 0);
  assert.equal(searchHeader.height, initialHeader.height, 'Chat and Search share the navigation bar height');
  await screenshot('search');
  await page.getByRole('searchbox').fill('Timeline first turn');
  await button(page, 'Find messages').click();
  await page.getByRole('button', {name: /Timeline first turn/}).click();
  await eventually(() => user.first().evaluate(row => row === document.activeElement), 'Search jumps to and focuses the old message');
  await screenshot('preserved-history');
  return {bookmark: new URL(bookmark).hash, transcriptCursor: continued, rowsAfterFreshContext: rows.length,
    animated: ['user', 'assistant'], readingPosition, reducedMotion: 'no arrivals', reloadMotion: 'no arrivals'};
});
