import assert from 'node:assert/strict';
import {button, createTopic, draft, eventually, origin, run} from './browser.mjs';

await run('topic-pin', async ({context, page}) => {
  const writes = [], methods = [];
  let stale = false;
  await page.routeWebSocket('**/api/ws?*', browser => {
    const server = browser.connectToServer();
    browser.onMessage(raw => {
      const frame = JSON.parse(raw);
      methods.push(frame.method);
      if (frame.method !== 'topic.metadata' || frame.params.operation !== 'sidebar') return server.send(raw);
      writes.push(frame.params.payload.pinned);
      if (stale) frame.params.expected_target = 'no-longer-current';
      server.send(JSON.stringify(frame));
    });
  });

  const peerContext = await context.browser().newContext();
  const login = await peerContext.request.post(`${origin}/auth/password-login`, {
    headers: {Origin: origin}, data: {provider: 'basic', username: 'fixture',
      password: process.env.CHANNELS_TEST_PASSWORD, next: '/'},
  });
  assert.equal(login.status(), 200);
  const peer = await peerContext.newPage();
  const name = 'Fixture Matrix topic';
  const order = tab => tab.locator('#topic-rows .topic-name').allTextContents();
  const more = button(page, `More actions for ${name}`);
  const pin = button(page, 'Pin topic');
  const unpin = button(page, 'Unpin topic');
  const status = page.locator('#row-action-status');
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const phone = process.argv[2] === 'phone';
  const pointer = locator => phone ? locator.tap() : locator.click();

  await page.goto(`${origin}/#/topics`);
  await more.waitFor();
  await createTopic(peer, 'Newer topic');
  await draft(peer).fill('Keep this draft');
  const peerRoute = peer.url();
  await eventually(async () => (await order(page))[0] === 'Newer topic', 'Newer topic starts first');
  const box = await more.boundingBox();
  assert.deepEqual([box.width, box.height], [44, 44]);

  await more.press('Enter');
  await pin.waitFor();
  assert.equal(await focused(pin), true, 'Opening by keyboard focuses Pin topic');
  await page.keyboard.press('Escape');
  await pin.waitFor({state: 'hidden'});
  assert.equal(await focused(more), true, 'Escape returns focus without acting');
  assert.deepEqual(writes, []);

  await page.emulateMedia({reducedMotion: 'reduce'});
  await more.press('Space');
  assert.equal(await pin.evaluate(el => getComputedStyle(el.parentElement).animationName), 'none');
  await page.keyboard.press('Enter');
  await eventually(async () => (await order(page))[0] === name, 'Confirmed pin moves the unopened topic first');
  assert.equal(await focused(more), true, 'Focus remains on the moved topic');
  assert.equal(await status.textContent(), `Pinned ${name}.`);
  assert.equal(page.url(), `${origin}/#/topics`);
  assert.equal(methods.some(method => /^(session\.|topic\.initialize$)/.test(method)), false,
    'List pinning does not open history or create a Hermes session');
  if (!phone) await eventually(async () => (await order(peer))[0] === name, 'Open second client sees the new order');
  assert.equal(peer.url(), peerRoute);
  assert.equal(await draft(peer).inputValue(), 'Keep this draft');

  await page.reload();
  await more.waitFor();
  assert.equal((await order(page))[0], name);
  await pointer(more);
  await unpin.waitFor();
  stale = true;
  await pointer(unpin);
  await eventually(async () => (await status.textContent()).includes('wasn’t confirmed'), 'Stale pin write shows an error');
  assert.equal(await status.evaluate(el => !el.classList.contains('sr')), true);
  assert.equal((await order(page))[0], name, 'No optimistic reorder on refusal');

  stale = false;
  await pointer(more);
  await eventually(() => unpin.isEnabled(), 'Reopening allows explicit retry after refresh');
  await pointer(unpin);
  await eventually(async () => (await order(page))[0] === 'Newer topic', 'Confirmed unpin restores recent order');
  assert.deepEqual(writes, [true, false, false], 'No write on Escape or auto-retry on refusal');
  assert.equal(await status.textContent(), `Unpinned ${name}.`);
  await peerContext.close();
  return ['Keyboard focus and Escape', 'Sessionless pin and cross-client persistence', 'Unchanged route and draft',
    'Reduced motion', 'Stale-write feedback and explicit unpin'];
});
