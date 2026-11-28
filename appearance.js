// Parser-blocking on purpose: apply local appearance preferences before paint.
(() => {
  const palettes = ['electric', 'clay', 'ink', 'pine', 'mulberry', 'parchment', 'mist', 'lilac', 'citrus', 'lagoon'];
  const preference = 'channels.palette';
  const underlinePreference = 'channels.underline-message-links';
  let selected = palettes[0];
  try {
    const saved = localStorage.getItem(preference);
    if (palettes.includes(saved)) selected = saved;
    document.documentElement.toggleAttribute('data-underline-links', localStorage.getItem(underlinePreference) === 'true');
  } catch {} // Storage is optional (for example in private browsing).
  document.documentElement.dataset.palette = selected;


  document.addEventListener('DOMContentLoaded', () => {
    const underline = document.getElementById('underline-message-links');
    underline.checked = document.documentElement.hasAttribute('data-underline-links');
    underline.addEventListener('change', () => {
      document.documentElement.toggleAttribute('data-underline-links', underline.checked);
      try { localStorage.setItem(underlinePreference, String(underline.checked)); } catch {}
    });

    const cards = document.getElementById('palette-cards');
    for (const id of palettes) {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'palette';
      radio.value = id;
      radio.checked = id === selected;
      radio.addEventListener('change', () => {
        document.documentElement.dataset.palette = id;
        try { localStorage.setItem(preference, id); } catch {}
      });
      label.append(radio);
      const sample = document.createElement('span');
      sample.className = 'palette-sample'; sample.dataset.swatch = id; sample.ariaHidden = 'true';
      label.append(sample);
      label.append(id === 'electric' ? 'Electric blue' : id[0].toUpperCase() + id.slice(1));
      cards.append(label);
    }
  });
})();
