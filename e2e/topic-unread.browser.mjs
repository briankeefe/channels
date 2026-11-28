import assert from 'node:assert/strict';
import {readFile, rename, writeFile} from 'node:fs/promises';
import {button, createTopic, draft, eventually, origin, run, status} from './browser.mjs';

await run('topic-unread', async ({page}) => {
  const projection = process.env.CHANNELS_TEST_MATRIX_INDEX;
  const scheduledEvent = 'a'.repeat(32);
  const readCalls = [];
  page.on('websocket', socket => socket.on('framesent', ({payload}) => {
    const frame = JSON.parse(payload);
    if (frame.method === 'topic.read') readCalls.push(frame.params.event);
  }));
  for (const name of ['Weekly digest', 'Design review']) {
    await createTopic(page, name);
    await draft(page).fill(`Prepare ${name}`);
    await button(page, 'Send').click();
    await page.getByText('Fixture reply', {exact: true}).waitFor();
    await status(page, 'Ready');
  }
  const {digest, review, replyEvent} = await page.evaluate(async () => {
    const {HermesClient} = await import('/hermes-client.js');
    const client = new HermesClient({});
    try {
      await client.connect();
      const topics = await client.listTopics();
      const digest = topics.find(({name}) => name === 'Weekly digest');
      const review = topics.find(({name}) => name === 'Design review');
      const weekly = await client.openTopic(digest.id);
      await client.pinTopic(digest.id, true, weekly.fence);
      const design = await client.openTopic(review.id);
      return {digest: {...digest, session: weekly.fence}, review: design.fence,
        replyEvent: design.messages.find(({role}) => role === 'assistant').event};
    } finally {
      client.close();
    }
  });
  await page.goto(`${origin}/#/topics`);
  const index = JSON.parse(await readFile(projection));
  const stamp = Date.now() / 1000;
  // Publish the actual Hermes reply identity and a synthetic scheduled-result watermark.
  await writeFile(`${projection}.next`, JSON.stringify({...index, generated_at: stamp,
    replies: [[review, replyEvent, stamp]], cron: [[digest.session, scheduledEvent, stamp]]}));
  await rename(`${projection}.next`, projection);

  const filter = button(page, 'Unread');
  const rows = page.locator('#topic-rows').getByRole('button');
  const reply = button(page, 'Design review 1 unread');
  const scheduled = button(page, 'Weekly digest 1 unread Pinned');
  const readTopic = page.getByRole('button', {name: /^Fixture Matrix topic\b/});
  await scheduled.waitFor();
  await reply.waitFor();
  await readTopic.waitFor();
  await page.getByRole('button', {name: 'App settings'}).focus();
  await page.keyboard.press('Tab');
  assert.equal(await filter.evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Space');
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  assert.equal(await rows.count(), 2);
  assert.match(await rows.first().textContent(), /Weekly digest/);
  assert.equal(await reply.isVisible(), true);
  assert.equal(await readTopic.count(), 0);
  await page.keyboard.press('Enter');
  await readTopic.waitFor();
  assert.equal(await filter.getAttribute('aria-pressed'), 'false');
  assert.equal(await reply.isVisible(), true);
  assert.equal(await scheduled.isVisible(), true);
  assert.deepEqual(readCalls, [], 'Toggling never acknowledges unread events');

  await page.keyboard.press('Enter');
  await reply.press('Enter');
  await page.getByText('Fixture reply', {exact: true}).waitFor();
  await eventually(() => readCalls.includes(replyEvent), 'Opening the reply retained foreground acknowledgement');
  if (process.argv[2] === 'phone') await button(page, 'Back to Topics').click();
  else assert.match(page.url(), /#\/chat\//, 'The desktop rail does not close the conversation');
  await scheduled.waitFor();
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  await eventually(async () => await rows.count() === 1, 'The read reply leaves the filtered list');
  if (process.argv[2] === 'phone') assert.equal(await filter.evaluate(node => node === document.activeElement), true);

  await scheduled.focus();
  await page.evaluate(async ({id, event}) => {
    const {HermesClient} = await import('/hermes-client.js');
    const client = new HermesClient({});
    try {
      await client.connect();
      await client.listTopics();
      await client.readTopic(id, event);
    } finally {
      client.close();
    }
  }, {id: digest.id, event: scheduledEvent});
  await page.getByRole('status').filter({hasText: 'No unread topics.'}).waitFor();
  assert.equal(await rows.count(), 0);
  assert.equal(await filter.evaluate(node => node === document.activeElement), true, 'Focus survives a row disappearing');
  await page.keyboard.press('Space');
  assert.equal(await rows.count(), 3);
  assert.ok(readCalls.includes(scheduledEvent));
  return {replyAndScheduledVisible: true, toggleAcknowledgements: 0, readRemovalAndFocus: true};
});
