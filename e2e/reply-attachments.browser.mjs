import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {button, createTopic, draft, eventually, origin, run, status} from './browser.mjs';

await run('reply-attachments', async ({context, page, screenshot}) => {
  await createTopic(page, 'Reply attachments');
  const send = async (prompt, reply) => {
    await draft(page).fill(prompt);
    await button(page, 'Send').click();
    const answer = page.getByRole('article', {name: 'Assistant'}).filter({hasText: reply});
    await answer.waitFor();
    await status(page, 'Ready');
    return answer;
  };

  const preview = await send('Try a Desktop preview', 'Desktop preview attempt.');
  const raw = await preview.innerText();
  assert.match(raw, /::preview\{file="[^"]+\/cache\/scratch\/example-preview\.html"\}/);
  assert.equal(await preview.locator('iframe,img,a').count(), 0);
  assert.equal((await context.request.get(`${origin}/api/files/download`, {
    params: {path: /file="([^"]+)"/.exec(raw)[1]},
  })).status(), 404);

  const answer = await send('Show the full-resolution PNG', 'Full-resolution PNG.');
  const image = answer.getByRole('img', {name: 'fixture.png'});
  const decoded = () => image.evaluate(node => node.naturalWidth === 640 && node.naturalHeight === 240);
  const caption = () => page.getByRole('article', {name: 'User'}).last().innerText();
  assert.equal(await caption(), 'Show the full-resolution PNG');
  assert.doesNotMatch(await answer.innerText(), /MEDIA:/);
  await image.waitFor();
  await eventually(decoded, 'Verified reply PNG did not decode inline at full resolution');
  const url = new URL(await image.getAttribute('src'), origin);
  const png = await context.request.get(url.href);
  assert.equal(png.status(), 200);
  assert.match(png.headers()['content-disposition'], /^attachment;/);
  assert.deepEqual(await png.body(), await readFile(join(process.env.CHANNELS_TEST_ARTIFACTS, 'fixture.png')));
  assert.equal((await context.browser().newContext().then(async anon => {
    try { return (await anon.request.get(url.href)).status(); }
    finally { await anon.close(); }
  })), 401);

  await page.reload();
  await image.waitFor();
  await eventually(decoded, 'Verified PNG did not reappear after reloading persisted history');
  await screenshot('verified-png');
  await image.click();
  const dialog = page.getByRole('dialog', {name: 'Image preview'});
  await dialog.getByRole('img', {name: 'fixture.png'}).waitFor();
  await button(dialog, 'Back').click();

  const files = button(page, 'Files');
  if (!(await files.isVisible())) await button(page, 'Topic actions').click();
  await files.click();
  await button(page, 'Jump to message').click();
  await eventually(() => answer.evaluate(node => node === document.activeElement), 'Files did not jump to the producing reply');
  return {inline: '640 × 240, byte-for-byte', signedOut: 401, reload: true, preview: true, filesJump: true};
});
