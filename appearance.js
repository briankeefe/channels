// Parser-blocking on purpose: apply only a recognized local palette before paint.
(() => {
  const palettes = ['electric', 'clay', 'ink', 'pine', 'mulberry', 'parchment'];
  const preference = 'channels.palette';
  let selected = palettes[0];
  try {
    const saved = localStorage.getItem(preference);
    if (palettes.includes(saved)) selected = saved;
  } catch {} // Storage is optional (for example in private browsing).
  document.documentElement.dataset.palette = selected;


  document.addEventListener('DOMContentLoaded', () => {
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
