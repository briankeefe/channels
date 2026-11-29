import assert from 'node:assert/strict';
import {button, eventually, origin, run} from './browser.mjs';

await run('appearance', async ({page, screenshot}) => {
  await page.emulateMedia({colorScheme: 'light'});
  const desktop = process.argv[2] === 'desktop';
  const releaseModels = Promise.withResolvers();
  if (desktop)
    await page.routeWebSocket('**/api/ws?*', socket => {
      const upstream = socket.connectToServer();
      let modelRequest;
      socket.onMessage(message => {
        const frame = JSON.parse(message);
        if (frame.method === 'topic.model-options') modelRequest ??= frame.id;
        upstream.send(message);
      });
      upstream.onMessage(async message => {
        const frame = JSON.parse(message);
        if (modelRequest === undefined || frame.id !== modelRequest)
          return socket.send(message);
        assert.ok(frame.result, 'The stock model options request succeeded');
        await releaseModels.promise;
        frame.result.families = [
          {id: 'sonnet', brand: 'Claude', label: 'Sonnet', levels: ['low']}
        ];
        socket.send(JSON.stringify(frame));
      });
    });
  await page.addInitScript(() => {
    if (!localStorage.getItem('channels.palette'))
      localStorage.setItem('channels.palette', 'pine');
    new PerformanceObserver(entries => {
      if (entries.getEntriesByName('first-paint').length) {
        const root = document.documentElement;
        window.firstAppearance = [
          root.dataset.palette,
          getComputedStyle(root).colorScheme
        ];
      }
    }).observe({type: 'paint', buffered: true});
  });
  const palette = (id, scheme) =>
    eventually(
      async () =>
        page.evaluate(
          ([id, scheme]) => {
            const root = document.documentElement;
            return (
              root.dataset.palette === id &&
              getComputedStyle(root).colorScheme === scheme
            );
          },
          [id, scheme]
        ),
      `Expected ${id} (${scheme})`
    );
  const firstPaint = (id, scheme) =>
    eventually(
      async () =>
        (await page.evaluate(() => window.firstAppearance))?.join('/') ===
        `${id}/${scheme}`,
      `First paint: ${id} (${scheme})`
    );
  const open = async () => {
    await page.getByText('Fixture Matrix topic', {exact: true}).waitFor();
    await button(page, 'App settings').click();
  };
  const follow = page.getByRole('switch', {name: 'Use system setting'});
  const light = page.getByRole('group', {name: 'Light theme'});
  const dark = page.getByRole('group', {name: 'Dark theme'});
  const lilac = light.getByRole('radio', {name: 'Lilac', exact: true});
  const lagoon = dark.getByRole('radio', {name: 'Lagoon', exact: true});

  await page.goto(`${origin}/#/topics`);
  await firstPaint('pine', 'dark');
  await open();
  if (desktop) {
    const modelStatus = page.locator('#app-model-status');
    const loading = modelStatus.filter({
      hasText: 'Checking signed-in providers…'
    });
    await loading.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const before = await follow.boundingBox();
    releaseModels.resolve();
    await page.waitForFunction(
      () => document.querySelector('#app-model-status').textContent === ''
    );
    assert.deepEqual(
      await follow.boundingBox(),
      before,
      'Appearance stays put when the provider check finishes'
    );
  }
  assert.equal(await follow.isChecked(), false);
  assert.equal(await light.isVisible(), false);
  await follow.focus();
  await page.keyboard.press('Space');
  await palette('mist', 'light');
  assert.equal(await follow.isChecked(), true);
  assert.deepEqual(
    await light
      .getByRole('radio')
      .evaluateAll(cards => cards.map(card => card.value)),
    ['parchment', 'mist', 'lilac', 'citrus']
  );
  assert.deepEqual(
    await dark
      .getByRole('radio')
      .evaluateAll(cards => cards.map(card => card.value)),
    ['electric', 'clay', 'ink', 'pine', 'mulberry', 'lagoon']
  );

  await lilac.focus();
  await page.keyboard.press('Space');
  await lagoon.check();
  await palette('lilac', 'light');
  await dark.scrollIntoViewIfNeeded();
  await screenshot('system-light');
  await page.emulateMedia({colorScheme: 'dark'});
  await palette('lagoon', 'dark');
  await screenshot('system-dark');
  await page.emulateMedia({colorScheme: 'light'});
  await palette('lilac', 'light');

  await page.emulateMedia({colorScheme: 'dark'});
  await page.reload();
  await firstPaint('lagoon', 'dark');
  await page.emulateMedia({colorScheme: 'light'});
  await page.reload();
  await firstPaint('lilac', 'light');
  await open();
  assert.equal(await follow.isChecked(), true);
  assert.equal(await lilac.isChecked(), true);
  assert.equal(await lagoon.isChecked(), true);
  await follow.click();
  await palette('pine', 'dark');
  const fixed = page.getByRole('group', {name: 'Fixed theme'});
  assert.equal(
    await fixed.getByRole('radio', {name: /Pine/}).isChecked(),
    true
  );
  await fixed.scrollIntoViewIfNeeded();
  await screenshot('fixed');
  await page.emulateMedia({colorScheme: 'dark'});
  await palette('pine', 'dark');
  await follow.click();
  await palette('lagoon', 'dark');
  return {firstPaint: ['pine', 'lagoon', 'lilac'], fixedThemeRestored: 'pine'};
});
