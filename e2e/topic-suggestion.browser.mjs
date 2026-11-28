import assert from 'node:assert/strict';
import {button, createTopic, draft, eventually, run, status} from './browser.mjs';

await run('topic-suggestion', async ({page, screenshot}) => {
  const writes = [], creates = [];
  let dropCreate = false, committed, transcript, opened;
  await page.routeWebSocket('**/api/ws?*', browser => {
    const upstream = browser.connectToServer();
    const pending = new Map();
    browser.onMessage(raw => {
      const {id, method, params} = JSON.parse(raw);
      pending.set(id, {method, params});
      if (['topic.create', 'prompt.submit', 'session.create'].includes(method)) writes.push(method);
      if (method === 'topic.create') creates.push(params);
      upstream.send(raw);
    });
    upstream.onMessage(raw => {
      const {id, result} = JSON.parse(raw);
      const request = pending.get(id);
      pending.delete(id);
      const assistant = result?.rows?.find(row => row.role === 'assistant' && row.text?.includes('Spring release notes'));
      if (assistant) transcript = assistant;
      if (request?.method === 'topic.history' && request.params.session_id === committed) opened = result;
      if (request?.method === 'topic.create' && dropCreate && result?.session_id) {
        dropCreate = false;
        committed = result.session_id;
        void browser.close({code: 1011, reason: 'Fixture lost the response after commit'});
        return;
      }
      browser.send(raw);
    });
  });

  await createTopic(page, 'Release planning');
  const source = page.url();
  for (const prompt of ['Topic suggestion: User text only', 'Malformed suggestion fixture', 'Topic suggestion fixture']) {
    await draft(page).fill(prompt);
    await button(page, 'Send').click();
    await status(page, 'Ready');
  }
  const review = button(page, 'Review topic suggestion');
  await eventually(() => review.count(), 'Expected a review control on the persisted reply').catch(error => {
    throw new Error(`Stored fixture row: ${JSON.stringify(transcript)}`, {cause: error});
  });
  assert.equal(await review.count(), 1);
  assert.match(await review.locator('..').innerText(), /Spring release notes/);
  const unsent = 'Keep these release notes unsent';
  const name = page.getByRole('textbox', {name: 'Channel name'});
  const create = button(page, 'Create topic');
  const dialog = page.getByRole('dialog', {name: 'New topic'});
  const counts = writes.length;
  await draft(page).fill(unsent);
  await review.click();
  assert.equal(await name.inputValue(), 'Spring release notes');
  await name.fill('Cancel this edit');
  await button(page, 'Cancel').click();
  assert.equal(await dialog.count(), 0);
  assert.equal(await draft(page).inputValue(), unsent);
  assert.equal(writes.length, counts);

  await review.click();
  await name.fill('Edited release notes');
  await screenshot('review');
  dropCreate = true;
  await create.click();
  await eventually(() => committed, 'Fixture did not commit the first confirmation');
  await page.getByText('Topic creation wasn’t confirmed.', {exact: false}).waitFor();
  assert.equal(await name.inputValue(), 'Edited release notes');
  assert.equal(await draft(page).inputValue(), unsent);
  assert.equal(creates.length, 2, 'No automatic retry');
  await create.click();
  await page.waitForURL(`**/#/chat/${committed}`);
  await status(page, 'Ready');
  assert.equal(await page.locator('#thread article').count(), 0);
  assert.deepEqual(opened?.segments, []);
  assert.match(opened?.target, /^empty-/);
  assert.deepEqual(creates[2], creates[1]);
  assert.equal(await draft(page).inputValue(), '');

  // Return without a reload first to verify the source draft, then retry from persisted history.
  const back = button(page, 'Back to Topics');
  if (await back.isVisible()) await back.click();
  await button(page, 'Release planning').click();
  await page.waitForURL(source);
  await review.waitFor();
  assert.equal(await draft(page).inputValue(), unsent);
  await page.reload();
  await review.click();
  await name.fill('Different title on second review');
  await create.click();
  await page.waitForURL(`**/#/chat/${committed}`);
  assert.equal(creates[3].request_id, creates[1].request_id);
  assert.deepEqual(writes.slice(counts), ['topic.create', 'topic.create', 'topic.create']);
  await page.goto(new URL('/#/topics', source).href);
  await button(page, 'Edited release notes').waitFor();
  assert.equal(await button(page, 'Edited release notes').count(), 1);
  assert.equal(await button(page, 'Different title on second review').count(), 0);
  return ['Only persisted title-only assistant output is actionable', 'Review and cancel are read-only',
    'Lost response retains the edited title and source draft without automatic retry',
    'Retry and repeat after reload return one empty, sessionless topic with the first confirmed title'];
});
