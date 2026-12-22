// Renders methodologie.json with safe DOM methods only (no innerHTML of data).
fetch('methodologie.json').then(r => r.json()).then(d => {
  const root = document.getElementById('defs'); root.replaceChildren();
  const el = (t, txt) => { const e = document.createElement(t); if (txt != null) e.textContent = txt; return e; };
  const lab = { def: 'Definitie', noemer: 'Noemer', forfait: 'Forfaits', ontbreekt: 'Niet geregistreerd' };
  for (const g of d.groepen || []) {
    root.append(el('h2', g.titel));
    for (const it of g.items || []) {
      const box = el('div'); box.className = 'def'; box.id = 'm-' + String(it.naam).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      box.append(el('h3', it.naam));
      const dl = el('dl');
      for (const k of Object.keys(lab)) if (it[k] && it[k] !== '–') { dl.append(el('dt', lab[k]), el('dd', it[k])); }
      box.append(dl); root.append(box);
    }
  }
}).catch(() => { document.getElementById('defs').textContent = 'De definities konden niet geladen worden.'; });
