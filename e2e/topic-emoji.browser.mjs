import assert from 'node:assert/strict';
import {button, createTopic, eventually, origin, run, status} from './browser.mjs';

await run('topic-emoji', async ({context, page, screenshot}) => {
  const phone = process.argv[2] === 'phone';
  const name = 'Expedition notes';
  const rocket = '🚀', astronaut = '👩🏽‍🚀';
  const field = page.getByRole('textbox', {name: 'Topic emoji'});
  const topicSettings = page.getByRole('main', {name: 'Topic settings'});
  const appSettings = page.getByRole('dialog', {name: 'App settings'});
  const checkbox = appSettings.getByRole('checkbox', {name: 'Show flat monochrome emoji'});
  const header = page.locator(phone ? '#switcher' : '.chat-head');
  const headerEmoji = header.locator('.topic-emoji');
  const topic = button(page, name);
  const rocketInList = topic.locator('.topic-emoji');
  const settingsBack = () => topicSettings.getByRole('button', {name: 'Back'}).click();
  const openTopicSettings = async () => {
    await button(page, 'Topic actions').click();
    await button(page, 'Topic settings').click();
    await eventually(() => field.isEditable(), 'Topic emoji field is editable');
  };
  const openList = async () => {
    await page.goto(`${origin}/#/topics`);
    await topic.waitFor();
  };
  const expectGlyph = async (locator, glyph, filter = 'none') => {
    await locator.waitFor();
    await eventually(async () => (await locator.textContent()) === glyph, `Expected rendered glyph ${glyph}`);
    assert.equal(await locator.evaluate(node => getComputedStyle(node).filter), filter);
  };
  const assertName = async () => {
    await (phone ? button(page, name).and(header) : header.getByRole('heading', {name, exact: true})).waitFor();
  };

  await createTopic(page, name);
  const bookmark = page.url();
  await assertName();
  assert.equal(await headerEmoji.count(), 0);
  await openTopicSettings();
  assert.equal(await field.inputValue(), '');
  await field.fill('🚀🚀');
  await settingsBack();
  await topicSettings.getByText('Enter one emoji, or leave the field blank.').waitFor();
  assert.equal(await field.inputValue(), '🚀🚀');
  await field.fill(rocket);
  await topicSettings.getByRole('textbox', {name: 'Topic name'}).click();
  await eventually(() => field.isEditable(), 'Blur save finished');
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
  const plain = page.getByRole('button', {name: 'Fixture Matrix topic Directory name'}).locator('.topic-glyph');
  await expectGlyph(plain, '#');
  await screenshot('color-topics');
  await button(page, 'App settings').click();
  assert.equal(await checkbox.isChecked(), false);
  await checkbox.check();
  await screenshot('app-settings');
  await appSettings.getByRole('button', {name: 'Back'}).click();
  await expectGlyph(rocketInList, rocket, 'brightness(0) invert(1)');
  await expectGlyph(plain, '#');
  await screenshot('monochrome-topics');

  await topic.click();
  await status(page, 'Ready');
  await page.reload();
  await status(page, 'Ready');
  await expectGlyph(headerEmoji, rocket, 'brightness(0) invert(1)');
  await assertName();
  await screenshot('monochrome-chat');
  await openTopicSettings();
  assert.equal(await field.inputValue(), rocket);
  await field.fill(astronaut);
  await settingsBack();
  await topicSettings.waitFor({state: 'hidden'});
  await expectGlyph(headerEmoji, astronaut, 'brightness(0) invert(1)');

  // Share only the stock sign-in, not this browser's appearance preference.
  const separate = await context.browser().newContext({storageState: {cookies: await context.cookies(), origins: []}});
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
  await button(page, 'App settings').click();
  assert.equal(await checkbox.isChecked(), true);
  await checkbox.uncheck();
  await appSettings.getByRole('button', {name: 'Back'}).click();
  await page.reload();
  await button(page, 'App settings').click();
  assert.equal(await checkbox.isChecked(), false);
  return {bookmark: new URL(bookmark).hash, setChangedAndCleared: true, preferenceBrowserLocal: true};
});
