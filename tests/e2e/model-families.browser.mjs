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

await run('model-families', async ({context, page}) => {
  const requests = async () =>
    (
      await context.request.get(
        `${process.env.CHANNELS_TEST_MODEL}/model-requests`
      )
    ).json();
  const turn = async (text, path, model, key) => {
    await status(page, 'Ready');
    const before = (await requests()).length;
    const replies = await page
      .locator('#thread article[data-role=assistant]')
      .count();
    await draft(page).fill(text);
    await button(page, 'Send').click();
    const request = await eventually(
      async () => (await requests())[before],
      `Expected provider request for ${text}`
    );
    assert.equal(request.path, path);
    assert.match(request.model, model);
    if (key) assert.equal(request.authorization, `Bearer ${key}`);
    await eventually(
      async () =>
        (await page.locator('#thread article[data-role=assistant]').count()) ===
          replies + 1 &&
        (
          await page
            .locator('#thread article[data-role=assistant]')
            .last()
            .textContent()
        ).includes('Fixture reply'),
      `Expected completed reply for ${text}`
    );
  };
  const open = async scope => {
    if (scope === 'app') {
      await page.goto(`${origin}/#/topics`);
      await button(page, 'App settings').click();
    } else {
      await button(page, 'Topic actions').click();
      await button(page, 'Topic settings').click();
    }
    const field = page.locator(`#${scope}-family`);
    const trigger = page.locator(`[popovertarget="${scope}-family"]`);
    const effort = page.locator(`#${scope}-effort`);
    await page.locator(`#${scope}-family:enabled`).waitFor({state: 'attached'});
    await trigger.scrollIntoViewIfNeeded();
    const before = await effort.boundingBox();
    await trigger.press('Enter');
    await field.waitFor();
    assert.deepEqual(
      await effort.boundingBox(),
      before,
      'Opening the family list moved Thinking level'
    );
    const bounds = await field.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= viewport.height);
    assert.ok(
      await field.locator('input:checked:focus').count(),
      'The current choice should receive focus'
    );
    await page.keyboard.press('Escape');
    await field.waitFor({state: 'hidden'});
    assert.equal(
      await trigger.evaluate(node => node === document.activeElement),
      true
    );
    assert.deepEqual(
      await effort.boundingBox(),
      before,
      'Closing the family list moved Thinking level'
    );
    await trigger.click();
    await page
      .locator(`#${scope === 'app' ? 'app' : 'topic'}-settings .settings-bar`)
      .click({position: {x: 10, y: 10}});
    await field.waitFor({state: 'hidden'});
    await trigger.click();
  };
  const pick = async (scope, name, summary = name) => {
    const field = page.locator(`#${scope}-family`);
    if (scope === 'app' && name === 'Gemini Flash-Lite') {
      // Native arrow navigation selects and autosaves, without dismissing the list.
      await page.keyboard.press('ArrowDown');
      const first = field.getByRole('radio').nth(1);
      assert.ok(await first.isChecked());
      assert.equal(
        await first.evaluate(node => node === document.activeElement),
        true
      );
      await eventually(
        async () => (await field.getAttribute('aria-disabled')) === 'false',
        'Expected keyboard autosave'
      );
      assert.ok(await field.isVisible());
    }
    await page.getByRole('radio', {name, exact: true}).check();
    await field.waitFor({state: 'hidden'});
    await eventually(
      async () =>
        (await page
          .locator(`#${scope}-family`)
          .getAttribute('aria-disabled')) === 'false',
      `Expected ${name} autosave`
    );
    assert.equal(
      await page.locator(`#${scope}-family-current`).textContent(),
      summary
    );
    assert.equal(await page.locator(`#${scope}-effort`).isDisabled(), true);
    assert.equal(await page.locator(`#${scope}-effort option`).count(), 1);
    await page
      .locator(`#${scope === 'app' ? 'app' : 'topic-settings'}-back`)
      .click();
  };

  await createTopic(page, 'Model routing fixture');
  const topic = page.url();
  await open('app');
  const families = await page
    .locator('#app-family')
    .getByRole('radio')
    .evaluateAll(radios => radios.map(radio => radio.labels[0].textContent));
  assert.ok(
    families.includes('Gemini Flash-Lite') &&
      families.includes('DeepSeek Pro') &&
      families.includes('xAI Grok')
  );
  assert.ok(
    families.every(name =>
      /^(Hermes default$|Gemini |DeepSeek |xAI )/.test(name)
    ),
    families.join(', ')
  );
  await pick('app', 'Gemini Flash-Lite');
  await page.goto(topic);
  await status(page, 'Ready');
  await open('topic');
  assert.equal(
    await page.locator('#topic-family-current').textContent(),
    'Gemini Flash-Lite'
  );
  assert.ok(
    await page
      .getByRole('radio', {name: 'App default', exact: true})
      .isChecked()
  );
  await page.locator('#topic-settings-back').click();
  await turn(
    'Use inherited Gemini',
    '/gemini/v1/chat/completions',
    /^gemini-.*-flash-lite/,
    'fixture-gemini'
  );

  await open('topic');
  await pick('topic', 'DeepSeek Pro');
  await page.reload();
  await turn(
    'Use saved DeepSeek override',
    '/deepseek/v1/chat/completions',
    /^deepseek-v\d.*-pro/,
    'sk-fixture-deepseek'
  );

  await open('topic');
  await pick('topic', 'xAI Grok');
  await turn(
    'Use xAI override',
    '/xai/v1/responses',
    /^grok-\d+\.\d+/,
    'xai-fixture'
  );
  await open('topic');
  await pick('topic', 'App default', 'Gemini Flash-Lite');
  await open('app');
  await pick('app', 'Hermes default');
  await page.goto(topic);
  await turn(
    'Restore the stock default',
    '/v1/chat/completions',
    /^fixture-model$/
  );
  return {
    families,
    requests: (await requests()).map(({path, model}) => ({path, model}))
  };
});
