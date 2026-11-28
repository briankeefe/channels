import assert from 'node:assert/strict';
import {button, createTopic, draft, eventually, run, status} from './browser.mjs';

await run('reply-to-message', async ({context, page, screenshot}) => {
  const submissions = [], steering = [];
  let continued = false;
  await page.routeWebSocket('**/api/ws?*', browser => {
    const stock = browser.connectToServer();
    browser.onMessage(raw => {
      const frame = JSON.parse(raw);
      if (frame.method === 'prompt.submit') submissions.push(frame.params.text);
      if (frame.method === 'session.steer') steering.push(frame.params.text);
      if (frame.method !== 'session.transcript') return stock.send(raw);
      continued ||= Boolean(frame.params.cursor);
      stock.send(JSON.stringify({...frame, params: {...frame.params, limit: 1}}));
    });
  });
  await createTopic(page, 'Vocabulary fixture');
  const message = draft(page), send = button(page, 'Send');
  const excerpt = page.locator('#reply-excerpt'), remove = button(page, 'Remove reply quote');
  const user = page.getByRole('article', {name: 'User', exact: true});
  const assistant = page.getByRole('article', {name: 'Assistant', exact: true});
  const question = 'Show the vocabulary card';
  const definition = 'Laconic means using very few words.';
  const followup = 'Use it in a sentence.';
  const original = assistant.filter({hasText: definition});
  const reply = button(original, 'Reply to assistant message');
  await message.fill(question);
  await send.click();
  await original.waitFor();
  await status(page, 'Ready');
  assert.ok(continued, 'Wings read a real older transcript page');
  const rowId = await original.getAttribute('data-id');
  const originalText = await original.locator('.reply-copy').textContent();
  assert.match(originalText, /cache\/scratch\/card\.html/);
  assert.equal(await reply.count(), 1);
  assert.equal(await user.getByRole('button').count(), 0, 'The user bubble has no message actions');
  const copy = button(original, 'Copy assistant message');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await copy.click();
  await original.getByRole('status').filter({hasText: /^Copied$/}).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), definition);
  assert.equal(await excerpt.isVisible(), false, 'Copy does not select a reply');
  await reply.focus();
  await page.keyboard.press('Enter');
  assert.equal(await excerpt.textContent(), definition);
  assert.equal(await send.isEnabled(), false, 'A quote alone does not send');
  assert.ok(await message.evaluate(field => field === document.activeElement));
  await message.fill('A draft to keep');
  await remove.click();
  assert.equal(await message.inputValue(), 'A draft to keep');
  assert.equal(await excerpt.isVisible(), false);
  assert.deepEqual(submissions, [question], 'Selecting and canceling never submit');

  // A selected quote is still a normal Send, even while a different turn is running.
  await message.fill('Timeline first turn, held by the fixture');
  await send.click();
  await status(page, 'Receiving reply');
  await reply.click();
  await message.fill(followup);
  assert.equal(await excerpt.textContent(), definition);
  assert.equal(await button(page, 'Steer').count(), 0);
  assert.equal(await send.isEnabled(), false);
  await message.press('Enter');
  assert.equal(submissions.length, 2);
  assert.deepEqual(steering, []);
  assert.equal((await fetch(`${process.env.CHANNELS_TEST_MODEL}/release`, {method: 'POST'})).status, 204);
  await status(page, 'Ready');
  assert.equal(submissions.length, 2, 'Becoming idle must not send a quoted draft');

  const other = page.getByRole('button', {name: /^Fixture Matrix topic/});
  if (!(await other.isVisible())) await button(page, 'Back to Topics').click();
  await other.click();
  await status(page, 'Ready');
  assert.equal(await excerpt.isVisible(), false);
  assert.equal(await message.inputValue(), '');
  if (await button(page, 'Back to Topics').isVisible()) await button(page, 'Back to Topics').click();
  await button(page, 'Vocabulary fixture').click();
  await status(page, 'Ready');
  assert.equal(await excerpt.textContent(), definition);
  assert.equal(await message.inputValue(), followup);
  assert.equal(await original.getAttribute('data-id'), rowId);

  await page.route('**/media/file-uploads/*', route => route.abort());
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Attach files').click()]);
  await chooser.setFiles({name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Fixture')});
  await send.click();
  await eventually(async () => (await page.locator('#notice').textContent()).includes('Attachment upload failed'),
    'Expected a definite send failure from the attachment upload');
  assert.equal(await message.inputValue(), followup);
  assert.equal(await excerpt.textContent(), definition);
  assert.equal(submissions.length, 2);
  assert.equal(await page.getByRole('article', {name: 'Unconfirmed user message'}).count(), 0);
  await button(page, 'Remove note.txt').click();
  await remove.click();

  await button(page, 'Topic actions').click();
  await button(page, 'Topic settings').click();
  await button(page, 'Start fresh').click();
  await button(page, 'Confirm start fresh').click();
  await page.getByRole('separator', {name: 'Fresh context'}).waitFor();
  await status(page, 'Ready');
  assert.equal(await send.isEnabled(), false, 'Start fresh still requires reviewing a draft from the old context');
  await button(page, 'Use draft in this context').click();
  await reply.click();
  assert.equal(await excerpt.textContent(), definition);
  assert.equal(await original.getAttribute('data-id'), rowId);
  const quoteBox = await page.locator('#reply-draft').boundingBox();
  assert.ok(quoteBox.height <= 46, 'One compact row includes the remove target');
  assert.equal(await message.inputValue(), followup);
  await screenshot('quote-selected');
  await send.click();
  await assistant.getByText('Model received the exact quote.', {exact: true}).waitFor();
  await status(page, 'Ready');
  assert.deepEqual(submissions, [question, 'Timeline first turn, held by the fixture',
    `Replying to an earlier assistant message:\n> ${definition}\n\n${followup}`]);
  assert.equal(await original.locator('.reply-copy').textContent(), originalText, 'Reply did not edit the historical message');
  assert.equal(await excerpt.isVisible(), false);
  assert.equal(await message.inputValue(), '');
  return {stockModelReceivedExactQuote: true, persistedPage: true, freshContext: true,
    cancelKeptText: true, uploadFailureKeptQuote: true, topicScopedDraft: true, noSteeringOrAutosend: true};
});
