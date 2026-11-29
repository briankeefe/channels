import assert from 'node:assert/strict';
import {origin, run} from './browser.mjs';

await run('topic-loading', async ({page, screenshot}) => {
  const skeleton = page.locator('#topics-skeleton');
  const rows = page.locator('#topics-rows-state');
  const fixture = page.getByRole('button', {name: /^Fixture Matrix topic\b/});
  const status = page.getByRole('status').and(page.locator('#topics-status'));
  let gate = Promise.withResolvers();
  let listingHeld = Promise.withResolvers();
  let hold = true;
  let drop;
  await page.routeWebSocket('**/api/ws?*', socket => {
    const upstream = socket.connectToServer();
    const listing = new Set();
    drop = () => socket.close();
    socket.onMessage(message => {
      const frame = JSON.parse(message);
      if (frame.method === 'topic.list') listing.add(frame.id);
      upstream.send(message);
    });
    upstream.onMessage(async message => {
      if (listing.delete(JSON.parse(message).id) && hold) {
        listingHeld.resolve();
        await gate.promise;
      }
      socket.send(message);
    });
  });
  await page.goto(`${origin}/#/topics`);
  await skeleton.waitFor();
  assert.equal(await rows.getAttribute('aria-busy'), 'true');
  assert.equal(await status.textContent(), 'Connecting to Hermes…');
  assert.equal(await skeleton.getAttribute('aria-hidden'), 'true');
  assert.equal(await skeleton.getByRole('button').count(), 0);
  assert.equal(await fixture.count(), 0);
  const geometry = () =>
    skeleton.evaluate(node => {
      const {top, bottom} = node.getBoundingClientRect();
      const row = node.lastElementChild.getBoundingClientRect();
      return {
        top,
        bottom,
        lastTop: row.top,
        lastBottom: row.bottom,
        count: node.childElementCount
      };
    });
  const slow = await geometry();
  assert.ok(
    slow.count > 4 && slow.bottom >= page.viewportSize().height - 24,
    'Fill the visible Topics list'
  );
  assert.ok(
    slow.lastTop < slow.bottom && slow.lastBottom >= slow.bottom,
    'Clip only the last placeholder'
  );
  await screenshot('slow');
  const viewport = page.viewportSize();
  await page.setViewportSize({...viewport, height: viewport.height - 180});
  await page.waitForFunction(
    count =>
      document.querySelector('#topics-skeleton').childElementCount < count,
    slow.count
  );
  await page.setViewportSize(viewport);
  await page.waitForFunction(
    count =>
      document.querySelector('#topics-skeleton').childElementCount === count,
    slow.count
  );
  gate.resolve();
  await fixture.waitFor();
  assert.equal(await skeleton.isVisible(), false);
  assert.equal(await rows.getAttribute('aria-busy'), 'false');
  assert.equal(
    (await fixture.boundingBox()).y,
    slow.top,
    'First real row stays aligned'
  );

  gate = Promise.withResolvers();
  listingHeld = Promise.withResolvers();
  await drop();
  await status.filter({hasText: 'Reconnecting…'}).waitFor();
  await listingHeld.promise;
  await screenshot('reconnecting');
  assert.equal(await fixture.isVisible(), true);
  assert.equal(await skeleton.isVisible(), false);
  assert.equal(await rows.getAttribute('aria-busy'), 'true');
  gate.resolve();
  await status.waitFor({state: 'hidden'});

  // Freeze browser time so a real registry response can finish inside the reveal window.
  hold = false;
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.reload();
  await fixture.waitFor();
  assert.equal(await skeleton.isVisible(), false);
  await page.clock.runFor(200);
  assert.equal(
    await skeleton.isVisible(),
    false,
    'No delayed reveal after a fast load'
  );
  await screenshot('fast');
  return {
    slowPlaceholderRows: slow.count,
    firstRowShiftPx: 0,
    warmRowsRetained: true,
    fastReveal: false
  };
});
