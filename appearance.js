// Parser-blocking on purpose: apply local appearance preferences before paint.
(() => {
  const palettes = ['electric', 'clay', 'ink', 'pine', 'mulberry', 'parchment'];
  const preference = 'channels.palette';
  const toggles = [
    ['underline-message-links', 'data-underline-links'],
    ['monochrome-topic-emoji', 'data-monochrome-topic-emoji'],
  ];
  let selected = palettes[0];
  try {
    const saved = localStorage.getItem(preference);
    if (palettes.includes(saved)) selected = saved;
    for (const [id, attribute] of toggles) {
      document.documentElement.toggleAttribute(attribute, localStorage.getItem(`channels.${id}`) === 'true');
    }
  } catch {} // Storage is optional (for example in private browsing).
  document.documentElement.dataset.palette = selected;


  document.addEventListener('DOMContentLoaded', () => {
    for (const [id, attribute] of toggles) {
      const checkbox = document.getElementById(id);
      checkbox.checked = document.documentElement.hasAttribute(attribute);
      checkbox.addEventListener('change', () => {
        document.documentElement.toggleAttribute(attribute, checkbox.checked);
        const status = document.getElementById(`${id}-status`);
        if (status) status.textContent = '';
        try {
          localStorage.setItem(`channels.${id}`, String(checkbox.checked));
        } catch {
          if (status) status.textContent = 'Applied for now. This browser couldn’t save the preference.';
        }
      });
    }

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
