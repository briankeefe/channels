import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {button, createTopic, draft, eventually, origin, run, status} from './browser.mjs';

await run('reply-attachments', async ({context, page, screenshot}) => {
  const remoteRequests = [];
  page.on('request', request => {
    if (new URL(request.url()).hostname === 'example.invalid') remoteRequests.push(request.url());
  });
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
  assert.equal(await page.getByRole('article', {name: 'User'}).last().innerText(), 'Show the full-resolution PNG');
  const jpeg = await send('Show the reply JPEGs', 'Full-resolution JPEGs.');
  const product = await send('Show me the product photo', 'Product photo.');
  assert.equal(await page.getByRole('article', {name: 'User'}).last().innerText(), 'Show me the product photo');
  const other = await send('Show the other attachments', 'Other attachments.');
  const view = (reply, name) => reply.getByRole('img', {name, exact: true});
  const decoded = image => image.evaluate(node => node.naturalWidth === 640 && node.naturalHeight === 240);

  for (const [reply, name, source, mime] of [
    [answer, 'fixture.png', 'fixture.png', 'image/png'],
    [jpeg, 'fixture.jpg', 'fixture.jpg', 'image/jpeg'],
    [jpeg, 'fixture.JPEG', 'fixture.jpg', 'image/jpeg'],
    [product, 'fixture.JPEG', 'fixture.jpg', 'image/jpeg'],
  ]) {
    assert.doesNotMatch(await reply.innerText(), /MEDIA:|\/cache\/generated\//);
    const image = view(reply, name);
    await image.scrollIntoViewIfNeeded();
    await eventually(() => decoded(image), `Verified ${name} did not decode inline at full resolution`);
    const url = new URL(await image.getAttribute('src'), origin);
    assert.match(url.pathname, /^\/media\/outputs\/[a-f0-9]{64}\//);
    const response = await context.request.get(url.href);
    assert.equal(response.status(), 200);
    assert.equal(response.headers()['content-type'], mime);
    assert.match(response.headers()['content-disposition'], /^attachment;/);
    const downloadLink = reply.getByRole('link', {name: `Download ${name}`, exact: true});
    const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
    assert.equal(download.suggestedFilename(), name);
    assert.deepEqual(await readFile(await download.path()),
      await readFile(join(process.env.CHANNELS_TEST_ARTIFACTS, source)));
  }

  assert.equal(await other.locator('img,iframe').count(), 0);
  const notes = other.getByRole('link', {name: 'notes.txt', exact: true});
  const [download] = await Promise.all([page.waitForEvent('download'), notes.click()]);
  assert.equal(download.suggestedFilename(), 'notes.txt');
  assert.equal(await readFile(await download.path(), 'utf8'), 'Synthetic notes\n');
  const link = other.getByRole('link', {name: 'Ordinary link', exact: true});
  assert.equal(await link.getAttribute('href'), 'https://example.invalid/example.jpg');
  assert.equal(await link.getAttribute('download'), null);
  assert.deepEqual(remoteRequests, []);

  const url = new URL(await view(jpeg, 'fixture.jpg').getAttribute('src'), origin);
  const anon = await context.browser().newContext();
  try {
    assert.equal((await anon.request.get(url.href)).status(), 401);
  } finally {
    await anon.close();
  }

  await page.reload();
  for (const [reply, name] of [[answer, 'fixture.png'], [jpeg, 'fixture.jpg'], [jpeg, 'fixture.JPEG']]) {
    const image = view(reply, name);
    await image.scrollIntoViewIfNeeded();
    await eventually(() => decoded(image), `${name} did not reappear after reloading persisted history`);
  }
  const image = view(jpeg, 'fixture.jpg');
  await image.scrollIntoViewIfNeeded();
  await screenshot('verified-jpeg');
  await image.click();
  const dialog = page.getByRole('dialog', {name: 'Image preview'});
  await dialog.getByRole('img', {name: 'fixture.jpg'}).waitFor();
  await button(dialog, 'Back').click();

  const files = button(page, 'Files');
  if (!(await files.isVisible())) await button(page, 'Topic actions').click();
  await files.click();
  await button(page.locator('.attachment-item').filter({hasText: 'fixture.jpg'}), 'Jump to message').click();
  await eventually(() => jpeg.evaluate(node => node === document.activeElement), 'Files did not jump to the producing reply');
  return {inline: 'PNG and both JPEG extensions, 640 × 240', downloads: 'original names and bytes',
    signedOut: 401, reload: true, preview: true, filesJump: true, otherLinksUnchanged: true};
});
