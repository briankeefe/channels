import assert from 'node:assert/strict';
import {button, createTopic, draft, eventually, origin, run, status} from './browser.mjs';

await run('keyboard', async ({page}) => {
  await createTopic(page, 'Project notes');
  await createTopic(page, 'Release planning');
  await page.goto(`${origin}/#/topics`);

  const gear = button(page, 'App settings');
  const first = button(page, 'Release planning');
  const middle = button(page, 'Project notes');
  const last = page.getByRole('button', {name: /^Fixture Matrix topic\b/});
  const unread = last.getByText('1 unread', {exact: true});
  await last.waitFor();
  assert.equal(await unread.isVisible(), true);
  const press = key => page.keyboard.press(key);
  const focused = target => target.evaluate(el => document.activeElement === el);
  await gear.focus();
  for (const [key, target] of [
    ['Tab', first], ['Tab', middle], ['Shift+Tab', first], ['ArrowUp', first],
    ['ArrowDown', middle], ['ArrowUp', first], ['End', last], ['ArrowDown', last],
    ['Home', first], ['Control+End', first], ['Shift+ArrowDown', first], ['ArrowDown', middle],
  ]) {
    await press(key);
    assert.equal(await focused(target), true, `Unexpected focus after ${key}`);
    assert.equal(page.url(), `${origin}/#/topics`, `${key} opened a topic`);
    assert.equal(await unread.isVisible(), true, `${key} cleared unread state`);
  }
  assert.equal(await middle.evaluate(el => el.matches(':focus-visible')), true);

  await gear.click();
  const settings = page.getByRole('dialog', {name: 'App settings'});
  await settings.getByRole('heading', {name: 'Keyboard help'}).waitFor();
  await press('Escape');
  await press('Tab');
  await press('ArrowDown');
  await press('Enter');
  await status(page, 'Ready');
  assert.equal(await page.getByRole('heading', {name: 'Project notes', level: 1}).isVisible(), true);

  await button(page, 'Topic actions').click();
  const menuItem = button(page, 'Topic settings');
  await eventually(() => focused(menuItem), 'Topic actions focuses its first item');
  await press('ArrowDown');
  assert.equal(await focused(menuItem), true, 'Topic navigation stays out of the menu');
  await press('Escape');

  const message = draft(page);
  await message.fill('One line');
  await press('Home');
  assert.equal(await message.evaluate(el => el.selectionStart), 0);
  await press('End');
  await press('Shift+Enter');
  await page.keyboard.type('Another line');
  assert.equal(await message.inputValue(), 'One line\nAnother line');
  await press('Enter');
  await page.getByRole('article', {name: 'User', exact: true}).getByText('One line Another line').waitFor();
  await page.getByRole('article', {name: 'Assistant', exact: true}).getByText('Fixture reply').waitFor();
  return ['Tab order, focus and unread state', 'Workspace help and native topic activation', 'Menu isolation and composer keys'];
});
