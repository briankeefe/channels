import assert from 'node:assert/strict';
import {button, createTopic, eventually, run} from './browser.mjs';

await run('settings-toasts', async ({page}) => {
  const toast = page.locator('#settings-toast');
  const name = page.getByRole('textbox', {name: 'Topic name'});
  const back = page.locator('#topic-settings-back');
  const composer = page.getByRole('textbox', {name: 'Message'});
  const open = async () => {
    await button(page, 'Topic actions').click();
    await button(page, 'Topic settings').click();
  };
  const save = async value => {
    await name.fill(value);
    await back.click();
  };
  const motion = async (from, to) => {
    const frame = await page.waitForFunction(([from, to]) => {
      const toast = document.querySelector('#settings-toast');
      const opacity = Number(getComputedStyle(toast).opacity);
      const transform = getComputedStyle(toast).transform;
      const animation = toast.getAnimations()[0];
      const frames = animation?.effect.getKeyframes();
      return Number(frames?.[0].opacity) === from && Number(frames.at(-1).opacity) === to &&
        opacity > 0 && opacity < 1 && transform !== 'none' && {opacity, transform, text: toast.textContent};
    }, [from, to]);
    return frame.jsonValue();
  };

  await createTopic(page, 'Toast fixture');
  const composerAtRest = await composer.boundingBox();
  await open();
  await save('Toast fixture saved');
  const entry = await motion(0, 1);
  assert.equal(entry.text, 'Changes saved.');
  assert.equal(await toast.getAttribute('role'), 'status');
  assert.deepEqual(await composer.boundingBox(), composerAtRest);
  const exit = await motion(1, 0);
  assert.equal(exit.text, 'Changes saved.');
  assert.deepEqual(await composer.boundingBox(), composerAtRest);
  await toast.locator('xpath=self::*[not(text())]').waitFor({state: 'attached'});

  await open();
  await save('Toast fixture renamed');
  await eventually(async () => await toast.textContent() === 'Changes saved.', 'Expected success before reopening');
  await page.evaluate(() => {
    const open = document.querySelector('#open-topic-settings');
    open.addEventListener('click', () => {
      // Hold the real exit mid-flight so UI input can replace it deterministically.
      const [exit] = document.querySelector('#settings-toast').getAnimations();
      exit.pause();
      exit.currentTime = 75;
      window.interruptedToastExit = exit;
    }, {once: true});
  });
  await open();
  assert.equal(await page.evaluate(() => window.interruptedToastExit.playState), 'paused');
  await save('');
  const failure = 'Couldn’t save changes. Enter a topic name.';
  await eventually(async () => await toast.textContent() === failure, 'Expected replacement failure');
  assert.equal(await page.evaluate(() => window.interruptedToastExit.playState), 'idle');
  await toast.evaluate(async node => { await node.getAnimations()[0]?.finished; });
  assert.equal(await toast.textContent(), failure);
  assert.equal(await name.inputValue(), '');

  await page.emulateMedia({reducedMotion: 'reduce'});
  await save('Reduced motion fixture');
  await eventually(async () => await toast.textContent() === 'Changes saved.', 'Expected reduced-motion success');
  const reduced = await toast.evaluate(node => new Promise(resolve => {
    let animated = false;
    const sample = () => {
      animated ||= node.getAnimations().length > 0 || getComputedStyle(node).transform !== 'none';
      if (node.textContent) requestAnimationFrame(sample);
      else resolve({animated, opacity: getComputedStyle(node).opacity});
    };
    sample();
  }));
  assert.deepEqual(reduced, {animated: false, opacity: '1'});
  assert.equal(await toast.getAttribute('role'), 'status');
  return {entry, exit, replacement: failure, reduced};
});
