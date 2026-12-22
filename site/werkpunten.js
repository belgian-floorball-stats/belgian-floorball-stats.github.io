// Werkpunten (data/werkpunten.json, from GitHub Issues at build time) and versielog (versies.json).
// Only safe DOM methods: all text is set with textContent.
(() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const get = u => fetch(u).then(r => r.ok ? r.json() : Promise.reject(new Error(r.status)));
  const ORDER = ['Input nodig', 'Fout in de data', 'Fout op de site', 'Vraag', 'Privacy', 'Idee', 'Overig'];
  const dmy = s => s ? s.split('-').reverse().join('/') : '';
  const safeRepo = r => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r || '') ? r : '';

  Promise.all([get('data/werkpunten.json').catch(() => null), get('versies.json').catch(() => null), get('data/site.json').catch(() => ({}))]).then(([wp, vs, si]) => {
    const repo = safeRepo((wp && wp.repo) || si.repo);
    if (repo) {
      document.getElementById('add-link').href = `https://github.com/${repo}/issues/new?template=werkpunt.yml`;
      document.getElementById('add-gh').hidden = false; document.getElementById('add-gh-txt').hidden = false;
    }
    if (si.contact) { const c = document.getElementById('contact'); c.replaceChildren(); if (/@/.test(si.contact)) { const a = el('a', null, si.contact); a.href = 'mailto:' + si.contact; c.append(a); } else c.textContent = si.contact; }
    document.getElementById('src').textContent = !wp ? 'De lijst kon niet geladen worden.'
      : wp.bron === 'github' ? `Bron: GitHub Issues van ${repo}, bijgewerkt bij elke data-update.`
      : 'Startlijst: deze site is nog niet aan GitHub Issues gekoppeld.';

    // version that closed an issue
    const fixedIn = new Map();
    for (const v of (vs && vs.versies) || []) for (const n of v.issues || []) if (!fixedIn.has(n)) fixedIn.set(n, v.versie);

    const item = p => {
      const done = p.status !== 'open';
      const row = el('div', 'it' + (done ? ' done' : ''));
      row.append(el('span', 'ck', p.status === 'afgewerkt' ? '✓' : p.status === 'niet uitgevoerd' ? '–' : '☐'));
      const body = el('div');
      const tt = el('span', 'tt', p.titel); body.append(tt);
      if (p.nr && repo) { body.append(' '); const a = el('a', null, '#' + p.nr); a.href = `https://github.com/${repo}/issues/${p.nr}`; a.rel = 'noopener'; body.append(a); }
      const meta = el('div');
      for (const l of [p.soort].concat((p.labels || []).filter(x => !/^v\d+\.\d+(\.\d+)?$|^later$/.test(x)))) meta.append(el('span', 'tg', l));
      const info = [];
      if (p.aangemaakt) info.push('sinds ' + dmy(p.aangemaakt));
      if (p.status === 'afgewerkt') info.push('afgewerkt' + (p.gesloten ? ' op ' + dmy(p.gesloten) : '') + (fixedIn.has(p.nr) ? ' in versie ' + fixedIn.get(p.nr) : ''));
      if (p.status === 'niet uitgevoerd') info.push('niet uitgevoerd');
      if (info.length) meta.append(el('span', 'muted', info.join(' · ')));
      body.append(meta);
      if (p.toelichting) body.append(el('div', 'muted', p.toelichting));
      row.append(body); return row;
    };
    const pts = (wp && wp.punten) || [];
    const open = pts.filter(p => p.status === 'open'), done = pts.filter(p => p.status !== 'open').sort((a, b) => (b.gesloten || '').localeCompare(a.gesloten || ''));
    const O = document.getElementById('open'); O.replaceChildren();
    if (!open.length) O.append(el('p', 'muted', 'Geen open punten.'));
    // grouped by planned release (label v1.2.1, …, later) when present, otherwise by type
    const rel = p => (p.labels || []).find(l => /^v\d+\.\d+(\.\d+)?$|^later$/.test(l)) || '';
    const rels = [...new Set(open.map(rel).filter(Boolean))].sort((a, b) => a === 'later' ? 1 : b === 'later' ? -1 : a.localeCompare(b, 'en', { numeric: true }));
    const bySoort = (a, b) => (ORDER.indexOf(a.soort) + 1 || 99) - (ORDER.indexOf(b.soort) + 1 || 99);
    for (const r of rels) { const g = open.filter(p => rel(p) === r).sort(bySoort); O.append(el('h3', null, `${r === 'later' ? 'Later' : 'Release ' + r} (${g.length})`)); g.forEach(p => O.append(item(p))); }
    const rest = open.filter(p => !rel(p));
    for (const s of ORDER) { const g = rest.filter(p => (ORDER.includes(p.soort) ? p.soort : 'Overig') === s); if (!g.length) continue; O.append(el('h3', null, `${rels.length ? 'Zonder release · ' : ''}${s} (${g.length})`)); g.forEach(p => O.append(item(p))); }
    if (done.length) { const Dn = document.getElementById('done'); Dn.replaceChildren(); done.forEach(p => Dn.append(item(p))); }

    const V = document.getElementById('versions'); V.replaceChildren();
    { // version information: site version, data schema, last update and historical backfill
      const top = ((vs && vs.versies) || [])[0], A = si && si.aanvulling, fmt = d => d ? new Date(d).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels' }) : '–';
      const box = el('ul', 'muted');
      box.append(el('li', null, 'Websiteversie: ' + (top ? top.versie : '–')), el('li', null, 'Schemaversie van de data: ' + (si && si.schema != null ? si.schema : '–')),
        el('li', null, 'Laatste data-update en publicatie: ' + fmt(si && si.built)),
        el('li', null, 'Laatste historische aanvulling (scheidsrechters): ' + (A && A.datum ? `${dmy(A.datum)}, ${A.opgehaald} matchen; nog ${A.resterend} te gaan` : 'nog niet uitgevoerd of geen gegevens')));
      V.append(box);
    }
    for (const v of (vs && vs.versies) || []) {
      V.append(el('h3', null, `Versie ${v.versie}${v.datum ? ' · ' + dmy(v.datum) : ''}`));
      // "Soort – tekst": a label per kind of change (Nieuw, Bugfix, Statistische correctie, Technisch, Privacy, …)
      const ul = el('ul'); for (const w of v.wijzigingen || []) { const mt = /^([A-Z][^–]{1,30}) – (.*)$/s.exec(w); const li = el('li'); if (mt) { li.append(el('span', 'tg', mt[1]), ' ' + mt[2]); } else li.textContent = w; ul.append(li); } V.append(ul);
      if ((v.tests || []).length) { V.append(el('p', 'muted', 'Getest:')); const t = el('ul'); v.tests.forEach(x => t.append(el('li', 'muted', x))); V.append(t); }
      if ((v.beperkingen || []).length) { V.append(el('p', 'muted', 'Bekende beperkingen:')); const t = el('ul'); v.beperkingen.forEach(x => t.append(el('li', 'muted', x))); V.append(t); }
      if ((v.issues || []).length) V.append(el('p', 'muted', 'Werkpunten: ' + v.issues.map(n => '#' + n).join(', ')));
    }
  });
})();
