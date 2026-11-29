import assert from 'node:assert/strict';
import {
  button,
  createTopic,
  eventually,
  origin,
  run,
  status
} from './browser.mjs';

await run('topic-emoji', async ({context, page, screenshot}) => {
  const phone = process.argv[2] === 'phone';
  const name = 'Expedition notes';
  const rocket = '🚀',
    astronaut = '👩🏽‍🚀';
  const field = page.getByRole('textbox', {name: 'Topic emoji'});
  const topicSettings = page.getByRole('main', {name: 'Topic settings'});
  const header = page.locator(phone ? '#topic-header' : '.chat-head');
  const headerEmoji = header.locator('.topic-emoji');
  const topic = button(page, name);
  const rocketInList = topic.locator('.topic-emoji');
  const settingsBack = () =>
    topicSettings.getByRole('button', {name: 'Back'}).click();
  const openTopicSettings = async () => {
    await button(page, 'Topic actions').click();
    await button(page, 'Topic settings').click();
    await eventually(() => field.isEditable(), 'Topic emoji field is editable');
  };
  const openList = async () => {
    await page.goto(`${origin}/#/topics`);
    await topic.waitFor();
  };
  const expectGlyph = async (locator, glyph) => {
    await locator.waitFor();
    await eventually(
      async () => (await locator.textContent()) === glyph,
      `Expected rendered glyph ${glyph}`
    );
    assert.equal(
      await locator.evaluate(node => getComputedStyle(node).filter),
      'none'
    );
  };
  const assertName = async () => {
    await header.getByRole('heading', {name, exact: true}).waitFor();
  };

  await createTopic(page, name);
  const bookmark = page.url();
  await assertName();
  assert.equal(await headerEmoji.count(), 0);
  await openTopicSettings();
  assert.equal(await field.inputValue(), '');
  const {width, height} = await field.boundingBox();
  assert.ok(
    width >= 44 && width <= 56 && height >= 44,
    'Emoji field fits one glyph and remains touch-sized'
  );
  await screenshot('emoji-field-empty');
  await field.fill('🚀🚀');
  assert.equal(
    await field.inputValue(),
    '',
    'Multi-emoji insertion leaves the empty field unchanged'
  );
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.locator(':focus').getAttribute('id'), 'rename-name');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').getAttribute('id'), 'topic-emoji');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(emoji => navigator.clipboard.writeText(emoji), rocket);
  await page.keyboard.press('Control+v');
  assert.equal(
    await field.inputValue(),
    rocket,
    'Clipboard paste inserts one emoji'
  );
  await field.press('End');
  await page.keyboard.insertText('🌙');
  assert.equal(
    await field.inputValue(),
    rocket,
    'Appending a second emoji keeps the first'
  );
  await screenshot('extra-emoji-rejected');
  await page.keyboard.press('Tab');
  assert.equal(
    await page.locator(':focus').getAttribute('id'),
    'topic-instruction-text'
  );
  await eventually(() => field.isEditable(), 'Blur save finished');
  const blurCheck = await context.newPage();
  try {
    await blurCheck.goto(`${origin}/#/topics`);
    await expectGlyph(button(blurCheck, name).locator('.topic-emoji'), rocket);
  } finally {
    await blurCheck.close();
  }
  await screenshot('topic-settings');
  await settingsBack();
  await topicSettings.waitFor({state: 'hidden'});
  await page.reload();
  await status(page, 'Ready');
  await expectGlyph(headerEmoji, rocket);
  await assertName();
  await screenshot('color-chat');

  await openList();
  await expectGlyph(rocketInList, rocket);
  const plain = page
    .getByRole('button', {name: 'Fixture Matrix topic Directory name'})
    .locator('.topic-glyph');
  await expectGlyph(plain, '#');
  await screenshot('color-topics');
  await button(page, 'App settings').click();
  await page
    .getByRole('switch', {name: 'Underline message links'})
    .scrollIntoViewIfNeeded();
  await screenshot('app-settings');
  await page
    .getByRole('dialog', {name: 'App settings'})
    .getByRole('button', {name: 'Back'})
    .click();

  const appSettings = page.getByRole('dialog', {name: 'App settings'});
  const monochrome = appSettings.getByRole('switch', {
    name: 'Monochrome topic emoji'
  });
  const sample = monochrome.locator('.topic-emoji');
  const closeAppSettings = () => button(appSettings, 'Back').click();
  const expectInk = async (locator, light) => {
    await eventually(
      async () => (await locator.textContent()) === rocket,
      'Saved rocket is unchanged'
    );
    // Require both shades in the painted glyph, not just the CSS filter declaration.
    const png = await locator.screenshot();
    const inkPixels = await page.evaluate(
      async ({png, light}) => {
        const bitmap = await createImageBitmap(
          new Blob([Uint8Array.from(png)], {type: 'image/png'})
        );
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const pen = canvas.getContext('2d');
        pen.drawImage(bitmap, 0, 0);
        const {data} = pen.getImageData(0, 0, bitmap.width, bitmap.height);
        const shades = light ? [33, 108] : [137, 240];
        const counts = [0, 0];
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b] = data.subarray(i, i + 3);
          if (r !== g || g !== b) continue;
          for (const [band, shade] of shades.entries()) {
            if (Math.abs(r - shade) <= 2) counts[band]++;
          }
        }
        return counts;
      },
      {png: [...png], light}
    );
    assert.ok(
      inkPixels.every(count => count >= 5),
      `Expected both ${light ? 'light theme' : 'dark theme'} inks in ${locator}; found ${inkPixels} pixels`
    );
  };
  await button(page, 'App settings').click();
  assert.equal(await monochrome.getAttribute('aria-checked'), 'false');
  await expectGlyph(sample, rocket);
  await monochrome.click();
  await expectInk(sample, false);
  await closeAppSettings();
  await page.reload();
  await expectInk(rocketInList, false);
  await expectGlyph(plain, '#');
  await screenshot('monochrome-topics');
  await topic.click();
  await status(page, 'Ready');
  await assertName();
  await expectInk(headerEmoji, false);
  await screenshot('monochrome-chat');
  await openList();
  await button(page, 'App settings').click();
  assert.equal(await monochrome.getAttribute('aria-checked'), 'true');
  await appSettings.getByRole('radio', {name: 'Mist', exact: true}).check();
  await expectInk(sample, true);
  await closeAppSettings();
  await expectInk(rocketInList, true);
  await topic.click();
  await status(page, 'Ready');
  await expectInk(headerEmoji, true);
  await screenshot('monochrome-light-chat');
  await openList();
  await button(page, 'App settings').click();
  await monochrome.click();
  await expectGlyph(sample, rocket);
  await appSettings
    .getByRole('radio', {name: 'Electric blue', exact: true})
    .check();
  await closeAppSettings();
  await page.reload();
  await expectGlyph(rocketInList, rocket);

  await topic.click();
  await status(page, 'Ready');
  await openTopicSettings();
  assert.equal(await field.inputValue(), rocket);
  await field.selectText();
  const keyboard = await context.newCDPSession(page);
  await keyboard.send('Input.imeSetComposition', {
    text: 'astro',
    selectionStart: 5,
    selectionEnd: 5
  });
  assert.equal(
    await field.inputValue(),
    'astro',
    'Active keyboard composition is not interrupted'
  );
  await keyboard.send('Input.insertText', {text: astronaut});
  await keyboard.detach();
  assert.equal(
    await field.inputValue(),
    astronaut,
    'The composed emoji replaces the selection'
  );
  await settingsBack();
  await topicSettings.waitFor({state: 'hidden'});
  await expectGlyph(headerEmoji, astronaut);
  await screenshot('changed-chat');

  // Verify the registry metadata from an independent signed-in browser context.
  const separate = await context.browser().newContext({
    storageState: {cookies: await context.cookies(), origins: []}
  });
  try {
    const other = await separate.newPage();
    await other.goto(`${origin}/#/topics`);
    await expectGlyph(button(other, name).locator('.topic-emoji'), astronaut);
    await openTopicSettings();
    await field.fill('');
    await settingsBack();
    await topicSettings.waitFor({state: 'hidden'});
    await headerEmoji.waitFor({state: 'hidden'});
    await assertName();
    await other.reload();
    await expectGlyph(button(other, name).locator('.topic-glyph'), '#');
  } finally {
    await separate.close();
  }

  assert.equal(page.url(), bookmark);
  await openList();
  await expectGlyph(topic.locator('.topic-glyph'), '#');
  await screenshot('cleared-topics');
  return {
    bookmark: new URL(bookmark).hash,
    setChangedAndClearedAcrossBrowsers: true
  };
});
