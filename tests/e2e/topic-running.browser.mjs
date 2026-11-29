import assert from 'node:assert/strict';
import {button, createTopic, draft, origin, run, status} from './browser.mjs';

await run('topic-running', async ({context, page, screenshot}) => {
  const phone = process.argv[2] === 'phone';
  const subject = page.locator('#topic-rows button').filter({hasText: 'Fixture Matrix topic'});
  const indicator = subject.locator('.running-mark');
  const pinned = subject.locator('.pin-mark');
  const unread = subject.locator('.unread-count');
  const other = button(page, 'Other conversation');
  const back = () => button(page, 'Back to Topics').click();
  const actions = () => button(page, 'Topic actions').click();
  const release = async path => {
    assert.equal((await fetch(`${process.env.CHANNELS_TEST_MODEL}/${path}`, {method: 'POST'})).status, 204);
  };
  const begin = async () => {
    await draft(page).fill('Steering late turn');
    await button(page, 'Send').click();
    await release('wait-late');
    await status(page, 'Receiving reply');
  };

  await createTopic(page, 'Other conversation');
  if (phone) await back();
  await subject.click();
  await status(page, 'Ready');
  await actions();
  await button(page, 'Pin topic').click();
  if (phone) await back();
  await pinned.waitFor();
  await unread.waitFor();
  const geometry = () => Promise.all([subject, subject.locator('.topic-name'), pinned, unread].map(item => item.boundingBox()));
  const idle = await geometry();
  assert.equal(await indicator.isVisible(), false);
  if (phone) await subject.click();
  await status(page, 'Ready');
  await draft(page).fill('Unsent draft');
  if (phone) await back();
  assert.equal(await indicator.isVisible(), false, 'A draft is not a running reply');
  if (phone) await subject.click();
  await status(page, 'Ready');
  await begin();

  if (phone) await back();
  await other.click();
  await status(page, 'Ready');
  const otherUrl = page.url();
  if (phone) await back();
  await indicator.waitFor();
  await page.getByRole('button', {name: /Fixture Matrix topic.*Hermes reply in progress.*unread.*Pinned/i}).waitFor();
  assert.deepEqual(await geometry(), idle, 'Showing the indicator moves neither the title nor the other markers');
  await screenshot('working-with-unread-and-pin');

  // Reconnect on a route that never mounts the running topic's session.
  await page.reload();
  await indicator.waitFor();
  await context.setOffline(true);
  await indicator.waitFor({state: 'hidden'});
  assert.equal(await pinned.isVisible(), true);
  assert.equal(await unread.isVisible(), true);
  await context.setOffline(false);
  await indicator.waitFor();
  await release('release');
  await indicator.waitFor({state: 'hidden'});
  assert.equal(await pinned.isVisible(), true);
  assert.equal(await unread.isVisible(), true);
  await screenshot('settled-in-background');

  await subject.click();
  await page.locator('#thread').getByText('The original reply finished.').waitFor();
  await status(page, 'Ready');
  await begin();
  if (phone) await back();
  await indicator.waitFor();
  if (phone) await subject.click();
  await actions();
  await button(page, 'Stop').click();
  try {
    await status(page, 'Ready');
    await page.goto(phone ? `${origin}/#/topics` : otherUrl);
    await pinned.waitFor();
    await indicator.waitFor({state: 'hidden'});
  } finally {
    await release('release');
  }
  return {draft: 'not running', switchedTopic: true, nameAndMarkersDoNotMove: true, reconnect: 'hidden offline; restored while running',
    backgroundCompletion: 'cleared while keeping unread and pinned', stop: 'cleared'};
});
