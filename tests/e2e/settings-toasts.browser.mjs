import assert from 'node:assert/strict';
import {button, createTopic, eventually, origin, run} from './browser.mjs';

await run('settings-toasts', async ({context, page}) => {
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
  const chatHeader = page.locator(':is(.chat-head,#topic-header):visible');
  const gapBelow = async (toast, header) => {
    const {y, height} = await header.boundingBox();
    return (await toast.boundingBox()).y - y - height;
  };
  const motion = async (from, to) => {
    const frame = await page.waitForFunction(
      ([from, to]) => {
        const toast = document.querySelector('#settings-toast');
        const opacity = Number(getComputedStyle(toast).opacity);
        const transform = getComputedStyle(toast).transform;
        const y =
          transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
        const animation = toast.getAnimations()[0];
        const frames = animation?.effect.getKeyframes();
        return (
          Number(frames?.[0].opacity) === from &&
          Number(frames.at(-1).opacity) === to &&
          animation.currentTime >= 160 &&
          opacity > 0.2 &&
          opacity < 0.9 &&
          y < 0 && {
            opacity,
            y,
            elapsed: animation.currentTime,
            text: toast.textContent,
            movement:
              new DOMMatrixReadOnly(frames.at(-1).transform).m42 -
              new DOMMatrixReadOnly(frames[0].transform).m42
          }
        );
      },
      [from, to]
    );
    return frame.jsonValue();
  };

  await createTopic(page, 'Toast fixture');
  const composerAtRest = await composer.boundingBox();
  await open();
  await save('Toast fixture saved');
  const entry = await motion(0, 1);
  assert.equal(entry.text, 'Changes saved.');
  assert.equal(entry.movement, 8, 'Entry slides down');
  await toast.evaluate(async node => {
    await node.getAnimations()[0]?.finished;
  });
  assert.equal(await gapBelow(toast, chatHeader), 12);
  assert.equal(await toast.getAttribute('role'), 'status');
  assert.deepEqual(await composer.boundingBox(), composerAtRest);
  const exit = await motion(1, 0);
  assert.equal(exit.text, 'Changes saved.');
  assert.equal(exit.movement, -8, 'Exit slides up');
  assert.deepEqual(await composer.boundingBox(), composerAtRest);
  await toast
    .locator('xpath=self::*[not(text())]')
    .waitFor({state: 'attached'});

  await open();
  await save('Toast fixture renamed');
  await eventually(
    async () => (await toast.textContent()) === 'Changes saved.',
    'Expected success before reopening'
  );
  await page.evaluate(() => {
    const open = document.querySelector('#open-topic-settings');
    open.addEventListener(
      'click',
      () => {
        // Hold the real exit mid-flight so UI input can replace it deterministically.
        const [exit] = document
          .querySelector('#settings-toast')
          .getAnimations();
        exit.pause();
        exit.currentTime = 75;
        window.interruptedToastExit = exit;
      },
      {once: true}
    );
  });
  await open();
  assert.equal(
    await page.evaluate(() => window.interruptedToastExit.playState),
    'paused'
  );
  await save('');
  const failure = 'Couldn’t save changes. Enter a topic name.';
  await eventually(
    async () => (await toast.textContent()) === failure,
    'Expected replacement failure'
  );
  assert.equal(
    await page.evaluate(() => window.interruptedToastExit.playState),
    'idle'
  );
  await toast.evaluate(async node => {
    await node.getAnimations()[0]?.finished;
  });
  assert.equal(await toast.textContent(), failure);
  assert.equal(await name.inputValue(), '');
  assert.equal(
    await gapBelow(toast, page.locator('#topic-settings .settings-bar')),
    12
  );

  await page.emulateMedia({reducedMotion: 'reduce'});
  await save('Reduced motion fixture');
  await eventually(
    async () => (await toast.textContent()) === 'Changes saved.',
    'Expected reduced-motion success'
  );
  assert.equal(await gapBelow(toast, chatHeader), 12);
  const reduced = await toast.evaluate(
    node =>
      new Promise(resolve => {
        let animated = false;
        const sample = () => {
          animated ||=
            node.getAnimations().length > 0 ||
            getComputedStyle(node).transform !== 'none';
          if (node.textContent) requestAnimationFrame(sample);
          else resolve({animated, opacity: getComputedStyle(node).opacity});
        };
        sample();
      })
  );
  assert.deepEqual(reduced, {animated: false, opacity: '1'});
  assert.equal(await toast.getAttribute('role'), 'status');

  // Two settings views make the first view's save stale without stubbing Hermes.
  const openApp = async target => {
    await target.goto(`${origin}/#/topics`);
    await button(target, 'App settings').click();
    await target.locator('[popovertarget="app-family"]').click();
  };
  await openApp(page);
  const peer = await context.newPage();
  await openApp(peer);
  await peer
    .getByRole('radio', {name: 'Gemini Flash-Lite', exact: true})
    .check();
  await eventually(
    async () =>
      (await peer.locator('#app-family').getAttribute('aria-disabled')) ===
      'false',
    'Expected peer autosave'
  );
  await page.getByRole('radio', {name: 'DeepSeek Pro', exact: true}).check();
  const appToast = page.locator('#app-settings-toast');
  await eventually(
    async () =>
      (await appToast.textContent()).startsWith(
        'The default changed elsewhere.'
      ),
    'Expected stale app settings toast'
  );
  const appGap = await gapBelow(
    appToast,
    page.locator('#app-settings .settings-bar')
  );
  assert.equal(appGap, 12);
  return {entry, exit, replacement: failure, reduced, appGap};
});
