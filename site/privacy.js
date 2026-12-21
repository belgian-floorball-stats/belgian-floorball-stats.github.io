// Fills in the settings of this installation (data/site.json) using safe DOM methods only.
fetch('data/site.json').then(r => r.ok ? r.json() : {}).then(si => {
  for (const el of document.querySelectorAll('[data-f]')) {
    const v = { beheerder: si.beheerder, contact: si.contact, rechtsgrond: si.rechtsgrond, toestemming: si.toestemming_tekst,
      jeugd: si.jeugdspelers === 'volledig' ? 'Opgelet: in deze installatie worden namen van jeugdspelers volledig getoond, zoals op de federatiesite.' : null }[el.dataset.f];
    if (v) el.textContent = v;
  }
  if (si.contact && /@/.test(si.contact)) { const c = document.querySelector('[data-f=contact]'); c.replaceChildren(); const a = document.createElement('a'); a.href = 'mailto:' + si.contact; a.textContent = si.contact; c.append(a); }
  if (si.built) document.getElementById('upd').textContent = 'Laatste data-update: ' + new Date(si.built).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels' });
}).catch(() => {});
