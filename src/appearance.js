// Parser-blocking on purpose: apply local appearance preferences before paint.
(() => {
  const light = ['parchment', 'mist', 'lilac', 'citrus'];
  const dark = ['electric', 'clay', 'ink', 'pine', 'mulberry', 'lagoon'];
  const palettes = [...dark.slice(0, -1), ...light, 'lagoon'];
  const preference = 'channels.palette';
  const systemPreference = 'channels.follow-system';
  const lightPreference = 'channels.light-palette';
  const darkPreference = 'channels.dark-palette';
  const underlinePreference = 'channels.underline-message-links';
  const monochromePreference = 'channels.monochrome-topic-emoji';
  const actionsPreference = 'channels.always-show-message-actions';
  const actionsAttribute = 'data-always-show-message-actions';
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  let selected = 'electric',
    followSystem = false,
    lightPalette = 'mist',
    darkPalette = 'electric';
  try {
    const saved = localStorage.getItem(preference);
    const savedLight = localStorage.getItem(lightPreference);
    const savedDark = localStorage.getItem(darkPreference);
    if (palettes.includes(saved)) selected = saved;
    if (light.includes(savedLight)) lightPalette = savedLight;
    if (dark.includes(savedDark)) darkPalette = savedDark;
    followSystem = localStorage.getItem(systemPreference) === 'true';
    document.documentElement.toggleAttribute(
      'data-underline-links',
      localStorage.getItem(underlinePreference) === 'true'
    );
    document.documentElement.toggleAttribute(
      'data-monochrome-topic-emoji',
      localStorage.getItem(monochromePreference) === 'true'
    );
    document.documentElement.toggleAttribute(
      actionsAttribute,
      localStorage.getItem(actionsPreference) === 'true'
    );
  } catch {} // Storage is optional (for example in private browsing).
  function applyPalette() {
    document.documentElement.dataset.palette = followSystem
      ? scheme.matches
        ? darkPalette
        : lightPalette
      : selected;
  }
  applyPalette();
  scheme.addEventListener('change', () => {
    if (followSystem) applyPalette();
  });

  const labelFor = id =>
    id === 'electric' ? 'Electric blue' : id[0].toUpperCase() + id.slice(1);

  document.addEventListener('DOMContentLoaded', () => {
    const underline = document.getElementById('underline-message-links');
    underline.setAttribute(
      'aria-checked',
      String(document.documentElement.hasAttribute('data-underline-links'))
    );
    underline.addEventListener('click', () => {
      const enabled = document.documentElement.toggleAttribute(
        'data-underline-links'
      );
      underline.setAttribute('aria-checked', String(enabled));
      try {
        localStorage.setItem(underlinePreference, String(enabled));
      } catch {}
    });

    const cards = document.getElementById('palette-cards');
    const system = document.getElementById('follow-system');
    const pair = document.getElementById('system-palettes');
    const status = document.getElementById('appearance-status');
    function save(key, value) {
      applyPalette();
      try {
        localStorage.setItem(key, value);
        status.textContent = '';
      } catch {
        status.textContent = 'Could not save appearance in this browser.';
      }
    }
    const monochrome = document.getElementById('monochrome-topic-emoji');
    const monochromeAttribute = 'data-monochrome-topic-emoji';
    monochrome.setAttribute(
      'aria-checked',
      String(document.documentElement.hasAttribute(monochromeAttribute))
    );
    monochrome.addEventListener('click', () => {
      const enabled =
        document.documentElement.toggleAttribute(monochromeAttribute);
      monochrome.setAttribute('aria-checked', String(enabled));
      save(monochromePreference, String(enabled));
    });
    const actions = document.getElementById('always-show-message-actions');
    actions.setAttribute(
      'aria-checked',
      String(document.documentElement.hasAttribute(actionsAttribute))
    );
    actions.addEventListener('click', () => {
      const enabled =
        document.documentElement.toggleAttribute(actionsAttribute);
      actions.setAttribute('aria-checked', String(enabled));
      try {
        localStorage.setItem(actionsPreference, String(enabled));
        document.getElementById('message-actions-status').textContent = '';
      } catch {
        document.getElementById('message-actions-status').textContent =
          'Could not save this setting in this browser.';
      }
    });
    function showMode() {
      system.setAttribute('aria-checked', String(followSystem));
      pair.hidden = !followSystem;
      cards.hidden = followSystem;
    }
    showMode();
    system.addEventListener('click', () => {
      followSystem = !followSystem;
      showMode();
      save(systemPreference, String(followSystem));
    });
    for (const [group, key, ids, current, set] of [
      [
        cards,
        preference,
        palettes,
        selected,
        id => {
          selected = id;
        }
      ],
      [
        document.getElementById('light-palette'),
        lightPreference,
        light,
        lightPalette,
        id => {
          lightPalette = id;
        }
      ],
      [
        document.getElementById('dark-palette'),
        darkPreference,
        dark,
        darkPalette,
        id => {
          darkPalette = id;
        }
      ]
    ]) {
      for (const id of ids) {
        const label = document.createElement('label');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = key;
        radio.value = id;
        radio.checked = id === current;
        radio.addEventListener('change', () => {
          set(id);
          save(key, id);
        });
        const sample = document.createElement('span');
        sample.className = 'palette-sample';
        sample.dataset.swatch = id;
        sample.ariaHidden = 'true';
        label.append(radio, sample, labelFor(id));
        group.append(label);
      }
    }
  });
})();
