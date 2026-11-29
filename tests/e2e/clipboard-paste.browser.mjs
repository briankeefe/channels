import assert from 'node:assert/strict';
import {
  button,
  createTopic,
  draft,
  eventually,
  origin,
  run,
  status
} from './browser.mjs';

async function checkRemoveAlignment(remove) {
  const {width, height, iconOffset, rowOffset} = await remove.evaluate(el => {
    const box = el.getBoundingClientRect();
    const icon = el.querySelector('svg')?.getBoundingClientRect();
    const row = el.parentElement.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      iconOffset:
        icon?.width &&
        Math.hypot(
          icon.x + icon.width / 2 - box.x - box.width / 2,
          icon.y + icon.height / 2 - box.y - box.height / 2
        ),
      rowOffset: Math.abs(row.y + row.height / 2 - box.y - box.height / 2)
    };
  });
  assert.ok(
    width >= 44 && height >= 44,
    'Remove keeps a 44 × 44 CSS px target'
  );
  assert.ok(
    Number.isFinite(iconOffset) && iconOffset < 0.5,
    'Close icon is centered in Remove'
  );
  assert.ok(
    rowOffset < 0.5,
    'Remove is vertically centered in its preview row'
  );
}

await run('clipboard-paste', async ({context, page, screenshot}) => {
  await createTopic(page, 'Clipboard image check');
  const chat = page.url();
  const field = draft(page);
  const chips = page.locator('#draft-images .draft-image');
  const thumbs = chips.locator('img');
  const notice = page.locator('#notice');
  const userMessages = page.locator('#thread article[data-role=user]');
  const caption = 'Paste this caption';
  const key = 'Control+v';

  // Only the test writer uses Clipboard API permissions. Paste itself is a trusted keyboard event.
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin
  });
  const png = await page.evaluateHandle(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'royalblue';
    ctx.fillRect(0, 0, 96, 64);
    ctx.fillStyle = 'gold';
    ctx.fillRect(16, 16, 64, 32);
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  });
  await page.evaluate(text => navigator.clipboard.writeText(text), caption);
  await field.fill('Replace this');
  await field.selectText();
  await field.press(key);
  assert.equal(await field.inputValue(), caption);
  assert.equal(await chips.count(), 0);

  await page.evaluate(
    blob => navigator.clipboard.write([new ClipboardItem({'image/png': blob})]),
    png
  );
  await field.selectText();
  await field.press(key);
  await eventually(
    () =>
      thumbs.evaluateAll(
        images => images.length === 1 && images[0].naturalWidth === 96
      ),
    'Trusted browser paste should stage a decoded image preview'
  );
  assert.equal(
    await field.inputValue(),
    caption,
    'Image-only paste must not replace the selected caption'
  );
  assert.equal(await userMessages.count(), 0, 'Pasting must not send');
  assert.equal(await field.evaluate(el => el === document.activeElement), true);
  await screenshot('staged');
  const pasted = button(page, 'Remove image.png');
  const attach = button(page, 'Attach files');
  await checkRemoveAlignment(pasted);
  await attach.focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await pasted.evaluate(el => el.matches(':focus-visible')), true);
  await page.keyboard.press('Enter');
  assert.equal(await chips.count(), 0);
  assert.equal(
    await attach.evaluate(el => el === document.activeElement),
    true
  );
  await field.press(key);
  await pasted.waitFor();

  // DataTransfer fixtures exercise payloads the OS clipboard may normalize or not expose together.
  const syntheticPaste = (options = {}) =>
    field.evaluate(
      (el, {blob, count = 1, size, text}) => {
        const data = new DataTransfer();
        for (let i = 0; i < count; i++) {
          data.items.add(
            new File(
              [size === undefined ? blob : new Uint8Array(size)],
              `synthetic-${i}.png`,
              {type: 'image/png'}
            )
          );
        }
        if (text) data.setData('text/plain', text);
        return el.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData: data,
            bubbles: true,
            cancelable: true
          })
        );
      },
      {blob: png, ...options}
    );
  assert.equal(
    await syntheticPaste({text: 'mixed text'}),
    true,
    'Mixed paste must leave native text insertion enabled'
  );
  assert.equal(
    await thumbs.count(),
    2,
    'Mixed paste should also stage the actual image File'
  );
  await button(page, 'Remove synthetic-0.png').click();
  assert.equal(
    await syntheticPaste(),
    true,
    'A paste outside the focused message field must not be handled'
  );
  assert.equal(await thumbs.count(), 1);

  await field.focus();
  await syntheticPaste({count: 3});
  assert.equal(await notice.textContent(), 'Choose up to 3 attachments.');
  assert.equal(await thumbs.count(), 1);
  await syntheticPaste({size: 5 * 1024 * 1024 + 1});
  assert.match(await notice.textContent(), /up to 5 MiB per image/);
  assert.equal(await thumbs.count(), 1);

  const pickerEvent = page.waitForEvent('filechooser');
  await attach.click();
  const bytes = await png.evaluate(async blob => [
    ...new Uint8Array(await blob.arrayBuffer())
  ]);
  await (
    await pickerEvent
  ).setFiles({
    name: 'picker.png',
    mimeType: 'image/png',
    buffer: Buffer.from(bytes)
  });
  const picked = button(page, 'Remove picker.png');
  await eventually(
    () =>
      thumbs.evaluateAll(
        images => images.length === 2 && images[1].naturalWidth === 96
      ),
    'File picker should stage a decoded image preview'
  );
  await checkRemoveAlignment(picked);
  if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches))
    await picked.tap();
  else await picked.click();
  assert.equal(await picked.count(), 0);
  assert.equal(
    await pasted.evaluate(el => el === document.activeElement),
    true
  );
  assert.equal(await thumbs.count(), 1);

  await createTopic(page, 'Other clipboard topic');
  assert.equal(await chips.count(), 0);
  assert.equal(await field.inputValue(), '');
  await page.goto(chat);
  await status(page, 'Ready');
  assert.equal(await field.inputValue(), caption);
  assert.equal(await thumbs.count(), 1);

  const upload = '**/media/uploads/**';
  await page.route(upload, route => route.fulfill({status: 413}));
  await button(page, 'Send').click();
  await eventually(
    async () => (await notice.textContent()).includes('Your draft is intact'),
    'Rejected image upload should keep the draft'
  );
  assert.equal(await field.inputValue(), caption);
  assert.equal(await thumbs.count(), 1);
  assert.equal(await userMessages.count(), 0);
  const feed = page.getByRole('region', {name: 'Message history'});
  assert.equal(
    await feed.evaluate(el => el.scrollHeight - el.clientHeight),
    0,
    'A failed Send leaves no scroll room in an empty chat'
  );
  await page.unroute(upload);

  const receipt = page.waitForResponse(response =>
    /\/media\/uploads\//.test(response.url())
  );
  await button(page, 'Send').click();
  assert.equal((await receipt).ok(), true);
  await page
    .getByText('Model received image and caption.', {exact: true})
    .waitFor();
  await eventually(
    () =>
      userMessages
        .locator('img')
        .evaluateAll(
          images => images.length === 1 && images[0].naturalWidth > 0
        ),
    'The persisted user message should display its image'
  );
  assert.equal(await chips.count(), 0);
  assert.equal(await field.inputValue(), '');
  await status(page, 'Ready');
  await page.evaluate(
    blob => navigator.clipboard.write([new ClipboardItem({'image/png': blob})]),
    png
  );
  await field.press(key);
  await pasted.waitFor();
  await field.press('Enter');
  const imageOnly = userMessages.nth(1);
  await eventually(
    () => imageOnly.locator('img').evaluate(img => img.naturalWidth > 0),
    'The image-only send is decoded'
  );
  await status(page, 'Ready');
  assert.equal(
    await imageOnly.textContent(),
    '',
    'An image-only Send needs no text to anchor'
  );
  await eventually(
    () =>
      imageOnly.evaluate(
        row =>
          Math.abs(
            row.getBoundingClientRect().top -
              row.closest('#feed').getBoundingClientRect().top -
              8
          ) <= 1
      ),
    'Attachment acknowledgement and decoding must keep the sent image at the top'
  );

  const peer = await context.newPage();
  try {
    await peer.goto(chat);
    await status(peer, 'Ready');
    await draft(peer).fill('Sent from another client');
    await draft(peer).press('Enter');
    const remote = userMessages.getByText('Sent from another client', {
      exact: true
    });
    await remote.waitFor();
    await eventually(
      () =>
        feed.evaluate(el => {
          const naturalHeight = Math.max(
            el.clientHeight,
            el.querySelector('#thread').offsetHeight
          );
          return (
            Math.abs(el.scrollHeight - naturalHeight) <= 1 &&
            el.scrollHeight - el.clientHeight - el.scrollTop <= 1
          );
        }),
      'An external Send restores ordinary bottom following without inheriting the local spacer'
    );
  } finally {
    await peer.close();
  }
  return {
    clipboard: 'Trusted Chromium Ctrl+V for PNG and text',
    synthetic: 'mixed, focus and limits',
    remove:
      'Centered 44 px targets for clipboard and picker images; keyboard and pointer removal restore focus',
    send: 'Rejected upload preserved draft; explicit retry delivered an image and caption to the local model'
  };
});
