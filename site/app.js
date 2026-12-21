/* Belgian Floorball Stats — client-side statistics explorer (independent, unofficial).
   Data: data/meta.json, data/matches.json, data/players.json, data/s<season>.json (lazy). */
// mobile tables: copy the column header into each cell (data-l) so stacked rows stay labelled
new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}).observe(document,{childList:true,subtree:true});
{
'use strict';

// ---------- helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const nl = (x, d = 1) => (x == null || !isFinite(x)) ? '–' : x.toFixed(d).replace('.', ',');
const pct = (a, b, d = 0) => b ? nl(a / b * 100, d) + '%' : '–';
const dstr = n => { const s = String(n); return s.length === 8 ? `${s.slice(6)}/${s.slice(4, 6)}/${s.slice(0, 4)}` : ''; };
const dshort = n => { const s = String(n); return s.length === 8 ? `${s.slice(6)}/${s.slice(4, 6)}` : ''; };
const toDate = n => new Date(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100);
const toInt = iso => iso ? +iso.replace(/-/g, '') : 0;
const toIso = n => { const s = String(n); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`; };
const today = () => { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('fbstats.' + k)) ?? d; } catch { return d; } },
                set(k, v) { try { localStorage.setItem('fbstats.' + k, JSON.stringify(v)); } catch {} } };

// ---------- state
const D = { cov: new Map(), penSeason: new Set(), meta: null, matches: [], players: {}, seasonData: {}, ev: new Map(), lu: new Map(), rf: new Map(), loaded: new Set() };
const F = { seasons: new Set(), niveau: new Set(), series: new Set(), teams: new Set(), fases: new Set(), from: 0, to: 0, ffField: false, rel: false };
let refId = null;  // referee profile
// Forfaits: the federation flags them; its standings count 0-5 (or a loss for both).
// 'odd' = the recorded score is a real result (not 0-0 and not the forfeit score) - shown as 28-2 on the
// federation's match pages, so the outcome may still change. Users can choose to count those as played.
const FF_SCORE = { 1: [0, 5], 2: [5, 0], 3: [0, 0] };
function ffKind(m) {
  if (!m.ff || m.hs == null) return null;
  const [a, b] = FF_SCORE[m.ff];
  return (m.hs === a && m.as === b) || (m.hs === 0 && m.as === 0) ? 'ok' : 'odd';
}
const ffField = m => ['', 'is_forfait_home', 'is_forfait_away', 'is_forfait_both'][m.ff];
const ffWho = m => m.ff === 1 ? teamName(m.h) : m.ff === 2 ? teamName(m.a) : 'beide ploegen';
let view = 'overzicht';
let profileId = store.get('profile', null);
const sortState = {};

// ---------- loading with progress
async function getJSON(url, onBytes) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' ' + r.status);
  if (!r.body || !onBytes) return r.json();
  const rd = r.body.getReader(); const chunks = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); n += value.length; onBytes(n); }
  const all = new Uint8Array(n); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(all));
}
const msg = t => { const el = $('#loadmsg'); if (el) el.textContent = t; };

const seasonLoads = new Map();
function loadSeason(s) {
  if (!seasonLoads.has(s)) seasonLoads.set(s, (async () => {
    const data = await getJSON(`data/s${s}.json`, n => msg(`Matchdetails ${seasonName(s)} laden… ${Math.round(n / 1024)} kB`));
    for (const e of data.ev) { const k = e[0]; if (!D.ev.has(k)) D.ev.set(k, []); D.ev.get(k).push(e); }
    for (const l of data.lu) { const k = l[0]; if (!D.lu.has(k)) D.lu.set(k, []); D.lu.get(k).push(l); }
    let pen = false;
    for (const e of data.ev) { if (e[1] === 'G' || e[1] === 'O') D.cov.set(e[0], (D.cov.get(e[0]) || 0) | 1); if (e[1] === 'P') pen = true; }
    for (const l of data.lu) { D.cov.set(l[0], (D.cov.get(l[0]) || 0) | 2); if (l[6] && l[7] > 0) D.cov.set(l[0], D.cov.get(l[0]) | 4); }
    for (const x of Array.isArray(data.rf) ? data.rf : []) if (Array.isArray(x) && x.length) { D.rf.set(+x[0], x.slice(1).map(Number).filter(i => Number.isFinite(i) && i > 0)); D.cov.set(+x[0], (D.cov.get(+x[0]) || 0) | 8); }
    if (pen) D.penSeason.add(s);
    D.loaded.add(s);
  })().catch(err => { seasonLoads.delete(s); throw err; }));
  return seasonLoads.get(s);
}
// one season at a time keeps the progress message readable; each season is loaded only once
async function ensureSeasons(ids) {
  for (const s of [...ids]) if (D.meta.evseasons.includes(s)) await loadSeason(s);
}

// ---------- lookups
const seasonName = id => (D.meta.seasons.find(s => s.id === id) || {}).name || id;
const serMap = new Map(); const roundMap = new Map(); const mById = new Map();
const teamName = id => (D.meta.teams[id] || [`Ploeg ${id}`])[0];
const playerName = id => (D.players[id] || [`Speler ${id}`])[0];

function m2o(r) {  // numbers are coerced so that only numbers ever reach the page
  const n = v => (v == null ? null : (Number.isFinite(+v) ? +v : 0));
  return { id: n(r[0]), s: n(r[1]), t: n(r[2]), r: n(r[3]), d: +r[4] || 0, tm: String(r[5] || '').replace(/[^0-9:]/g, ''), h: n(r[6]), a: n(r[7]), hs: n(r[8]), as: n(r[9]),
           pl: r[10] ? 1 : 0, per: Array.isArray(r[11]) ? r[11].map(x => +x || 0) : [], ff: +r[12] || 0, day: +r[13] || 0, hall: n(r[14]), ref: typeof r[15] === 'string' ? r[15] : '', fase: 'regulier', groep: '' };
}

// ---------- filtering
function seriesOk(m) { return !F.series.size || F.series.has(serMap.get(m.t)?.norm); }
function teamOk(id) { return !F.teams.size || F.teams.has(teamName(id)); }
function matchOk(m, { team = true, season = true } = {}) {
  if (season && F.seasons.size && !F.seasons.has(m.s)) return false;
  if (F.fases.size && !F.fases.has(m.fase)) return false;
  if (F.niveau.size && !F.niveau.has(niveauOf(m.t))) return false;
  if (!seriesOk(m)) return false;
  if (season && F.from && m.d < F.from) return false;
  if (season && F.to && m.d > F.to) return false;
  if (team && F.teams.size && !teamOk(m.h) && !teamOk(m.a)) return false;
  return true;
}
const played = arr => arr.filter(m => m.pl && m.hs != null);
function filtered(opts) { return D.matches.filter(m => matchOk(m, opts)); }

// ---------- stats engines
function teamTable(ms, onlyFilteredTeams = true, only = null) {
  const T = new Map();
  const g = (id) => { const k = teamName(id); if (!T.has(k)) T.set(k, { name: k, ids: new Set(), gp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [], per: [0, 0, 0, 0], pga: [0, 0, 0, 0], seasons: new Set() }); const o = T.get(k); o.ids.add(id); return o; };
  for (const m of played(ms)) {
    // forfeits count as 0-5 (both teams 0-0 and a loss when both forfeit), like the official standings
    const useFf = m.ff && !(F.ffField && ffKind(m) === 'odd');
    const [eh, ea] = useFf ? FF_SCORE[m.ff] : [m.hs, m.as];
    for (const [me, op, f, a, side] of [[m.h, m.a, eh, ea, 0], [m.a, m.h, ea, eh, 1]]) {
      if (onlyFilteredTeams && !teamOk(me)) continue;
      if (only != null && side !== only) continue;
      const o = g(me); o.gp++; o.gf += f; o.ga += a; o.seasons.add(m.s);
      const res = (useFf && m.ff === 3) || f < a ? 'L' : f > a ? 'W' : 'D';
      if (res === 'W') { o.w++; o.pts += 2; } else if (res === 'D') { o.d++; o.pts += 1; } else o.l++;
      o.form.push({ res, m });
      const p = m.per || [];
      for (let i = 0; i < 3; i++) { o.per[i] += side ? (p[5 + i] || 0) : (p[i] || 0); o.pga[i] += side ? (p[i] || 0) : (p[5 + i] || 0); }
      o.per[3] += side ? (p[8] || 0) : (p[3] || 0); o.pga[3] += side ? (p[3] || 0) : (p[8] || 0);
    }
  }
  return [...T.values()];
}
const rankSort = (a, b) => b.pts - a.pts || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.name.localeCompare(b.name);
// Official order of one phase, as the federation ranks it (checked against its ranking_order: 179 of 185 phases;
// the rest are the interrupted 2019-20 and 2020-21 seasons and phases still being played):
// points, then wins, then the mutual results of the teams still tied (only when they all played each other
// equally often), then goal difference and goals scored.
function officialSort(rows, ms) {
  const byPts = new Map(); for (const r of rows) { const k = r.pts; if (!byPts.has(k)) byPts.set(k, []); byPts.get(k).push(r); }
  const overall = (a, b) => (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.name.localeCompare(b.name);
  const out = [];
  for (const pts of [...byPts.keys()].sort((a, b) => b - a)) {
    const byW = new Map(); for (const r of byPts.get(pts)) { if (!byW.has(r.w)) byW.set(r.w, []); byW.get(r.w).push(r); }
    for (const w of [...byW.keys()].sort((a, b) => b - a)) {
      const g = byW.get(w);
      if (g.length < 2) { out.push(...g); continue; }
      const names = new Set(g.map(r => r.name));
      const mutual = played(ms).filter(m => names.has(teamName(m.h)) && names.has(teamName(m.a)) && teamName(m.h) !== teamName(m.a));
      const pairs = new Map(); for (const m of mutual) { const k = [teamName(m.h), teamName(m.a)].sort().join('\u0001'); pairs.set(k, (pairs.get(k) || 0) + 1); }
      const complete = pairs.size === g.length * (g.length - 1) / 2 && new Set(pairs.values()).size === 1;
      const H = new Map(complete ? teamTable(mutual, false).map(r => [r.name, r]) : []);
      const h = n => H.get(n) || { pts: 0, gf: 0, ga: 0 };
      out.push(...[...g].sort((a, b) => h(b.name).pts - h(a.name).pts || (h(b.name).gf - h(b.name).ga) - (h(a.name).gf - h(a.name).ga) || h(b.name).gf - h(a.name).gf || overall(a, b)));
    }
  }
  return out;
}

// per-team event stats (penalties, PP etc.)
function teamEventStats(ms) {
  const T = new Map();
  const g = id => { const k = teamName(id); if (!T.has(k)) T.set(k, { pen: 0, pim: 0, ppg: 0, shg: 0, psg: 0, ppga: 0, drawn: 0, taken: 0, en: 0, og: 0, sa: 0, sv: 0, evm: 0, svm: 0, seas: new Set() }); return T.get(k); };
  for (const m of played(ms)) {
    const ev = D.ev.get(m.id); const lu = D.lu.get(m.id);
    if (ev && ev.length && D.penSeason.has(m.s)) { g(m.h).evm++; g(m.a).evm++; g(m.h).seas.add(m.s); g(m.a).seas.add(m.s); }  // matches with penalty registration
    for (const e of ev || []) {
      const [, k, , , team, , , , pen, code] = e; if (!team) continue;
      const opp = team === m.h ? m.a : m.h; const o = g(team);
      if (k === 'P') { o.pen++; o.pim += penMin(pen); if (pen !== 'P10' && pen !== 'MS' && pen !== 'P10_') { o.taken++; g(opp).drawn++; } }
      if (k === 'G') { if (hasCode(code, 'PP')) { o.ppg++; g(opp).ppga++; } if (hasCode(code, 'SH')) o.shg++; if (hasCode(code, 'PS')) o.psg++; if (hasCode(code, 'EN') || hasCode(code, 'WG')) o.en++; }
      if (k === 'O') o.og++;
    }
    if (hasSv(m.id)) { g(m.h).svm++; g(m.a).svm++; for (const l of lu || []) { if (l[6]) { const o = g(l[1]); o.sa += l[7] + l[8]; o.sv += l[7]; } } }
  }
  return T;
}
function penMin(p) { if (!p) return 0; if (p === 'B2') return 2; if (p === 'B2+2') return 4; if (p === 'B5') return 5; if (p.startsWith('P10')) return 10; if (p === 'MP') return 24; if (p.startsWith('MP') || p === 'M') return 25; const n = parseInt(p.replace(/\D/g, '')); return isFinite(n) ? n : 2; }
const benchMin = p => p === 'B2' ? 2 : p === 'B2+2' ? 4 : p === 'B5' ? 5 : (p || '').startsWith('MP') ? 5 : 0;

// player stats; when the match has event goals we trust events, otherwise lineup goal/assist fields
const hasCode = (c, k) => String(c || '').split('+').includes(k);
const evOrder = (a, b) => (a[2] || 9) - (b[2] || 9) || a[3] - b[3];
function playerStats(ms, { teamFilter = true, teamPred = null } = {}) {
  const P = new Map();
  const g = (pid, team) => { if (!P.has(pid)) P.set(pid, { id: pid, teams: new Set(), gp: 0, g: 0, a: 0, ppg: 0, shg: 0, psg: 0, gwg: 0, pen: 0, pim: 0, mvp: 0, gk: 0, gkAll: 0, sv: 0, ga: 0, matches: new Set(), teamIds: new Set(), seasons: new Set() }); const o = P.get(pid); if (team) { o.teams.add(teamName(team)); o.teamIds.add(team); } return o; };
  const teamGames = new Map();  // matches per team id in the selection: denominator for participation
  for (const m of played(ms)) for (const t of [m.h, m.a]) teamGames.set(t, (teamGames.get(t) || 0) + 1);
  for (const m of played(ms)) {
    const ev = D.ev.get(m.id) || []; const lu = D.lu.get(m.id) || [];
    const evGoals = ev.some(e => e[1] === 'G');
    const tOk = t => teamPred ? teamPred(t) : (!teamFilter || teamOk(t));
    const teamOf = new Map();
    for (const l of lu) {
      teamOf.set(l[2], l[1]); if (!tOk(l[1])) continue;
      const o = g(l[2], l[1]); if (!o.matches.has(m.id)) { o.matches.add(m.id); o.gp++; }
      if (!evGoals) { o.g += l[4]; o.a += l[5]; }
      if (l[9]) o.mvp++;
      if (l[6]) { o.gkAll++; if (hasSv(m.id)) { o.gk++; o.sv += l[7]; o.ga += l[8]; } }
    }
    // game-winning goal: goal that put the winner one ahead of the loser's final total
    // game-winning goal (only when goals have a time): the goal that put the winner one ahead of the loser's final total
    let gwgEv = null;
    if (evGoals && m.hs !== m.as && ev.some(e => e[1] === 'G' && e[2] >= 1)) {
      const win = m.hs > m.as ? m.h : m.a, lose = win === m.h ? m.a : m.h, loseTot = Math.min(m.hs, m.as); let c = 0;
      for (const e of [...ev].sort(evOrder)) { if ((e[1] === 'G' && e[4] === win) || (e[1] === 'O' && e[4] === lose)) { c++; if (c === loseTot + 1) { gwgEv = e; break; } } }
    }
    ev.forEach(e => {
      const [, k, , , et, p1, p2, , pen, code] = e;
      const team = et || teamOf.get(p1) || 0;
      if (!tOk(team)) return;
      if (k === 'G') {
        if (p1) { const o = g(p1, team); if (!o.matches.has(m.id)) { o.matches.add(m.id); o.gp++; } o.g++; if (hasCode(code, 'PP')) o.ppg++; if (hasCode(code, 'SH')) o.shg++; if (hasCode(code, 'PS')) o.psg++; if (e === gwgEv) o.gwg++; }
        if (p2) { const o = g(p2, team); if (!o.matches.has(m.id)) { o.matches.add(m.id); o.gp++; } o.a++; }
      } else if (k === 'A' && p1) { const o = g(p1, team); if (!o.matches.has(m.id)) { o.matches.add(m.id); o.gp++; } o.a++;
      } else if (k === 'P' && p1) { const o = g(p1, team); if (!o.matches.has(m.id)) { o.matches.add(m.id); o.gp++; } o.pen++; o.pim += penMin(pen); }
    });
  }
  for (const o of P.values()) {
    for (const mid of o.matches) { const m = mById.get(mid); if (m) o.seasons.add(m.s); }
    o.nseas = o.seasons.size;
    o.teamGames = [...o.teamIds].reduce((s, t) => s + (teamGames.get(t) || 0), 0);
    o.part = o.teamGames ? Math.min(1, o.gp / o.teamGames) : null;
  }
  for (const o of P.values()) { o.pts = o.g + o.a; o.ppm = o.gp ? o.pts / o.gp : 0; o.name = playerName(o.id); o.team = [...o.teams].join(', '); o.svp = (o.sv + o.ga) ? o.sv / (o.sv + o.ga) : null; o.sh = o.sv + o.ga; o.gaa = o.gk ? o.ga / o.gk : null; }
  return [...P.values()];
}

// ---------- data coverage (older seasons have less detail)
const hasEv = id => (D.cov.get(id) || 0) & 1;
const hasLu = id => (D.cov.get(id) || 0) & 2;
const hasSv = id => (D.cov.get(id) || 0) & 4;
const hasRf = id => ((D.cov.get(id) || 0) & 8) && (D.rf.get(id) || []).length > 0;
function coverage(ms) {
  const pm = played(ms); const c = { n: pm.length, legacy: 0, ev: 0, lu: 0, sv: 0, pen: 0, firstSv: null, firstPen: null };
  for (const m of pm) { if (hasEv(m.id) && (D.meta.seasons.find(x => x.id === m.s)?.y || 9999) < 2013) c.legacy++; if (hasEv(m.id)) c.ev++; if (hasLu(m.id)) c.lu++; if (hasSv(m.id)) c.sv++; if (D.penSeason.has(m.s)) c.pen++; }
  const ys = [...D.loaded].sort((a, b) => (D.meta.seasons.find(x => x.id === a)?.y || 0) - (D.meta.seasons.find(x => x.id === b)?.y || 0));
  c.firstPen = ys.find(s => D.penSeason.has(s));
  return c;
}
const FIRST_SV = '2020-21', FIRST_SV_FULL = '2022-23';
function covNote(ms, what) {
  const c = coverage(ms); if (!c.n) { const st = structNote(ms); return st.length ? `<details class="cov info" role="note"><summary><b>Opbouw van de competitie</b> <span class="muted">(klik)</span></summary><ul>${st.map(x => `<li>${x}</li>`).join('')}</ul></details>` : ''; }
  const p = (a) => `${a} van de ${c.n} gespeelde matchen (${pct(a, c.n)})`;
  const out = [];
  if (what.includes('sv') && c.sv < c.n) out.push(c.sv ? `Reddingen zijn maar bijgehouden in ${p(c.sv)}: pas vanaf ${FIRST_SV} en volledig vanaf ${FIRST_SV_FULL}. Keeperstatistieken (schoten, reddingen, %, tegengoals) zijn enkel over die matchen berekend.` : `In deze selectie zijn geen reddingen bijgehouden; dat gebeurt pas vanaf ${FIRST_SV} en volledig vanaf ${FIRST_SV_FULL}.`);
  if (what.includes('pen') && c.pen < c.n) out.push(c.pen ? `Straffen staan pas in de matchverslagen vanaf ${esc(seasonName(c.firstPen))}. In deze selectie geldt dat voor ${p(c.pen)}; strafcijfers en powerplay/boxplay tellen alleen die matchen.` : `Voor de gekozen seizoenen zijn geen straffen bijgehouden (dat gebeurt pas vanaf ${esc(seasonName(c.firstPen))}).`);
  if (what.includes('ev') && c.legacy) out.push(`${p(c.legacy)} komen uit seizoenen vóór 2013-14. Die oude verslagen hebben geen tijdstippen, codes (PP, SH) of keepers, en niet bij elke speler de ploeg: die is afgeleid uit de matchen die hij speelde. Een klein deel van die goals blijft zonder ploeg en telt dan niet mee bij een ploegfilter.`);
  const ffN = played(ms).filter(m => m.ff).length, ffEv = played(ms).filter(m => m.ff && hasEv(m.id)).length;
  if (what.includes('ev') && c.ev < c.n) out.push(`${c.n - c.ev} van de ${c.n} gespeelde matchen hebben geen matchverslag${ffN ? ` (waarvan ${ffN - ffEv} forfaits; ${ffN} forfaits in totaal)` : ''}. Daar komen goals en assists uit de opstelling${c.n - c.lu ? ` (${c.n - c.lu} matchen hebben ook die niet)` : ''}; tijdstippen, PPG, SHG en beslissende goals ontbreken er.`);
  const st = structNote(played(ms).length ? played(ms) : ms);
  return (out.length ? `<details class="cov" role="note"><summary><b>Let op: onvolledige data in deze selectie</b> <span class="muted">(${out.length} ${out.length === 1 ? 'opmerking' : 'opmerkingen'} – klik)</span></summary><ul>${out.map(x => `<li>${x}</li>`).join('')}</ul></details>` : '')
    + (st.length ? `<details class="cov info" role="note"><summary><b>Opbouw van de competitie</b> <span class="muted">(${st.length} ${st.length === 1 ? 'opmerking' : 'opmerkingen'} – klik)</span></summary><ul>${st.map(x => `<li>${x}</li>`).join('')}</ul></details>` : '');
}

// ---------- short explanation under each chart, and context for team rows
const cap = t => `<p class="cap">${t}</p>`;
const ctx = (gp, nseas, nsel) => `${gp} M · ${nseas}${nsel ? '/' + nsel : ''} seiz.`;
const selSeasons = (ms, penOnly) => new Set(played(ms).filter(m => !penOnly || D.penSeason.has(m.s)).map(m => m.s)).size;
const seasonYear = id => D.meta.seasons.find(x => x.id === id)?.y || 0;
const bySeason = (a, b) => seasonYear(a) - seasonYear(b);
const isYouth = t => /^U\d/.test(serMap.get(t)?.norm || '');

// ---------- competition phases (meta.rounds[].fase, set by the build) and youth categories
const FASE_FALLBACK = { regulier: 'Reguliere competitie', groep: 'Groepsfase (oost/west)', tweede: 'Tweede fase (top/bottom)', kwalificatie: 'Kwalificatie', playoffs: 'Play-offs (titel)', promdeg: 'Promotie/degradatie', beker: 'Beker' };
const NIVEAUS = ['Senioren', 'Jeugd', 'Dames', 'Beker'];
const niveauOf = t => { const n = serMap.get(t)?.norm || ''; return n === 'Cup' ? 'Beker' : n === 'Women' ? 'Dames' : /^U\d/.test(n) ? 'Jeugd' : 'Senioren'; };
const faseName = f => (D.meta.fases || FASE_FALLBACK)[f] || FASE_FALLBACK[f] || f;
const faseLabel = m => m.fase === 'regulier' ? '' : faseName(m.fase).replace(/ \(.*\)$/, '') + (m.groep ? ' ' + m.groep : '');
// youth categories were renamed in 2012-13: U12/U15/U18 became U13/U16/U19
const YOUTH_OLD = { U12: 'U13', U15: 'U16', U18: 'U19' };
function structNote(ms) {
  const out = [];
  const nv = new Set(ms.map(m => niveauOf(m.t)));
  if (nv.size > 1) out.push(`Deze selectie telt meerdere niveaus samen (${[...nv].join(', ')}): totalen en gemiddelden mengen bv. senioren- en jeugdmatchen. Kies een niveau in de filter <b>Niveau</b> om ze apart te bekijken.`);
  const fs = new Map(); for (const m of ms) fs.set(m.fase, (fs.get(m.fase) || 0) + 1);
  if (!F.fases.size && fs.size > 1) out.push(`Deze selectie bevat meerdere fases: ${[...fs].sort((a, b) => b[1] - a[1]).map(([f, n]) => `${esc(faseName(f))} (${n})`).join(', ')}. Totalen tellen alle fases samen; kies een fase in de filter <b>Fase</b> om ze apart te bekijken.${fs.has('promdeg') ? ' Promotie/degradatiematchen staan bij de hogere reeks maar bevatten ook ploegen uit de lagere reeks.' : ''}`);
  const ser = new Set(ms.map(m => serMap.get(m.t)?.norm));
  const old = Object.keys(YOUTH_OLD).filter(k => ser.has(k)), neu = Object.values(YOUTH_OLD).filter(k => ser.has(k));
  if (old.length || (neu.length && (!F.seasons.size || [...F.seasons].some(x => seasonYear(x) < 2012)))) out.push('Jeugdcategorieën: tot en met 2011-12 speelde men U12, U15 en U18; vanaf 2012-13 U13, U16 en U19. Selecteer beide (bv. U15 en U16) om een leeftijdsgroep over die grens te volgen.');
  return out;
}

// ---------- clubs (meta.team_club: team id -> club id; meta.clubs: club id -> name)
const clubFallback = new Map();  // clubs that are no longer in the federation list: most recent team name
const clubOfTeam = id => +((D.meta.team_club || {})[id] || 0);
const clubName = cid => (D.meta.clubs || {})[cid] || clubFallback.get(+cid) || `Club ${cid}`;

// ---------- effective result (forfeits as in the official standings)
function effScore(m) {
  const useFf = m.ff && !(F.ffField && ffKind(m) === 'odd');
  const [h, a] = useFf ? FF_SCORE[m.ff] : [m.hs, m.as];
  return { h, a, both: useFf && m.ff === 3 };
}
const resFor = (m, side) => { const e = effScore(m); const f = side ? e.a : e.h, g = side ? e.h : e.a; return e.both || f < g ? 'L' : f > g ? 'W' : 'D'; };

// ---------- game state: score before every event, only for matches whose timed goals add up to the score
const _tl = new Map();
function timeline(m) {
  if (_tl.has(m.id)) return _tl.get(m.id);
  const ev = (D.ev.get(m.id) || []).filter(e => e[2] >= 1 && e[2] <= 4).sort(evOrder);
  const p = m.per || [];
  const regH = p.length ? (p[0] || 0) + (p[1] || 0) + (p[2] || 0) + (p[3] || 0) : m.hs, regA = p.length ? (p[5] || 0) + (p[6] || 0) + (p[7] || 0) + (p[8] || 0) : m.as;
  let h = 0, a = 0, ok = !m.ff && ev.length > 0;
  const out = [];
  for (const e of ev) {
    out.push({ e, h, a });
    if (e[1] === 'G' || e[1] === 'O') { if (!e[4]) { ok = false; break; } const home = (e[4] === m.h) !== (e[1] === 'O'); home ? h++ : a++; }
  }
  const res = ok && h === regH && a === regA && (h + a > 0 || ev.length) ? out : null;
  if (D.loaded.has(m.s)) _tl.set(m.id, res);
  return res;
}
// period length per tournament (youth series play shorter periods): latest event time, rounded up to 5 minutes
const _plen = new Map();
function periodLen(t) {
  if (_plen.has(t)) return _plen.get(t);
  let mx = 0; for (const m of D.matches) { if (m.t !== t) continue; for (const e of D.ev.get(m.id) || []) if (e[2] >= 1 && e[2] <= 3 && e[3] > mx) mx = e[3]; }
  const v = Math.min(1200, Math.max(600, Math.ceil(mx / 300) * 300));
  _plen.set(t, v); return v;
}
const STATES = ['≥2 achter', '1 achter', 'gelijk', '1 voor', '≥2 voor'];
const stateIdx = d => d <= -2 ? 0 : d === -1 ? 1 : d === 0 ? 2 : d === 1 ? 3 : 4;
// seconds per team in each score state + penalties taken in each state (regular time only)
function stateStats(ms, teamPred) {
  const time = [0, 0, 0, 0, 0], pen = [0, 0, 0, 0, 0]; let n = 0;
  for (const m of played(ms)) {
    const tl = timeline(m); if (!tl) continue;
    const L = periodLen(m.t); n++;
    for (const side of [0, 1]) {
      const team = side ? m.a : m.h; if (teamPred && !teamPred(team)) continue;
      const sgn = side ? -1 : 1;
      let last = 0, d = 0;  // last = elapsed seconds of regular time
      for (const { e, h, a } of tl) {
        if (e[2] > 3) break;
        const at = (e[2] - 1) * L + Math.min(e[3], L);
        d = sgn * (h - a);
        if (e[1] === 'G' || e[1] === 'O') { time[stateIdx(d)] += Math.max(0, at - last); last = Math.max(last, at); }
        if (e[1] === 'P' && e[4] === team) pen[stateIdx(d)]++;
      }
      const fh = tl.filter(x => x.e[2] <= 3 && (x.e[1] === 'G' || x.e[1] === 'O'));
      const end = fh.length ? fh[fh.length - 1] : null;
      let dEnd = 0; if (end) { const home = (end.e[4] === m.h) !== (end.e[1] === 'O'); dEnd = sgn * ((end.h + (home ? 1 : 0)) - (end.a + (home ? 0 : 1))); }
      time[stateIdx(dEnd)] += Math.max(0, 3 * L - last);
    }
  }
  return { time, pen, n };
}

// ---------- totals vs per match
// Columns marked rel:'pm' are divided by the number of matches (den), rel:'pct' become a percentage of it.
function relCols(cols, den = 'gp') {
  if (!F.rel) return cols;
  return cols.map(c => {
    if (!c.rel) return c;
    const base = c.v || (r => r[c.k]);
    if (c.rel === 'pct') return { ...c, h: c.h + ' %', title: (c.title || c.h) + ' in procent van de matchen', v: r => r[den] ? base(r) / r[den] * 100 : null, f: r => r[den] ? nl(base(r) / r[den] * 100, 0) + '%' : '–' };
    return { ...c, h: c.h + '/M', title: (c.title || c.h) + ' per match', v: r => r[den] ? base(r) / r[den] : null, f: r => r[den] ? nl(base(r) / r[den], 2) : '–' };
  });
}
function relToggle() {
  return `<div class="seg" role="group" aria-label="Weergave"><button type="button" data-rel="0" aria-pressed="${!F.rel}">Totalen</button><button type="button" data-rel="1" aria-pressed="${F.rel}">Per match</button></div>`;
}
function bindRel(el) {
  $$('[data-rel]', el).forEach(b => b.onclick = () => {
    F.rel = b.dataset.rel === '1';
    if (sortState.sp) sortState.sp.min = F.rel ? Math.max(5, sortState.sp.min) : 1;  // avoid 1-match outliers in per-match rankings
    onFilter();
  });
}
const REL_NOTE = '<p class="note">Per match = totaal gedeeld door het aantal gespeelde matchen in de selectie. Deelname = matchen van de speler ÷ matchen van zijn ploeg(en) in de selectie (bv. blessures, later ingestroomd). Seiz. = aantal seizoenen in de selectie. Gebruik bij "per match" een minimum aantal matchen om uitschieters te vermijden.</p>';

// ---------- generic UI pieces
// short explanations of abbreviations, shown when hovering a column header
const GLOSS = { M: 'Gespeelde matchen', W: 'Gewonnen', V: 'Verloren', Pnt: 'Punten', 'Pnt/M': 'Punten per match', PIM: 'Strafminuten (penalty infraction minutes)', PPG: 'Goals in powerplay', SHG: 'Goals in ondertal', PSG: 'Goals uit strafslagen', GWG: 'Beslissende goals: de goal die de winnaar één goal voor zette op het eindtotaal van de verliezer', '+/-': 'Doelsaldo', 'W %': 'Winstpercentage', Seiz: 'Aantal seizoenen', 'Seiz.': 'Aantal seizoenen', 'Redd.': 'Reddingen', 'Redd. %': 'Reddingspercentage = reddingen ÷ (reddingen + tegengoals)', GAA: 'Tegengoals per match in doel', Deelname: 'Gespeelde matchen ÷ matchen van zijn ploeg(en)' };
function table(id, cols, rows, { key, dir = -1, click, limit = 100, stack = true } = {}) {
  const st = sortState[id] || (sortState[id] = { key: key || cols.find(c => c.sort)?.k, dir });
  const col = cols.find(c => c.k === st.key);
  if (col) rows = [...rows].sort((a, b) => { const va = col.v ? col.v(a) : a[col.k], vb = col.v ? col.v(b) : b[col.k]; if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1; const c = typeof va === 'string' ? va.localeCompare(vb, 'nl') : va - vb; return c * st.dir; });
  const page = st.page || 0; const tot = rows.length; const shown = rows.slice(page * limit, page * limit + limit);
  // phones (compact view): label columns, the main and the sorted column and the first 3 figures; the rest via "Alle kolommen"
  let nNum = 0; const minor = c => /^(Seiz\.?|Deelname|Partners|Reeksen)$/.test(c.h);
  const firstL = cols.findIndex(c => c.l);
  const ess = cols.map((c, i) => c.k === st.key || (c.m === false ? false : c.m || i === firstL || c.b || (!c.l && !minor(c) && nNum++ < 4)));
  const mx = i => ess[i] ? '' : ' mx';
  const head = cols.map((c, ci) => `<th class="${c.l ? 'l' : ''}${mx(ci)} ${st.key === c.k ? 'sorted' + (st.dir === 1 ? ' asc' : '') : ''}" ${c.sort !== false ? `data-k="${c.k}" tabindex="0" role="columnheader" aria-sort="${st.key === c.k ? (st.dir === 1 ? 'ascending' : 'descending') : 'none'}"` : ''} title="${esc(c.title || GLOSS[c.h] || '')}">${esc(c.h)}</th>`).join('');
  const body = shown.map((r, i) => `<tr ${click ? `class="click" tabindex="0" data-i="${page * limit + i}"` : ''}>${cols.map((c, ci) => `<td class="${c.l ? 'l' : ''}${mx(ci)} ${c.b ? 'b' : ''}">${c.f ? c.f(r, page * limit + i) : esc(r[c.k])}</td>`).join('')}</tr>`).join('');
  const pages = Math.ceil(tot / limit);
  const pager = pages > 1 ? `<div class="pager"><button class="btn" data-pg="-1" ${page ? '' : 'disabled'}>Vorige</button><span class="muted">${page * limit + 1}–${Math.min(tot, (page + 1) * limit)} van ${tot}</span><button class="btn" data-pg="1" ${page < pages - 1 ? '' : 'disabled'}>Volgende</button></div>` : '';
  const html = `<div class="scroll${shown.length > 25 ? ' tall' : ''}"><table class="${stack ? 'stack' : ''}" id="t-${id}"><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}" class="l muted">Geen gegevens voor deze selectie.</td></tr>`}</tbody></table></div>${pager}`;
  return { html, bind(root) {
    $$(`#t-${id} th[data-k]`, root).forEach(th => { const go = () => { const k = th.dataset.k; if (st.key === k) st.dir *= -1; else { st.key = k; st.dir = cols.find(c => c.k === k).asc ? 1 : -1; } st.page = 0; render(); }; th.onclick = go; th.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
    if (click) $$(`#t-${id} tr.click`, root).forEach(tr => { const go = () => click(rows[+tr.dataset.i]); tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    $$('[data-pg]', root).forEach(b => b.onclick = () => { st.page = Math.max(0, page + +b.dataset.pg); render(); });
  }, rows, cols };
}

function bars(items, { max, fmt = v => v, top = 12 } = {}) {
  // Long lists: the first `top` rows are shown, the rest behind "Toon alle", so nothing is silently left out.
  const mx = max || Math.max(1, ...items.map(i => i.v + (i.v2 || 0)));
  const row = i => `<div class="row"><span class="nm" tabindex="0" title="${esc(i.n)}${i.sub ? ' · ' + esc(i.sub) : ''}"><span class="t">${esc(i.n)}</span>${i.sub ? `<small>${esc(i.sub)}</small>` : ''}</span><span class="trk"><span class="fill" style="width:${i.v / mx * 100}%"></span>${i.v2 ? `<span class="fill b" style="width:${i.v2 / mx * 100}%"></span>` : ''}</span><span class="v">${esc(fmt(i.v, i))}</span></div>`;
  const head = items.slice(0, top).map(row).join(''), rest = items.slice(top);
  return `<div class="bars">${head}${rest.length ? `<details class="more"><summary>Toon alle ${items.length}</summary>${rest.map(row).join('')}</details>` : ''}</div>`;
}
function hist(groups) { // groups: [{label, cells:[{l,v}]}]
  const mx = Math.max(1, ...groups.flatMap(g => g.cells.map(c => c.v)));
  return `<div class="hist" role="img" aria-label="${esc(groups.map(g => g.label + ': ' + g.cells.map(c => c.l + ' ' + c.v).join(', ')).join('; '))}">${groups.map((g, gi) => (gi ? '<span class="sep"></span>' : '') + g.cells.map(c => `<div class="c"><b>${c.v || ''}</b><i style="height:${c.v / mx * 100}%"></i><span>${esc(c.l)}</span></div>`).join('')).join('')}</div>`;
}
function copyCsv(cols, rows) {
  const lines = [cols.map(c => c.h).join(';')].concat(rows.map(r => cols.map(c => { const v = c.csv ? c.csv(r) : (c.v ? c.v(r) : r[c.k]); return typeof v === 'number' ? String(v).replace('.', ',') : `"${String(v ?? '').replace(/"/g, '""')}"`; }).join(';')));
  return navigator.clipboard.writeText(lines.join('\n'));
}
const resPill = r => `<span class="pill ${r}">${r === 'W' ? 'W' : r === 'L' ? 'V' : 'G'}</span>`;

// ---------- filter widgets
function multiSelect(el, { label, options, set, allText, onChange, search = true }) {
  el.innerHTML = `<button class="ddb" type="button" aria-haspopup="true" aria-expanded="false" aria-labelledby="${label}"></button><div class="ddp" role="group">${search ? '<input type="search" placeholder="Zoeken…" aria-label="Zoeken in lijst">' : ''}<div class="acts"><button type="button" data-a="all">Alles</button><button type="button" data-a="none">Wissen</button></div><div class="opts"></div></div>`;
  const btn = $('.ddb', el), opts = $('.opts', el), q = $('input[type=search]', el);
  const summary = () => { btn.textContent = !set.size ? allText : set.size === 1 ? options().find(o => set.has(o.v))?.t ?? [...set][0] : `${set.size} geselecteerd`; btn.title = set.size ? options().filter(o => set.has(o.v)).map(o => o.t).join(', ') : allText; };
  const draw = () => {
    const term = (q?.value || '').toLowerCase(); let last = null;
    opts.innerHTML = options().filter(o => !term || o.t.toLowerCase().includes(term)).map(o => { const g = o.g && o.g !== last ? `<div class="grp">${esc(o.g)}</div>` : ''; last = o.g; return `${g}<label class="opt"><input type="checkbox" value="${esc(o.v)}" ${set.has(o.v) ? 'checked' : ''}> ${esc(o.t)}${o.n != null ? ` <span class="muted">(${o.n})</span>` : ''}</label>`; }).join('') || '<div class="muted" style="padding:8px">Niets gevonden</div>';
    $$('input[type=checkbox]', opts).forEach(cb => cb.onchange = () => { const o = options().find(x => String(x.v) === cb.value); if (cb.checked) set.add(o.v); else set.delete(o.v); summary(); onChange(); });
  };
  btn.onclick = () => { const open = !el.classList.contains('open'); $$('.dd.open').forEach(d => { d.classList.remove('open'); $('.ddb', d).setAttribute('aria-expanded', 'false'); }); if (open) { el.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); draw(); q?.focus(); } };
  if (q) q.oninput = draw;
  $('[data-a=all]', el).onclick = () => { set.clear(); options().forEach(o => { if (!(q?.value) || o.t.toLowerCase().includes(q.value.toLowerCase())) set.add(o.v); }); if (!q?.value) set.clear(); draw(); summary(); onChange(); };
  $('[data-a=none]', el).onclick = () => { set.clear(); draw(); summary(); onChange(); };
  summary();
  return { summary, draw };
}
document.addEventListener('click', e => { if (!e.target.closest('.dd')) $$('.dd.open').forEach(d => { d.classList.remove('open'); $('.ddb', d).setAttribute('aria-expanded', 'false'); }); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $$('.dd.open').forEach(d => d.classList.remove('open')); closeDlg(); } });

let W = {};
function seriesOptions() {
  const cnt = new Map();
  for (const m of D.matches) { if (F.seasons.size && !F.seasons.has(m.s)) continue; if (F.niveau.size && !F.niveau.has(niveauOf(m.t))) continue; const n = serMap.get(m.t)?.norm; if (n) cnt.set(n, (cnt.get(n) || 0) + 1); }
  const order2 = ['Adults D1', 'Adults D2', 'Adults D3', 'Adults D3 West', 'Adults D4', 'Women', 'Cup', 'U19', 'U18', 'U16', 'U15', 'U13', 'U12', 'U10'];
  return [...cnt.keys()].sort((a, b) => (order2.indexOf(a) + 1 || 99) - (order2.indexOf(b) + 1 || 99) || a.localeCompare(b)).map(n => ({ v: n, t: YOUTH_OLD[n] ? `${n} (tot 2011-12, nu ${YOUTH_OLD[n]})` : n, n: cnt.get(n) }));
}
function faseOptions() {
  const cnt = new Map();
  for (const m of D.matches) { if (F.seasons.size && !F.seasons.has(m.s)) continue; if (!seriesOk(m)) continue; cnt.set(m.fase, (cnt.get(m.fase) || 0) + 1); }
  return Object.keys(FASE_FALLBACK).filter(f => cnt.has(f)).map(f => ({ v: f, t: faseName(f), n: cnt.get(f) }));
}
function teamOptions() {
  const cnt = new Map();
  for (const m of D.matches) { if (F.seasons.size && !F.seasons.has(m.s)) continue; if (!seriesOk(m)) continue; for (const t of [m.h, m.a]) { const n = teamName(t); cnt.set(n, (cnt.get(n) || 0) + 1); } }
  return [...cnt.keys()].sort((a, b) => a.localeCompare(b)).map(n => ({ v: n, t: n, n: cnt.get(n) }));
}
function seasonRange() { // min/max date of the selected seasons
  const ds = D.matches.filter(m => !F.seasons.size || F.seasons.has(m.s)).map(m => m.d).filter(Boolean);
  return [Math.min(...ds), Math.max(...ds)];
}
function onFilter() {
  W.niveau.summary(); W.series.summary(); W.team.summary(); W.fase.summary();
  store.set('f', { seasons: [...F.seasons], niveau: [...F.niveau], series: [...F.series], teams: [...F.teams], fases: [...F.fases], from: F.from, to: F.to, ffField: F.ffField, rel: F.rel });
  chips(); render();
}
function chips() {
  const c = [];
  c.push(F.seasons.size ? [...F.seasons].map(seasonName).sort().join(', ') : 'Alle seizoenen');
  if (F.niveau.size) c.push([...F.niveau].join(', '));
  c.push(F.series.size ? [...F.series].join(', ') : 'alle reeksen');
  if (F.fases.size) c.push([...F.fases].map(faseName).join(', '));
  if (F.teams.size) c.push([...F.teams].join(', '));
  if (F.from || F.to) c.push(`${F.from ? dstr(F.from) : '…'} – ${F.to ? dstr(F.to) : '…'}`);
  $('#chips').textContent = 'Selectie: ' + c.join(' · ');
  const nAct = [F.niveau, F.series, F.teams, F.fases].filter(x => x.size).length + (F.seasons.size ? 1 : 0) + (F.from || F.to ? 1 : 0);
  const ft = $('#ftoggle'); if (ft) ft.textContent = `Filters${nAct ? ` (${nAct} actief)` : ''}`;
}

// ---------- views
// ---------- IFF rule editions: official English names of the match-record penalty codes
// (site/regels.json). A match gets the edition that was valid on its date.
let RULES = null;
function editionFor(d) {
  if (!RULES) return null;
  let ed = null;
  for (const e of RULES.edities) if (toInt(e.geldig_vanaf) <= d) ed = e;
  return ed;
}
function codeInfo(code, d) {  // -> {name, rule, ed}
  const ed = editionFor(d);
  let e = ed, seen = 0;
  while (e && !(e.codes || {})[code] && e.erft_van && seen++ < 5) e = RULES.edities.find(x => x.editie === e.erft_van);
  const c = e && e.codes && e.codes[code];
  if (c) return { name: c[0], rule: c[1], ed: ed.editie };
  if (!code || code === 'N/A') return { name: 'geen strafcode opgegeven', rule: '', ed: ed ? ed.editie : '' };
  const fed = D.meta.codes[code];
  return { name: fed || (code ? `Code ${code}` : 'Unknown'), rule: '', ed: ed ? ed.editie : '' };
}
const offence = (code, d) => { const i = codeInfo(code, d); return (code && /^\d+$/.test(code) ? code + ' ' : '') + i.name; };
function penTypeName(p, d) {
  const ed = editionFor(d);
  const t = ed && ed.straftypes && ed.straftypes[p];
  return t ? `${t} (${p})` : p;
}
const V = {};

V.overzicht = async (el) => {
  const ms = filtered(); const pm = played(ms);
  const goals = pm.reduce((s, m) => s + m.hs + m.as, 0);
  const evStats = teamEventStats(ms);
  let pen = 0, pp = 0, drawn = 0; for (const [k, o] of evStats) { if (F.teams.size && !F.teams.has(k)) continue; pen += o.pen; pp += o.ppg; drawn += o.drawn; }
  const upcoming = ms.filter(m => !m.pl && m.d >= today()).sort((a, b) => a.d - b.d || a.tm.localeCompare(b.tm)).slice(0, 8);
  const ps = F.rel ? playerStats(ms).filter(p => p.gp >= 5).sort((a, b) => b.ppm - a.ppm || b.pts - a.pts).slice(0, 10)
                   : playerStats(ms).sort((a, b) => b.pts - a.pts || b.g - a.g).slice(0, 10);
  const tt = teamTable(ms).sort(rankSort); const nSel = selSeasons(ms);
  // goals per period / 5 minutes from events
  const per = [0, 0, 0, 0]; const buck = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let evm = 0;
  for (const m of pm) { const ev = D.ev.get(m.id); if (!ev || !ev.some(e => e[1] === 'G' && e[2] >= 1)) continue; evm++; for (const e of ev) { if (e[1] !== 'G' && e[1] !== 'O') continue; if (F.teams.size && !teamOk(e[1] === 'O' ? (e[4] === m.h ? m.a : m.h) : e[4])) continue; const p = e[2]; if (p >= 1 && p <= 3) { per[p - 1]++; buck[p - 1][Math.min(3, Math.floor(e[3] / 300))]++; } else if (p === 4) per[3]++; } }
  const penm = pm.filter(m => hasEv(m.id) && D.penSeason.has(m.s)).length;
  const big = [...pm].sort((a, b) => Math.abs(b.hs - b.as) - Math.abs(a.hs - a.as) || (b.hs + b.as) - (a.hs + a.as)).slice(0, 5);
  // dashboard: the most recent matchday (matches of the last 3 days with results), teams in form, top scorers per series
  const lastD = pm.reduce((x, m) => Math.max(x, m.d), 0);
  const lastDay = pm.filter(m => lastD && (toDate(lastD) - toDate(m.d)) / 864e5 <= 2).sort((a, b) => b.d - a.d || a.tm.localeCompare(b.tm));
  // "now": teams in form and top scorers only in the most recent season of the selection (not a team's last
  // matches years ago, e.g. a club that left D1 long since)
  const nowS = pm.find(m => m.d === lastD)?.s, nowPm = pm.filter(m => m.s === nowS), nowMs = ms.filter(m => m.s === nowS);
  const formMin = Math.min(5, Math.max(1, Math.min(...[...new Set(nowPm.flatMap(m => [m.h, m.a]))].map(t => nowPm.filter(m => m.h === t || m.a === t).length))));
  const formRows = teamTable(nowMs).filter(t => t.gp >= Math.max(3, formMin)).map(t => { const f = [...t.form].sort((x, y) => x.m.d - y.m.d).slice(-5); return { t, f, p: f.reduce((a, x) => a + (x.res === 'W' ? 2 : x.res === 'D' ? 1 : 0), 0) }; }).sort((a, b) => b.p - a.p || b.t.pts / b.t.gp - a.t.pts / a.t.gp);
  const serInSel = [...new Set(nowPm.map(m => serMap.get(m.t)?.norm))].filter(Boolean);
  const perSeries = serInSel.length > 1 ? serInSel.map(sn => { const ps = playerStats(nowPm.filter(m => serMap.get(m.t)?.norm === sn)).filter(p => p.pts).sort((a, b) => b.pts - a.pts || b.g - a.g).slice(0, 3); return ps.length ? `<p style="margin:6px 0"><b>${esc(sn)}</b>: ${ps.map(p => `${esc(p.name)} (${p.g}+${p.a})`).join(', ')}</p>` : ''; }).join('') : '';
  const sTab = table('seizoenen', [
    { k: 'season', h: 'Seizoen', l: true, v: r => seasonYear(r.s) },
    { k: 'n', h: 'M' }, { k: 'nt', h: 'Ploegen' }, { k: 'np', h: 'Spelers' },
    { k: 'gpm', h: 'Goals/M', f: r => nl(r.gpm, 1) },
    { k: 'close', h: 'Nipt', v: r => r.nf ? r.close / r.nf : null, f: r => pct(r.close, r.nf) },
    { k: 'big', h: 'Ruim', v: r => r.nf ? r.big / r.nf : null, f: r => pct(r.big, r.nf) },
    { k: 'ff', h: 'Forfaits' },
    { k: 'rep', h: 'Verslag', title: 'Matchen met een matchverslag, van de gespeelde matchen zonder forfait', v: r => r.nf ? r.rep / r.nf : null, f: r => `${r.rep}/${r.nf}` },
    { k: 'ppm', h: 'Straffen/M', v: r => r.penm ? r.pen / r.penm : null, f: r => r.penm ? nl(r.pen / r.penm, 1) : '–' },
    { k: 'pp', h: 'PP-goals/straf', title: 'Powerplaygoals per 2- of 5-minutenstraf (bankstraf). Geen percentage geslaagde powerplays: de bron geeft niet aan wanneer een straf eindigt.', v: r => r.bench ? r.ppg / r.bench : null, f: r => r.bench ? nl(r.ppg / r.bench, 2) : '–' },
  ], seasonRows(filtered({ team: false })), { key: 'season', limit: 40, stack: false });
  const dTab = table('dekking', [
    { k: 'season', h: 'Seizoen', l: true, v: r => seasonYear(r.s) },
    { k: 'reg', h: 'Geregistreerd', title: 'Alle matchen op de kalender, ook afgelaste en nog te spelen' },
    { k: 'n', h: 'Gespeeld', title: 'Matchen met een uitslag (forfaits inbegrepen)' },
    { k: 'ff', h: 'Forfaits', title: 'Waarvan forfait; tussen haakjes: met een matchverslag (er werd toch gespeeld)', f: r => r.ff ? `${r.ff}${r.ffEv ? ` (${r.ffEv})` : ''}` : '0' },
    ...[['rep', 'Verslag', 'Matchverslag met goals'], ['lu', 'Opstelling', 'Opstelling met spelers'], ['tl', 'Tijden', 'Alle goals met tijdstip en ploeg (nodig voor stand, slotfase, …)'], ['sv', 'Keepers', 'Reddingen van de keepers geregistreerd'], ['rf', 'Scheidsr.', 'Scheidsrechters geregistreerd'], ['rc', 'Scheidsr.-club', 'Aangeduide scheidsrechtersclub (sinds 2022-23)']]
      .map(([k, h, t]) => ({ k, h, title: t + ', van de gespeelde matchen zonder forfait', v: r => r.nf ? r[k] / r.nf : null, f: r => `<span title="${pct(r[k], r.nf)}">${r[k]}/${r.nf}</span>` })),
  ], seasonRows(filtered({ team: false }), true), { key: 'season', limit: 40, stack: false });
  el.innerHTML = covNote(ms, ['pen', 'ev']) + `<div class="tools">${relToggle()}</div>
  <div class="kpis">
    <div class="kpi"><div class="num">${pm.length}</div><div class="l">gespeelde matchen${ms.length > pm.length ? ` · ${ms.length - pm.length} nog te spelen` : ''}</div></div>
    <div class="kpi"><div class="num">${goals}</div><div class="l">doelpunten · ${nl(pm.length ? goals / pm.length : 0)} per match</div></div>
    <div class="kpi"><div class="num">${pen}</div><div class="l">straffen · ${nl(penm ? pen / penm : 0)} per match met strafregistratie</div></div>
    <div class="kpi"><div class="num">${drawn ? nl(pp / drawn, 2) : '–'}</div><div class="l" title="Geen percentage geslaagde powerplays: de bron geeft niet aan wanneer een straf eindigt">powerplaygoals per bankstraf (${pp}/${drawn})</div></div>
    <div class="kpi"><div class="num">${tt.length}</div><div class="l">ploegen in selectie</div></div>
  </div>
  <div class="grid2">
    ${lastDay.length ? `<div class="card"><h3>Laatste speeldag <small>${dstr(lastD)}</small></h3>${cap('De meest recente uitslagen in de selectie (laatste 3 dagen met matchen).')}${lastDay.slice(0, 10).map(m => matchRow(m)).join('')}${lastDay.length > 10 ? `<p class="muted">en nog ${lastDay.length - 10} matchen (zie Matchen)</p>` : ''}</div>` : ''}
    ${formRows.length ? `<div class="card"><h3>Ploegen in vorm</h3>${cap(`Punten uit de laatste 5 matchen (max. 10) in ${esc(seasonName(nowS))}, het meest recente seizoen van de selectie; ploegen met minstens ${Math.max(3, formMin)} matchen. Rechts: oudste → recentste.`)}${bars(formRows.map(x => ({ n: x.t.name, v: x.p, x, sub: x.f.map(y => y.res === 'W' ? 'W' : y.res === 'D' ? 'G' : 'V').join(' ') })), { max: 10, fmt: v => `${v}/10`, top: 8 })}</div>` : ''}
    ${perSeries ? `<div class="card"><h3>Topschutters per reeks <small>${esc(seasonName(nowS))}</small></h3>${cap('De 3 spelers met de meeste punten in elke reeks, in het meest recente seizoen van de selectie (goals+assists).')}${perSeries}</div>` : ''}
    <div class="card"><h3>Topschutters <small>${F.rel ? 'punten per match, min. 5 matchen' : 'goals + assists'}</small></h3>${cap(F.rel ? 'De 10 spelers met de meeste punten (goal of assist) per gespeelde match.' : 'De 10 spelers met de meeste punten (goals + assists) in de selectie.')}${F.rel ? bars(ps.map(p => ({ n: `${p.name} (${p.team})`, v: p.g / p.gp, v2: p.a / p.gp, p })), { fmt: (v, i) => `${nl(i.p.ppm, 2)}/M (${i.p.pts} in ${i.p.gp})` }) : bars(ps.map(p => ({ n: `${p.name} (${p.team})`, v: p.g, v2: p.a, p })), { fmt: (v, i) => `${i.p.g}+${i.p.a}=${i.p.pts}` })}<p class="note">Donker = goals, licht = assists. Wissel tussen totalen en per match bij Spelers of Ploegen.</p></div>
    <div class="card"><h3>Ploegen <small>${F.rel ? 'punten per match' : 'punten in selectie'}</small></h3>${cap('Punten (2 per winst, 1 per gelijkspel). Onder de naam: gespeelde matchen en in hoeveel seizoenen van de selectie de ploeg meedeed.')}${F.rel ? bars([...tt].sort((x, y) => (y.pts / y.gp) - (x.pts / x.gp)).map(t => ({ n: t.name, v: t.pts / t.gp, t, sub: ctx(t.gp, t.seasons.size, nSel) })), { max: 2, fmt: v => `${nl(v, 2)}/M` }) : bars(tt.map(t => ({ n: t.name, v: t.pts, t, sub: ctx(t.gp, t.seasons.size, nSel) })), { fmt: (v, i) => `${v} pnt · ${i.t.gf}-${i.t.ga}` })}</div>
    <div class="card"><h3>Wanneer vallen de goals? <small>${evm} matchen met tijdstippen</small></h3>${cap('Aantal doelpunten per blok van 5 minuten in elke periode (bv. 2.10 = 10e tot 15e minuut van de 2e periode).')}${evm ? hist([0, 1, 2].map(p => ({ label: `${p + 1}e periode`, cells: buck[p].map((v, i) => ({ l: i < 3 ? `${p + 1}.${i * 5}` : `${p + 1}.15+`, v })) }))) + `<p class="note">Per periode van 0 tot 5, 5 tot 10, 10 tot 15 en vanaf 15 minuten. Per periode: ${per.slice(0, 3).map((v, i) => `${i + 1}e ${v}`).join(' · ')}${per[3] ? ` · verlenging ${per[3]}` : ''}.</p>` : '<p class="muted">Geen matchverslagen in deze selectie.</p>'}</div>
    <div class="card"><h3>Grootste uitslagen</h3>${cap('De matchen met het grootste doelpuntenverschil. Klik voor het verslag.')}${big.map(m => matchRow(m)).join('') || '<p class="muted">Geen matchen.</p>'}</div>
    ${upcoming.length ? `<div class="card"><h3>Volgende matchen</h3>${cap('De eerstvolgende geplande matchen in de selectie.')}${upcoming.map(m => matchRow(m)).join('')}</div>` : ''}
  </div>
  <div class="card"><h3>Competitie per seizoen</h3>${cap('Kerncijfers per seizoen voor de gekozen reeksen (de ploegfilter geldt hier niet): hoe spannend de matchen waren, hoeveel spelers meededen en hoe volledig de verslagen zijn.')}${sTab.html}<p class="note">Nipt = eindscore met hoogstens 1 goal verschil; ruim = 5 of meer. Forfaits tellen niet mee voor goals en marges. Spelers = verschillende spelers in opstellingen of verslagen. Verslag = matchen met een matchverslag, van de gespeelde matchen zonder forfait. PP-goals/straf = powerplaygoals per 2- of 5-minutenstraf.</p></div>
  <div class="card"><h3>Datadekking per seizoen</h3>${cap('Welke gegevens er per seizoen effectief zijn, als aantal van de gespeelde matchen zonder forfait. Ontbrekende gegevens tellen nergens als nul mee.')}${dTab.html}</div>`;
  sTab.bind(el); dTab.bind(el); bindMatchRows(el); bindRel(el);
};

function seasonRows(ms, cov = false) {
  const S = new Map();
  for (const m of ms) {
    if (cov) { const o0 = S.get(m.s) || (S.set(m.s, { s: m.s, season: seasonName(m.s), reg: 0, n: 0, nf: 0, ff: 0, ffEv: 0, rep: 0, lu: 0, tl: 0, sv: 0, rf: 0, rc: 0 }), S.get(m.s)); o0.reg++;
      if (!m.pl || m.hs == null) continue; o0.n++;
      if (m.ff) { o0.ff++; if (hasEv(m.id)) o0.ffEv++; continue; }
      o0.nf++; if (hasEv(m.id)) o0.rep++; if (hasLu(m.id)) o0.lu++; if (timeline(m)) o0.tl++; if (hasSv(m.id)) o0.sv++; if (hasRf(m.id)) o0.rf++; if (m.ref) o0.rc++;
      continue; }
    if (!m.pl || m.hs == null) continue;
    const o = S.get(m.s) || (S.set(m.s, { s: m.s, season: seasonName(m.s), n: 0, nf: 0, teams: new Set(), pl: new Set(), goals: 0, ff: 0, big: 0, close: 0, rep: 0, pen: 0, penm: 0, ppg: 0, bench: 0 }), S.get(m.s));
    o.n++; o.teams.add(teamName(m.h)); o.teams.add(teamName(m.a));
    if (m.ff) { o.ff++; continue; }
    o.nf++; o.goals += m.hs + m.as; const d = Math.abs(m.hs - m.as); if (d >= 5) o.big++; if (d <= 1) o.close++;
    const ev = D.ev.get(m.id) || [];
    if (hasEv(m.id)) o.rep++;
    for (const l of D.lu.get(m.id) || []) o.pl.add(l[2]);
    for (const e of ev) { if ((e[1] === 'G' || e[1] === 'A' || e[1] === 'P') && e[5]) o.pl.add(e[5]); if (e[1] === 'G' && e[6]) o.pl.add(e[6]); }
    if (D.penSeason.has(m.s) && ev.length) { o.penm++; for (const e of ev) { if (e[1] === 'P') { o.pen++; if (!String(e[8]).startsWith('P10')) o.bench++; } if (e[1] === 'G' && hasCode(e[9], 'PP')) o.ppg++; } }
  }
  if (cov) return [...S.values()];
  for (const o of S.values()) { o.nt = o.teams.size; o.np = o.pl.size; o.gpm = o.nf ? o.goals / o.nf : null; }
  return [...S.values()];
}

function refLine(m) {
  const ids = D.rf.get(m.id) || [];
  const names = ids.map(i => esc(playerName(i))).join(' en ');
  if (!names && !m.ref) return '';
  return `<p class="muted" style="margin:0 0 6px">Scheidsrechters: ${names || '<i>niet geregistreerd</i>'}${m.ref ? ` <span class="tag" title="Club die de federatie aanduidde om te fluiten">aangeduid: ${esc(m.ref)}</span>` : ''}</p>`;
}

function matchRow(m, extra = '') {
  const s = serMap.get(m.t);
  const hw = m.pl && m.hs > m.as, aw = m.pl && m.as > m.hs;
  return `<div class="mrow" tabindex="0" data-m="${m.id}"><span class="muted">${dshort(m.d)} ${esc(m.tm)}</span><span class="h ${hw ? 'w' : ''}">${esc(teamName(m.h))}</span><span class="sc">${m.pl && m.hs != null ? `${m.hs}-${m.as}` : '–'}</span><span class="${aw ? 'w' : ''}">${esc(teamName(m.a))}</span><span class="meta">${esc(s?.norm || '')} · ${esc(seasonName(m.s))}${m.day ? ` · speeldag ${m.day}` : ''}${faseLabel(m) ? ` · <span class="tag">${esc(faseLabel(m))}</span>` : ''}${ffKind(m) === 'odd' ? ` · <span class="tag warn" title="De federatie rekent deze match als forfait (${esc(ffWho(m))}), maar de site toont de gespeelde score. Mogelijk wordt dit nog aangepast.">forfait? ⚠</span>` : m.ff ? ' · forfait' : ''}${m.per && (m.per[4] || m.per[9]) ? ' · strafslagen' : m.per && (m.per[3] || m.per[8]) ? ' · verlenging' : ''}${extra ? ' · ' + extra : ''}</span></div>`;
}
function bindMatchRows(el) { $$('.mrow', el).forEach(r => { const go = () => openMatch(+r.dataset.m); r.onclick = go; r.onkeydown = e => { if (e.key === 'Enter') go(); }; }); }

// ---------- end of season: official podium (federation prize list), knock-out phases, next season's series
const PRIZE_TXT = { 1: 'Kampioen', 2: 'Tweede', 3: 'Derde', S: 'Topschutter', G: 'Beste keeper' };
let _prz = null;
function prizes(tid) {  // -> {1, 2, 3: team id, S, G: [player ids]} or null
  if (!_prz) {
    _prz = new Map();
    for (const x of Array.isArray(D.meta.prijzen) ? D.meta.prijzen : []) {
      if (!Array.isArray(x)) continue;
      const t = +x[0], c = String(x[1]), o = +x[2]; if (!Number.isFinite(t) || !Number.isFinite(o)) continue;
      if (!_prz.has(t)) _prz.set(t, { S: [], G: [] });
      const p = _prz.get(t); if (c === 'S' || c === 'G') p[c].push(o); else if (c === '1' || c === '2' || c === '3') p[c] = o;
    }
  }
  return _prz.get(tid) || null;
}
const levelOf = norm => norm === 'Adults' ? 1 : (/^Adults D(\d)/.exec(norm || '') || [])[1] | 0;
let _lvl = null;
function levels() {  // senior division of every team per season year (promotion/relegation games, cup and qualification not counted)
  if (_lvl) return _lvl;
  _lvl = { team: new Map(), years: new Map() };
  for (const m of D.matches) {
    if (m.fase === 'promdeg' || m.fase === 'beker' || m.fase === 'kwalificatie') continue;
    const k = levelOf(serMap.get(m.t)?.norm); if (!k) continue;
    const y = seasonYear(m.s);
    if (!_lvl.years.has(y)) _lvl.years.set(y, new Set()); _lvl.years.get(y).add(k);
    for (const t of [m.h, m.a]) { const n = teamName(t); if (!_lvl.team.has(n)) _lvl.team.set(n, new Map()); _lvl.team.get(n).set(y, k); }
  }
  return _lvl;
}
function nextMove(name, s) {  // the series this team plays the next season, compared with this one
  const L = levels(), y = seasonYear(s), ny = L.years.get(y + 1);
  const a = L.team.get(name)?.get(y); if (!ny || !a) return null;
  const b = L.team.get(name).get(y + 1);
  if (!b) return { k: 'stop', short: 'niet ingeschreven', t: 'Speelt het volgende seizoen niet in een seniorenreeks (gestopt, samengegaan of onder een andere naam).' };
  if (b !== a && !ny.has(a)) return { k: 're', short: `→ D${b}`, t: `Speelt het volgende seizoen in D${b}: de reeks D${a} bestaat dan niet meer (herindeling van de reeksen), dus geen sportieve promotie of degradatie.` };
  if (b < a) return { k: 'up', short: `↑ D${b}`, t: `Promoveert: speelt het volgende seizoen in D${b}.` };
  if (b > a) return { k: 'down', short: `↓ D${b}`, t: `Degradeert: speelt het volgende seizoen in D${b}.` };
  return { k: 'same', short: `= D${b}`, t: `Blijft in D${b}.` };
}
const moveTag = mv => mv ? `<span class="mv ${mv.k}" title="${esc(mv.t)}">${esc(mv.short)}</span>` : '';
// knock-out of four teams over two match days (semi-finals, then final and match for 3rd place). null when the phase has another format
function knockout(rm) {
  if (rm.length !== 4 || rm.some(m => !m.pl || m.hs == null)) return null;
  const days = [...new Set(rm.map(m => m.d))].sort((a, b) => a - b), names = new Set(rm.flatMap(m => [teamName(m.h), teamName(m.a)]));
  if (days.length !== 2 || names.size !== 4) return null;
  const win = m => {  // a draw in a knock-out game is decided by the penalty shoot-out, when the report has it
    let r = resFor(m, 0); if (r === 'D' && !m.ff && m.per && (m.per[4] || m.per[9]) && m.per[4] !== m.per[9]) r = m.per[4] > m.per[9] ? 'W' : 'L';
    return r === 'W' ? teamName(m.h) : r === 'L' ? teamName(m.a) : null; };
  const lose = m => { const w = win(m); return w == null ? null : w === teamName(m.h) ? teamName(m.a) : teamName(m.h); };
  const r1 = rm.filter(m => m.d === days[0]), r2 = rm.filter(m => m.d === days[1]);
  if (r1.length !== 2 || r1.some(m => !win(m))) return null;
  const W = new Set(r1.map(win)), same = (m, S) => S.has(teamName(m.h)) && S.has(teamName(m.a));
  const fin = r2.find(m => same(m, W)), third = r2.find(m => same(m, new Set(r1.map(lose))));
  if (!fin || !third) return null;
  return { r1, fin, third, order: [win(fin), lose(fin), win(third), lose(third)] };
}
function seasonOpen(ms) { return ms.some(m => !m.pl && !m.ff && m.d >= today()); }
// end of season of one series (tournament): podium, final ranking where it can be determined, next season's series
const _eos = new Map();
function endOfSeason(tid) { const k = tid + '|' + F.ffField; if (!_eos.has(k)) _eos.set(k, endOfSeason0(tid)); return _eos.get(k); }  // results depend on the forfeit setting
function endOfSeason0(tid) {
  const s = serMap.get(tid); if (!s || s.norm === 'Cup') return null;
  const sm = D.matches.filter(m => m.t === tid); if (!sm.length) return null;
  const P = prizes(tid), open = seasonOpen(sm);
  const byR = new Map(); for (const m of sm) { if (!byR.has(m.r)) byR.set(m.r, []); byR.get(m.r).push(m); }
  const rounds = [...byR.entries()].map(([r, rm]) => ({ r, rm, fase: rm[0].fase }));
  const regs = rounds.filter(x => x.fase === 'regulier'), po = rounds.filter(x => x.fase === 'playoffs');
  const ko = po.length === 1 ? knockout(po[0].rm) : null;
  const off = P ? [P[1], P[2], P[3]].map(t => t == null ? null : teamName(t)) : [null, null, null];
  let der = [], dsrc = '';
  if (ko && ko.order.slice(0, 3).every(Boolean)) { der = ko.order.slice(0, 3); dsrc = 'afgeleid uit de play-offs'; }
  else if (!open && regs.length === 1 && !po.length) { der = officialSort(teamTable(regs[0].rm, false), regs[0].rm).slice(0, 3).map(t => t.name); dsrc = 'afgeleid uit het klassement'; }
  // official places first; a place the prize list lacks is filled from the results when that does not contradict it
  const podium = off.map((n, i) => n || (der[i] && !off.includes(der[i]) ? der[i] : null));
  const nOff = off.filter(Boolean).length, src = nOff && nOff === podium.filter(Boolean).length ? 'officieel' : nOff ? 'deels officieel' : podium.some(Boolean) ? dsrc : '';
  const podSrc = podium.map((n, i) => !n ? '' : off[i] ? 'officieel' : 'afgeleid');
  // final ranking: title play-off places first, then the other teams in the order of the regular league
  let final = null;
  if ((levelOf(s.norm) || s.norm === 'Women') && regs.length === 1 && !rounds.some(x => x.fase === 'groep' || x.fase === 'tweede') && !open) {
    const tab = officialSort(teamTable(regs[0].rm, false), regs[0].rm), regPos = new Map(tab.map((t, i) => [t.name, i + 1]));
    const top = [];
    if (po.length) {
      const poTeams = [...new Set(po.flatMap(x => x.rm.flatMap(m => [teamName(m.h), teamName(m.a)])))];
      const ord = [];
      for (let i = 0; i < 3 && podium[i]; i++) ord.push(podium[i]);  // the podium as shown, as far as it is unbroken
      for (const n of (ko ? ko.order : [])) if (n && !ord.includes(n)) ord.push(n);
      if (ord.length >= Math.min(3, poTeams.length) && ord.every(n => poTeams.includes(n))) {
        for (const n of poTeams.filter(n => !ord.includes(n)).sort((a, b) => (regPos.get(a) || 99) - (regPos.get(b) || 99))) ord.push(n);
        ord.forEach((n, i) => top.push({ name: n, how: i < 3 && podium[i] === n ? `play-offs, ${i + 1}e (${podSrc[i]})` : 'play-offs' + (ko && ko.order[i] === n ? `, ${i + 1}e` : '') }));
      }
    }
    if (!po.length || top.length) {
      final = [...top, ...tab.filter(t => !top.some(x => x.name === t.name)).map(t => ({ name: t.name, how: po.length ? 'reguliere competitie' : '' }))]
        .map((x, i) => ({ ...x, pos: i + 1, reg: regPos.get(x.name) || null, mv: nextMove(x.name, s.season) }));
    }
  }
  const teams = [...new Set(sm.filter(m => m.fase !== 'promdeg').flatMap(m => [teamName(m.h), teamName(m.a)]))];
  const moves = teams.map(n => ({ n, mv: nextMove(n, s.season) })).filter(x => x.mv);
  if (final && !po.length && podium.some(Boolean) && final.slice(0, 3).some((x, i) => podium[i] && x.name !== podium[i])) final = null;  // the league order contradicts the official podium: show no ranking
  return { s, tid, P, podium, podSrc, src, final, moves, open, ko, season: s.season };
}
function eosCard(e) {
  const medal = ['🥇', '🥈', '🥉'];
  const pod = e.podium.some(Boolean) ? `<div class="podium">${e.podium.map((n, i) => n ? `<div><span aria-hidden="true">${medal[i]}</span> <span class="muted">${['Kampioen', 'Tweede', 'Derde'][i]}${e.src === 'deels officieel' && e.podSrc[i] === 'afgeleid' ? ' (afgeleid)' : ''}</span><b>${esc(n)}</b></div>` : '').join('')}</div>` : '';
  const aw = e.P ? ['S', 'G'].filter(k => e.P[k].length).map(k => `<span class="muted">${PRIZE_TXT[k]}:</span> ${e.P[k].map(id => `<a href="#speler" data-p="${id}">${esc(playerName(id))}</a>`).join(', ')}`).join(' · ') : '';
  const grp = k => e.moves.filter(x => x.mv.k === k).map(x => `${esc(x.n)} <span class="muted">${esc(x.mv.short.replace(/^[↑↓=→] /, ''))}</span>`).join(', ');
  const mvTxt = e.moves.length ? `<p style="margin:8px 0 0">${grp('up') ? `<span class="mv up">↑</span> Naar een hogere reeks: ${grp('up')}<br>` : ''}${grp('down') ? `<span class="mv down">↓</span> Naar een lagere reeks: ${grp('down')}<br>` : ''}${grp('re') ? `<span class="mv re">→</span> Herindeling (reeks verdwijnt): ${grp('re')}<br>` : ''}${grp('stop') ? `<span class="mv stop">×</span> Volgend seizoen niet ingeschreven: ${e.moves.filter(x => x.mv.k === 'stop').map(x => esc(x.n)).join(', ')}` : ''}</p>` : '';
  let tbl = null;
  if (e.final) tbl = table('eos' + e.tid, [
    { k: 'pos', h: '#', sort: false }, { k: 'name', h: 'Ploeg', l: true, b: true, sort: false },
    ...(e.final.some(x => x.how) ? [{ k: 'how', h: 'Plaats bepaald door', l: true, sort: false, m: false }] : []),
    { k: 'reg', h: 'Regulier', title: 'Plaats na de reguliere competitie', f: r => r.reg ? r.reg + 'e' : '–', sort: false },
    { k: 'mv', h: 'Volgend seizoen', l: true, m: true, f: r => moveTag(r.mv) || '<span class="muted">–</span>', sort: false }], e.final, { limit: 40, stack: false });
  const note = `<p class="note">${e.src === 'officieel' ? 'Podium, topschutter en beste keeper: officieel, uit de prijzenlijst van de federatie.' : e.src === 'deels officieel' ? 'Podium deels officieel (prijzenlijst van de federatie); de plaats met “afgeleid” ontbreekt in die lijst of klopt er niet en is afgeleid uit de uitslagen.' : e.src ? `Podium ${esc(e.src)}; de federatie publiceerde voor deze reeks geen podium.` : ''} ${e.final && e.final.some(x => x.how.startsWith('play-offs')) ? 'Plaatsen na het podium: play-offploegen eerst, daarna de reguliere competitie.' : ''} “Volgend seizoen” is vastgesteld uit de reeks waarin de ploeg het volgende seizoen effectief speelt: dat omvat promotie en degradatie, maar ook vrijwillige keuzes, inschrijvingen en herindelingen van de reeksen.</p>`;
  return { html: `<div class="card eos"><h3>Eindstand ${esc(e.s.norm)} · ${esc(seasonName(e.season))}${e.src === 'officieel' ? ' <span class="tag">officieel podium</span>' : e.src === 'deels officieel' ? ' <span class="tag">podium deels officieel</span>' : ''}</h3>${pod}${aw ? `<p style="margin:6px 0 0">${aw}</p>` : ''}${tbl ? tbl.html : mvTxt}${note}</div>`, bind: el => { if (tbl) tbl.bind(el); } };
}
function koCard(rm) {
  const k = knockout(rm); if (!k) return '';
  const title = rm[0].fase === 'playoffs';
  const lab = title ? ['Halve finales', 'Finale', 'Match om de 3e plaats'] : ['Eerste ronde', 'Winnaars onder elkaar', 'Verliezers onder elkaar'];
  return `<div class="ko"><h4>${lab[0]}</h4>${k.r1.map(m => matchRow(m)).join('')}<h4>${lab[1]}</h4>${matchRow(k.fin)}<h4>${lab[2]}</h4>${matchRow(k.third)}
    ${title && k.order.every(Boolean) ? `<p style="margin:8px 0 0"><span class="muted">Uitslag play-offs:</span> ${k.order.map((n, i) => `${i + 1}. ${esc(n)}`).join(' · ')}</p>` : '<p class="muted" style="margin:8px 0 0">Wie volgend seizoen in welke reeks speelt, staat bij de eindstand van de reeks.</p>'}</div>`;
}

V.klassement = async (el) => {
  const ms = filtered({ team: false });
  const byRound = new Map();
  for (const m of ms) { if (!byRound.has(m.r)) byRound.set(m.r, []); byRound.get(m.r).push(m); }
  const rounds = [...byRound.keys()].sort((a, b) => { const ra = byRound.get(a)[0], rb = byRound.get(b)[0]; return rb.s - ra.s || order(serMap.get(ra.t)?.norm) - order(serMap.get(rb.t)?.norm) || a - b; });
  function order(n) { return ['Adults D1', 'Adults D2', 'Adults D3', 'Adults D3 West', 'Adults D4', 'Women', 'Cup', 'U19', 'U18', 'U16', 'U15', 'U13', 'U12', 'U10'].indexOf(n) + 1 || 99; }
  if (!rounds.length) { el.innerHTML = '<div class="empty">Geen matchen in deze selectie.</div>'; return; }
  const parts = []; const tables = []; const seenT = new Set();
  const kst = sortState.klside || 'all', analytic = kst !== 'all' || F.from || F.to || F.ffField;
  rounds.slice(0, 40).forEach((rid, i) => {
    const rm = byRound.get(rid); const s = serMap.get(rm[0].t); const r = roundMap.get(rid);
    if (!seenT.has(rm[0].t)) {  // end of season of this series, above its phases
      seenT.add(rm[0].t);
      const e = analytic ? null : endOfSeason(rm[0].t);
      if (e && (e.P || !e.open) && (e.podium.some(Boolean) || e.final || e.moves.length)) { const c = eosCard(e); parts.push(c.html); tables.push({ bind: c.bind }); }
    }
    const ko = !analytic && (rm[0].fase === 'playoffs' || rm[0].fase === 'promdeg') ? koCard(rm) : '';
    if (ko) { parts.push(`<div class="card"><h3>${esc(s?.norm || '')} · ${esc(seasonName(rm[0].s))}${r && r.name && r.name !== s?.name ? ` <small>${esc(r.name)}</small>` : ''} <span class="tag">${esc(faseName(rm[0].fase))}</span></h3>${ko}</div>`); return; }
    const tt = kst === 'all' ? officialSort(teamTable(rm, false), rm) : teamTable(rm, false, kst === 'home' ? 0 : 1).sort(rankSort);
    tt.forEach((t, j) => t.pos = j + 1);
    const hl = n => F.teams.size && F.teams.has(n);
    const mvCol = !analytic && !seasonOpen(rm) && ['regulier', 'groep', 'tweede'].includes(rm[0].fase) && tt.map(x => (x.mv = nextMove(x.name, rm[0].s))).some(Boolean);
    const t = table('kl' + rid, [
      { k: 'pos', h: '#', sort: false },
      { k: 'name', h: 'Ploeg', l: true, f: r => `<span style="${hl(r.name) ? 'font-weight:700;color:var(--brand2)' : ''}">${esc(r.name)}</span>`, sort: false },
      { k: 'gp', h: 'M', sort: false }, { k: 'w', h: 'W', sort: false }, { k: 'd', h: 'G', sort: false }, { k: 'l', h: 'V', sort: false },
      { k: 'gf', h: 'Voor', sort: false }, { k: 'ga', h: 'Tegen', sort: false }, { k: 'gd', h: '+/-', f: r => (r.gf - r.ga > 0 ? '+' : '') + (r.gf - r.ga), sort: false },
      { k: 'pts', h: 'Pnt', b: true, sort: false },
      { k: 'ppm', h: 'Pnt/M', f: r => nl(r.gp ? r.pts / r.gp : 0, 2), sort: false }, { k: 'wp', h: 'W %', f: r => pct(r.w, r.gp), sort: false },
      { k: 'form', h: 'Vorm', title: 'Laatste 5 matchen: oudste links, meest recente rechts', f: r => [...r.form].sort((x, y) => x.m.d - y.m.d).slice(-5).map(x => resPill(x.res)).join(' '), sort: false },
      ...(mvCol ? [{ k: 'mv', h: 'Volgend seiz.', title: 'Reeks waarin de ploeg het volgende seizoen speelt', l: true, m: true, f: r => moveTag(r.mv) || '<span class="muted">–</span>', sort: false }] : []),
    ], tt, { limit: 50, stack: false });
    tables.push(t);
    const odd = rm.filter(m => ffKind(m) === 'odd');
    const oddNote = odd.length ? `<div class="ffnote">⚠ ${odd.length === 1 ? 'Deze reeks bevat een forfait' : `Deze reeks bevat ${odd.length} forfaits`} waarbij de site een gespeelde score toont. ${F.ffField ? 'Hier geteld met de <b>gespeelde score</b>.' : 'Hier geteld als <b>forfait</b>, zoals in het officiële klassement.'}<ul>${odd.map(m => `<li><a href="#klassement" data-m="${m.id}">${dstr(m.d)} ${esc(teamName(m.h))} – ${esc(teamName(m.a))}: ${m.hs}-${m.as}</a>, forfait ${esc(ffWho(m))} <span class="muted">(<code>${ffField(m)}</code>)</span></li>`).join('')}</ul></div>` : '';
    const left = rm.filter(m => !m.pl && m.d >= today()).length, nores = rm.filter(m => !m.pl && m.d < today()).length;
    parts.push(`<div class="card"><h3>${esc(s?.norm || '')} · ${esc(seasonName(rm[0].s))}${r && r.name && r.name !== s?.name ? ` <small>${esc(r.name)}</small>` : ''}${rm[0].fase !== 'regulier' ? ` <span class="tag">${esc(faseName(rm[0].fase))}</span>` : ''} <small>${played(rm).length} gespeeld${left ? `, ${left} te spelen` : ''}${nores ? `, ${nores} zonder uitslag` : ''}</small></h3>${t.html}${oddNote}</div>`);
  });
  const nOdd = ms.filter(m => ffKind(m) === 'odd').length;
  const ffTool = nOdd ? `<div class="tools"><label class="muted" for="ffmode">Forfaits met gespeelde score (${nOdd})</label><select id="ffmode"><option value="fed">tellen als forfait (zoals federatie)</option><option value="veld">tellen met gespeelde score</option></select></div>` : '';
  const sideTool = `<div class="tools"><label class="muted" for="klside">Matchen</label><select id="klside"><option value="all">alle (officieel klassement)</option><option value="home">enkel thuismatchen</option><option value="away">enkel uitmatchen</option></select><span class="muted">Vorm: laatste 5 matchen, oudste links.</span></div>`;
  const kind = analytic
    ? '<p class="cov info" role="note"><b>Analytische rangschikking</b> — berekend over de gekozen periode, enkel thuis- of uitmatchen, of met gespeelde scores bij forfaits; dit is niet het officiële klassement. Volgorde: punten, doelsaldo, goals.</p>'
    : '<p class="note" style="margin-bottom:12px">Per reeks staat bovenaan de <b>eindstand</b> (officieel podium, eindrangschikking en wie volgend seizoen in welke reeks speelt), daarna elke fase apart. Play-offs en promotie/degradatie in knock-outvorm staan als schema. Klassement per fase berekend uit de uitslagen: 2 punten voor winst, 1 voor gelijkspel, forfait = 0-5. Bij gelijke punten: meeste overwinningen, dan het onderlinge resultaat (als die ploegen even vaak tegen elkaar speelden), dan doelsaldo en gemaakte goals — zoals de federatie. Strafpunten of bonussen die de federatie apart toekent, zitten er niet in.</p>';
  el.innerHTML = sideTool + ffTool + kind + parts.join('') + (rounds.length > 40 ? `<p class="muted">Eerste 40 van ${rounds.length} klassementen getoond; verfijn met seizoen of reeks.</p>` : '');
  tables.forEach(t => t.bind(el)); bindMatchRows(el);
  $$('a[data-p]', el).forEach(a => a.onclick = e => { e.preventDefault(); openProfile(+a.dataset.p); });
  $('#klside').value = sortState.klside || 'all'; $('#klside').onchange = e => { sortState.klside = e.target.value; render(); };
  if ($('#ffmode')) { $('#ffmode').value = F.ffField ? 'veld' : 'fed'; $('#ffmode').onchange = e => { F.ffField = e.target.value === 'veld'; onFilter(); }; }
  $$('.ffnote a[data-m]', el).forEach(a => a.onclick = e => { e.preventDefault(); openMatch(+a.dataset.m); });
};

V.matchen = async (el) => {
  // upcoming matches: the next one first; played matches: the most recent first
  const t0 = today(), next = m => !m.pl && m.d >= t0;
  const ms = filtered();
  const up = ms.filter(next).sort((a, b) => a.d - b.d || a.tm.localeCompare(b.tm));
  const past = ms.filter(m => !next(m)).sort((a, b) => b.d - a.d || b.tm.localeCompare(a.tm));
  const st = sortState.matchen || (sortState.matchen = { page: 0, q: '', only: 'all' });
  const q = st.q.toLowerCase();
  const qOk = m => !q || teamName(m.h).toLowerCase().includes(q) || teamName(m.a).toLowerCase().includes(q);
  const upQ = up.filter(qOk);
  // "all": the next 10 matches on top, then the results; the full calendar is under "Nog te spelen"
  const list = st.only === 'next' ? upQ : st.only === 'played' ? past.filter(m => m.pl && qOk(m)) : [...upQ.slice(0, 10), ...past.filter(qOk)];
  const per = 60, pages = Math.ceil(list.length / per); st.page = Math.min(st.page, Math.max(0, pages - 1));
  const shown = list.slice(st.page * per, st.page * per + per);
  el.innerHTML = `<div class="tools"><input type="search" id="mq" placeholder="Zoek ploeg…" value="${esc(st.q)}" aria-label="Zoek ploeg"><select id="monly" aria-label="Status"><option value="all">Alle matchen</option><option value="played">Gespeeld</option><option value="next">Nog te spelen</option></select>${up.length ? '<button class="btn" id="mics" title="Download de nog te spelen matchen van deze selectie als agenda-bestand (Apple, Google, Outlook)">Kalender (.ics)</button>' : ''}<span class="muted">${list.length} matchen${st.only === 'all' && upQ.length > 10 ? ` · de eerstvolgende 10 van ${upQ.length} nog te spelen matchen staan bovenaan; kies "Nog te spelen" voor de hele kalender` : ''}</span></div>
  <div class="card" style="padding:4px 8px">${shown.map((m, i) => { const lab = x => next(x) ? 'Nog te spelen · eerstvolgende eerst' : 'Gespeeld · meest recente eerst'; const g = lab(m); const pg = i ? lab(shown[i - 1]) : ''; return (g !== pg && st.only === 'all' ? `<h3 style="margin:10px 4px 4px;font-size:14px">${g}</h3>` : '') + matchRow(m); }).join('') || '<div class="empty">Geen matchen.</div>'}</div>
  ${pages > 1 ? `<div class="pager"><button class="btn" id="mp" ${st.page ? '' : 'disabled'}>Vorige</button><span class="muted">pagina ${st.page + 1} van ${pages}</span><button class="btn" id="mn" ${st.page < pages - 1 ? '' : 'disabled'}>Volgende</button></div>` : ''}`;
  $('#monly').value = st.only;
  if ($('#mics')) $('#mics').onclick = () => downloadIcs(upQ);
  $('#mq').oninput = e => { st.q = e.target.value; st.page = 0; clearTimeout(st.t); st.t = setTimeout(() => { render(); requestAnimationFrame(() => { const i = $('#mq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 250); };
  $('#monly').onchange = e => { st.only = e.target.value; st.page = 0; render(); };
  if ($('#mp')) { $('#mp').onclick = () => { st.page--; render(); }; $('#mn').onclick = () => { st.page++; render(); }; }
  bindMatchRows(el);
};

V.ploegen = async (el) => {
  const ms = filtered();
  const tt = teamTable(ms); const ev = teamEventStats(ms);
  for (const t of tt) { const e = ev.get(t.name) || {}; Object.assign(t, { pen: e.pen || 0, pim: e.pim || 0, ppg: e.ppg || 0, drawn: e.drawn || 0, taken: e.taken || 0, ppga: e.ppga || 0, shg: e.shg || 0, sa: e.sa || 0, sv: e.sv || 0, evm: e.evm || 0, pseas: e.seas ? e.seas.size : 0 }); t.gd = t.gf - t.ga; t.ppp = t.drawn ? t.ppg / t.drawn : null; t.pkp = t.taken ? 1 - t.ppga / t.taken : null; t.ppm = t.gp ? t.pts / t.gp : 0; t.svp = t.sa ? t.sv / t.sa : null; t.sapm = e.svm ? t.sa / e.svm : null; t.nseas = t.seasons.size; t.ppct = t.gp ? t.pts / (2 * t.gp) : null; }
  const cols = relCols([
    { k: 'name', h: 'Ploeg', l: true, asc: true },
    { k: 'nseas', h: 'Seiz.', title: 'Aantal seizoenen in de selectie' },
    { k: 'gp', h: 'M' }, { k: 'w', h: 'W', rel: 'pct' }, { k: 'd', h: 'G', rel: 'pct' }, { k: 'l', h: 'V', rel: 'pct', asc: true },
    { k: 'gf', h: 'Voor', rel: 'pm' }, { k: 'ga', h: 'Tegen', asc: true, rel: 'pm' }, { k: 'gd', h: '+/-', rel: 'pm', f: r => (r.gd > 0 ? '+' : '') + r.gd },
    { k: 'pts', h: 'Pnt', b: true }, { k: 'ppm', h: 'Pnt/M', b: F.rel, f: r => nl(r.ppm, 2) },
    { k: 'ppct', h: 'Pnt %', title: 'Behaalde punten in procent van het maximum (2 per match)', f: r => r.ppct == null ? '–' : nl(r.ppct * 100, 0) + '%' },
    { k: 'ppp', h: 'PP-goals/straf', title: 'Powerplaygoals per 2- of 5-minutenstraf van de tegenstander (geen percentage geslaagde powerplays: de bron geeft niet aan wanneer een straf eindigt)', f: r => r.ppp == null ? '–' : nl(r.ppp * 100, 0) + '%' },
    { k: 'pkp', h: 'BP %', title: 'Boxplay: eigen straffen zonder tegengoal', f: r => r.pkp == null ? '–' : nl(r.pkp * 100, 0) + '%' },
    { k: 'shg', h: 'SHG', title: 'Goals in ondertal', rel: 'pm' },
    { k: 'pim', h: 'Strafmin.', asc: true, rel: 'pm' }, { k: 'svp', h: 'Redd. %', f: r => r.svp == null ? '–' : nl(r.svp * 100, 1) + '%' },
    { k: 'sapm', h: 'Schoten tegen/M', asc: true, f: r => r.sapm == null ? '–' : nl(r.sapm, 1) },
  ]);
  const t = table('ploegen' + (F.rel ? 'R' : ''), cols, tt, { key: F.rel ? 'ppm' : 'pts', click: r => { F.teams.clear(); F.teams.add(r.name); W.team.summary(); onFilter(); } });
  const per = tt.filter(x => x.gf).sort((a, b) => F.rel ? (b.gf / b.gp) - (a.gf / a.gp) : b.gf - a.gf); const nSel = selSeasons(ms);
  const nSeas = new Set(played(ms).map(m => m.s)).size;
  const uneven = nSeas > 1 && tt.some(x => x.nseas < nSeas);
  el.innerHTML = covNote(ms, ['pen', 'sv']) + `<div class="tools">${relToggle()}<button class="btn" id="cp">Kopieer als CSV</button><span class="muted">Klik op een ploeg om de hele pagina op die ploeg te filteren. Dit is een analytische rangschikking over de hele selectie, geen officieel klassement (zie Klassement).</span></div>${uneven && !F.rel ? '<p class="note" style="margin:-4px 0 10px">Niet alle ploegen speelden elk seizoen van deze selectie (zie Seiz.). Kies "Per match" om eerlijk te vergelijken.</p>' : ''}<div class="card">${t.html}${REL_NOTE}</div>
  <div class="grid2"><div class="card"><h3>Goals per periode <small>voor (donker) en tegen (licht)${F.rel ? ', per match' : ''}</small></h3>${cap('Gescoorde (donker) en tegendoelpunten (licht) per ploeg; rechts de goals voor per periode.')}${bars(per.map(x => { const d = F.rel ? x.gp : 1; return { n: x.name, v: (x.per[0] + x.per[1] + x.per[2]) / d, v2: (x.pga[0] + x.pga[1] + x.pga[2]) / d, x, d, sub: ctx(x.gp, x.nseas, nSel) }; }), { fmt: (v, i) => [0, 1, 2].map(k => `${k + 1}e ${F.rel ? nl(i.x.per[k] / i.d, 2) : i.x.per[k]}`).join(' · ') })}</div>
  <div class="card"><h3>Strafminuten${F.rel ? ' per match' : ''}</h3>${cap('Strafminuten per ploeg, enkel uit matchen met strafregistratie (vanaf 2013-14).')}${bars([...tt].filter(x => x.evm).map(x => ({ n: x.name, v: F.rel ? x.pim / x.evm : x.pim, sub: ctx(x.evm, x.pseas, selSeasons(ms, true)) })).sort((a, b) => b.v - a.v), { fmt: v => F.rel ? nl(v, 1) : v })}</div></div>`;
  const fl = flowTable(ms); const hh = h2hBlock(ms);
  if (F.teams.size === 1) el.insertAdjacentHTML('afterbegin', teamProfile([...F.teams][0]));
  el.insertAdjacentHTML('beforeend', `<div class="card"><h3>Wedstrijdverloop</h3>${cap('Hoe ploegen omgaan met voorsprong en achterstand: wie scoort eerst, wat levert dat op, en wat gebeurt er in de slotfase en in nipte matchen.')}${fl.html}<p class="note">1e goal = matchen waarin de ploeg de eerste goal maakte (enkel matchen met tijdstippen). W na 1e = winstpercentage in die matchen. Pnt na 0-1 = punten per match nadat de tegenstander eerst scoorde (2 = altijd gewonnen). Na 2 per. = stand na twee periodes: winst % bij voorsprong, punten per match bij achterstand. Nipt = eindscore met hoogstens 1 goal verschil (W-G-V). Slot = goals voor en tegen in de laatste 5 minuten van de 3e periode. Getal tussen haakjes = aantal matchen.</p></div>${hh.html}`);
  t.bind(el); fl.bind(el); hh.bind(el); bindRel(el); $('#cp').onclick = () => copyCsv(cols, tt).then(() => $('#cp').textContent = 'Gekopieerd', () => $('#cp').textContent = 'Kopiëren mislukt');
};

function teamProfile(name) {
  // the whole history of this team (all seasons in the data), independent of the season filter
  const all = played(D.matches).filter(m => teamName(m.h) === name || teamName(m.a) === name).sort((a, b) => a.d - b.d);
  if (!all.length) return '';
  const res = all.map(m => { const side = teamName(m.h) === name ? 0 : 1; const e = effScore(m); return { m, r: resFor(m, side), f: side ? e.a : e.h, a: side ? e.h : e.a }; });
  const streak = k => { let best = 0, cur = 0, end = null, bestEnd = null; for (const x of res) { if (x.r === k) { cur++; end = x.m; if (cur > best) { best = cur; bestEnd = end; } } else cur = 0; } return { n: best, m: bestEnd }; };
  const ws = streak('W'), ls = streak('L');
  const unb = (() => { let best = 0, cur = 0; for (const x of res) { if (x.r !== 'L') { cur++; best = Math.max(best, cur); } else cur = 0; } return best; })();
  const bigW = res.filter(x => x.r === 'W' && !x.m.ff).sort((a, b) => (b.f - b.a) - (a.f - a.a))[0], bigL = res.filter(x => x.r === 'L' && !x.m.ff).sort((a, b) => (b.a - b.f) - (a.a - a.f))[0];
  // season by season: series and position in the last phase it played
  const bySeason = new Map(); for (const x of res) { const k = x.m.s + '|' + x.m.t; if (!bySeason.has(k)) bySeason.set(k, []); bySeason.get(k).push(x); }
  const path = [...bySeason.values()].map(arr => { const m0 = arr[arr.length - 1].m; const rm = D.matches.filter(m => m.r === m0.r); const tab = m0.fase === 'beker' ? [] : officialSort(teamTable(rm, false), rm); const i = tab.findIndex(t => t.name === name);
    const e = m0.fase === 'beker' ? null : endOfSeason(m0.t), P = e?.P, medal = P ? ['1', '2', '3'].find(k => P[k] != null && teamName(P[k]) === name) : null, fin = e?.final?.find(x => x.name === name);
    return { s: m0.s, ser: serMap.get(m0.t)?.norm || '', fase: faseLabel(m0), pos: i >= 0 ? `${i + 1}/${tab.length}` : '', end: medal ? ['🥇 kampioen', '🥈 2e', '🥉 3e'][medal - 1] : fin ? `${fin.pos}e` : '', mv: nextMove(name, m0.s), gp: arr.length, pts: arr.reduce((a, x) => a + (x.r === 'W' ? 2 : x.r === 'D' ? 1 : 0), 0) }; }).filter(x => x.ser !== 'Cup');
  const honours = (Array.isArray(D.meta.prijzen) ? D.meta.prijzen : []).filter(x => /^[123]$/.test(String(x[1])) && teamName(+x[2]) === name).map(x => ({ k: String(x[1]), ser: serMap.get(+x[0]) })).filter(x => x.ser).sort((a, b) => seasonYear(b.ser.season) - seasonYear(a.ser.season));
  const last10 = res.slice(-10);
  const rec = (lab, val, m) => `<div><span class="muted">${lab}</span><b>${val}</b>${m ? `<span class="muted">${dstr(m.d)} · ${esc(teamName(m.h))} – ${esc(teamName(m.a))}</span>` : ''}</div>`;
  return `<div class="card"><h3>Ploegprofiel: ${esc(name)} <small>alle seizoenen in de databank</small></h3>${cap('Vorm, reeksen en records van deze ploeg over haar hele geschiedenis, los van de seizoenfilter.')}
  <p style="margin:0 0 10px">Vorm (laatste 10, oudste → recentste): ${last10.map(x => resPill(x.r)).join(' ')}</p>
  <div class="rec">${rec('Langste winstreeks', ws.n, ws.m)}${rec('Langste reeks zonder verlies', unb)}${rec('Langste verliesreeks', ls.n, ls.m)}${bigW ? rec('Grootste overwinning', `${bigW.f}-${bigW.a}`, bigW.m) : ''}${bigL ? rec('Zwaarste nederlaag', `${bigL.f}-${bigL.a}`, bigL.m) : ''}${rec('Matchen in de databank', all.length)}</div>
  ${honours.length ? `<p style="margin:12px 0 0"><span class="muted">Erelijst (officieel):</span> ${honours.map(x => `${['🥇', '🥈', '🥉'][x.k - 1]} ${esc(x.ser.norm)} ${esc(seasonName(x.ser.season))}`).join(' · ')}</p>` : ''}
  <h3 style="margin-top:14px">Seizoen per seizoen</h3>${cap('Reeks, plaats in de laatste fase die de ploeg dat seizoen speelde, eindplaats (na play-offs) en de reeks van het volgende seizoen.')}
  <div class="scroll"><table><thead><tr><th class="l">Seizoen</th><th class="l">Reeks</th><th class="l">Laatste fase</th><th>Plaats</th><th>Eindplaats</th><th class="l">Volgend seiz.</th><th>M</th><th>Pnt/M</th></tr></thead><tbody>${path.sort((a, b) => bySeason2(b.s, a.s)).map(x => `<tr><td class="l">${esc(seasonName(x.s))}</td><td class="l">${esc(x.ser)}</td><td class="l">${esc(x.fase || 'reguliere competitie')}</td><td>${esc(x.pos || '–')}</td><td>${esc(x.end || '–')}</td><td class="l">${moveTag(x.mv) || '–'}</td><td>${x.gp}</td><td>${nl(x.pts / x.gp, 2)}</td></tr>`).join('')}</tbody></table></div></div>`;
}
const bySeason2 = (a, b) => seasonYear(a) - seasonYear(b);
function flowTable(ms) {
  const T = new Map(); const g = k => T.get(k) || (T.set(k, { name: k, gp: 0, tl: 0, first: 0, firstW: 0, conc: 0, concPts: 0, lead2: 0, lead2W: 0, trail2: 0, trail2Pts: 0, cW: 0, cD: 0, cL: 0, lateF: 0, lateA: 0 }), T.get(k));
  for (const m of played(ms)) {
    if (m.ff) continue;
    const tl = timeline(m); const L = periodLen(m.t); const p = m.per || [];
    const goals = tl ? tl.filter(x => x.e[1] === 'G' || x.e[1] === 'O') : [];
    const homeGoal = x => (x.e[4] === m.h) !== (x.e[1] === 'O');
    for (const side of [0, 1]) {
      const team = side ? m.a : m.h; if (!teamOk(team)) continue;
      const o = g(teamName(team)); o.gp++;
      const r = resFor(m, side); const pts = r === 'W' ? 2 : r === 'D' ? 1 : 0;
      if (goals.length) { o.tl++; if (homeGoal(goals[0]) === !side) { o.first++; if (r === 'W') o.firstW++; } else { o.conc++; o.concPts += pts; } }
      if (p.some(Boolean)) { const f2 = side ? p[5] + p[6] : p[0] + p[1], a2 = side ? p[0] + p[1] : p[5] + p[6]; if (f2 > a2) { o.lead2++; if (r === 'W') o.lead2W++; } else if (f2 < a2) { o.trail2++; o.trail2Pts += pts; } }
      if (Math.abs(m.hs - m.as) <= 1) { if (r === 'W') o.cW++; else if (r === 'D') o.cD++; else o.cL++; }
      for (const x of goals) if (x.e[2] === 3 && x.e[3] >= L - 300) { if (homeGoal(x) === !side) o.lateF++; else o.lateA++; }
    }
  }
  const rows = [...T.values()];
  const pc = (a, b) => b ? `${nl(a / b * 100, 0)}% <span class="muted">(${b})</span>` : '–';
  return table('verloop', [
    { k: 'name', h: 'Ploeg', l: true, asc: true }, { k: 'gp', h: 'M' },
    { k: 'first', h: '1e goal', title: 'Aandeel matchen waarin de ploeg eerst scoorde', v: r => r.tl ? r.first / r.tl : null, f: r => pc(r.first, r.tl) },
    { k: 'firstW', h: 'W na 1e', title: 'Winstpercentage nadat de ploeg eerst scoorde', v: r => r.first ? r.firstW / r.first : null, f: r => pc(r.firstW, r.first) },
    { k: 'conc', h: 'Pnt na 0-1', title: 'Punten per match nadat de tegenstander eerst scoorde', v: r => r.conc ? r.concPts / r.conc : null, f: r => r.conc ? `${nl(r.concPts / r.conc, 2)} <span class="muted">(${r.conc})</span>` : '–' },
    { k: 'lead2', h: 'W bij voorsprong na 2 per.', v: r => r.lead2 ? r.lead2W / r.lead2 : null, f: r => pc(r.lead2W, r.lead2) },
    { k: 'trail2', h: 'Pnt bij achterstand na 2 per.', v: r => r.trail2 ? r.trail2Pts / r.trail2 : null, f: r => r.trail2 ? `${nl(r.trail2Pts / r.trail2, 2)} <span class="muted">(${r.trail2})</span>` : '–' },
    { k: 'close', h: 'Nipt W-G-V', v: r => (r.cW + r.cD + r.cL) ? (2 * r.cW + r.cD) / (2 * (r.cW + r.cD + r.cL)) : null, f: r => `${r.cW}-${r.cD}-${r.cL}` },
    { k: 'late', h: 'Slot +/-', title: 'Goals voor en tegen in de laatste 5 minuten van de 3e periode', v: r => r.tl ? r.lateF - r.lateA : null, f: r => r.tl ? `${r.lateF}-${r.lateA}` : '–' },
  ], rows, { key: 'gp', limit: 60 });
}

// head-to-head: a matrix for up to 16 teams without team filter, otherwise the record against every opponent
function h2hBlock(ms) {
  const pm = played(ms);
  const P = new Map(); const key = (a, b) => a + '\u0001' + b;
  for (const m of pm) for (const side of [0, 1]) {
    const me = teamName(side ? m.a : m.h), op = teamName(side ? m.h : m.a);
    if (!teamOk(side ? m.a : m.h)) continue;
    const k = key(me, op); const o = P.get(k) || (P.set(k, { me, op, gp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }), P.get(k));
    const e = effScore(m); const r = resFor(m, side);
    o.gp++; o.gf += side ? e.a : e.h; o.ga += side ? e.h : e.a; if (r === 'W') { o.w++; o.pts += 2; } else if (r === 'D') { o.d++; o.pts++; } else o.l++;
  }
  const names = [...new Set([...P.values()].map(o => o.me))].sort((a, b) => a.localeCompare(b, 'nl'));
  if (!F.teams.size && names.length >= 2 && names.length <= 16) {
    const ab = n => esc(n.length > 14 ? n.slice(0, 13) + '…' : n);
    const head = names.map(n => `<th title="${esc(n)}"><span class="vt">${ab(n)}</span></th>`).join('');
    const rows = names.map(r => `<tr><th class="l" title="${esc(r)}">${esc(r)}</th>${names.map(c => { if (r === c) return '<td class="muted">·</td>'; const o = P.get(key(r, c)); if (!o) return '<td></td>'; const sh = o.pts / (2 * o.gp); return `<td title="${esc(r)} tegen ${esc(c)}: ${o.gp} M, ${o.w}-${o.d}-${o.l}, goals ${o.gf}-${o.ga}" style="background:color-mix(in srgb, var(--brand2) ${Math.round(sh * 70)}%, transparent)">${o.w}-${o.d}-${o.l}</td>`; }).join('')}</tr>`).join('');
    return { html: `<div class="card"><h3>Onderlinge duels</h3>${cap('Resultaat van elke ploeg (rij) tegen elke andere ploeg (kolom) in de selectie: winst-gelijk-verlies. Hoe donkerder, hoe meer punten de rijploeg haalde. Ga met de muis over een vakje voor de goals.')}<div class="scroll"><table class="h2h"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div></div>`, bind() {} };
  }
  if (!F.teams.size) return { html: names.length > 16 ? '<p class="note">Onderlinge duels: kies maximaal 16 ploegen (bv. één reeks en seizoen) of filter op een ploeg.</p>' : '', bind() {} };
  const opp = new Map();
  for (const o of P.values()) { const x = opp.get(o.op) || (opp.set(o.op, { name: o.op, gp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }), opp.get(o.op)); for (const k of ['gp', 'w', 'd', 'l', 'gf', 'ga', 'pts']) x[k] += o[k]; }
  const t = table('h2h', [
    { k: 'name', h: 'Tegenstander', l: true, asc: true }, { k: 'gp', h: 'M' }, { k: 'w', h: 'W' }, { k: 'd', h: 'G' }, { k: 'l', h: 'V', asc: true },
    { k: 'gf', h: 'Voor' }, { k: 'ga', h: 'Tegen', asc: true }, { k: 'ppm', h: 'Pnt/M', v: r => r.pts / r.gp, f: r => nl(r.pts / r.gp, 2) },
  ], [...opp.values()], { key: 'gp', limit: 60 });
  return { html: `<div class="card"><h3>Tegen elke tegenstander</h3>${cap(`Resultaten van ${esc([...F.teams].join(', '))} tegen elke tegenstander in de selectie.`)}${t.html}</div>`, bind: el => t.bind(el) };
}

V.spelers = async (el) => {
  const st = sortState.sp || (sortState.sp = { q: '', min: F.rel ? 5 : 1 });
  const ps = playerStats(filtered()).filter(p => p.gp >= st.min && (!st.q || p.name.toLowerCase().includes(st.q.toLowerCase()) || p.team.toLowerCase().includes(st.q.toLowerCase())) && (p.gp > p.gk || p.g || p.a || p.pen));
  ps.forEach((p, i) => p.i = i);
  const cols = relCols([
    { k: 'name', h: 'Speler', l: true, asc: true, f: r => `<b>${esc(r.name)}</b>` },
    { k: 'team', h: 'Ploeg', l: true, asc: true },
    { k: 'nseas', h: 'Seiz.', title: 'Aantal seizoenen in de selectie' },
    { k: 'gp', h: 'M' },
    { k: 'part', h: 'Deelname', title: 'Matchen van de speler ÷ matchen van zijn ploeg(en) in de selectie', f: r => r.part == null ? '–' : nl(r.part * 100, 0) + '%' },
    { k: 'g', h: 'G', rel: 'pm' }, { k: 'a', h: 'A', rel: 'pm' }, { k: 'pts', h: 'Pnt', b: !F.rel, rel: 'pm' },
    ...(F.rel ? [] : [{ k: 'ppm', h: 'Pnt/M', f: r => nl(r.ppm, 2) }]),
    { k: 'ppg', h: 'PPG', title: 'Goals in powerplay', rel: 'pm' }, { k: 'shg', h: 'SHG', title: 'Goals in ondertal', rel: 'pm' }, { k: 'gwg', h: 'GWG', title: 'Beslissende goal', rel: 'pm' },
    { k: 'pen', h: 'Str.', rel: 'pm' }, { k: 'pim', h: 'PIM', title: 'Strafminuten (B2=2, P10=10, MP=25)', rel: 'pm' }, { k: 'mvp', h: 'MVP', rel: 'pm' },
  ]);
  if (F.rel) cols.find(c => c.k === 'pts').b = true;
  const t = table('spelers' + (F.rel ? 'R' : ''), cols, ps, { key: 'pts', click: r => openProfile(r.id) });
  el.innerHTML = covNote(filtered(), ['ev', 'pen']) + `<div class="tools">${relToggle()}<input type="search" id="sq" placeholder="Zoek speler of ploeg…" value="${esc(st.q)}" aria-label="Zoek speler"><label class="muted" for="smin">Min. matchen</label><input type="number" id="smin" min="1" max="50" step="1" value="${st.min}" style="width:90px"><button class="btn" id="cp">Kopieer als CSV</button><span class="muted">${ps.length} spelers</span></div><div class="card">${t.html}${REL_NOTE}</div><p class="note">Goals en assists komen uit de matchverslagen; waar een verslag ontbreekt, uit de opstelling. Klik op een speler voor het profiel.</p>`;
  t.bind(el); bindRel(el);
  $('#sq').oninput = e => { st.q = e.target.value; sortState.spelers && (sortState.spelers.page = 0); clearTimeout(st.t); st.t = setTimeout(() => { render(); requestAnimationFrame(() => { const i = $('#sq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 250); };
  $('#smin').onchange = e => { st.min = Math.max(1, +e.target.value || 1); render(); };
  $('#cp').onclick = () => copyCsv(cols, ps).then(() => $('#cp').textContent = 'Gekopieerd', () => $('#cp').textContent = 'Kopiëren mislukt');
  exportRows = () => ps.map(p => Object.fromEntries(cols.map(c => [c.h, c.v ? c.v(p) : p[c.k]])));
};

V.keepers = async (el) => {
  const st = sortState.kp || (sortState.kp = { min: 30 });
  const ks = playerStats(filtered()).filter(p => p.gk && p.sh >= st.min);
  const cols = relCols([
    { k: 'name', h: 'Keeper', l: true, asc: true, f: r => `<b>${esc(r.name)}</b>` }, { k: 'team', h: 'Ploeg', l: true, asc: true },
    { k: 'nseas', h: 'Seiz.', title: 'Aantal seizoenen in de selectie' },
    { k: 'gk', h: 'M' }, { k: 'sh', h: 'Schoten', rel: 'pm' }, { k: 'sv', h: 'Redd.', rel: 'pm' }, { k: 'ga', h: 'Tegen', asc: true, rel: 'pm' },
    { k: 'svp', h: 'Redd. %', b: true, f: r => r.svp == null ? '–' : nl(r.svp * 100, 1) + '%' },
    ...(F.rel ? [] : [{ k: 'gaa', h: 'Tegen/M', asc: true, f: r => nl(r.gaa, 2) }]),
  ], 'gk');
  const t = table('keepers' + (F.rel ? 'R' : ''), cols, ks, { key: 'svp', click: r => openProfile(r.id) });
  const top = [...ks].sort((a, b) => b.svp - a.svp);
  el.innerHTML = `<div class="tools">${relToggle()}<label class="muted" for="kmin">Min. schoten</label><input type="number" id="kmin" min="0" step="10" value="${st.min}" style="width:100px"><button class="btn" id="cp">Kopieer als CSV</button><span class="muted">${ks.length} keepers</span></div>
  <div class="grid2"><div class="card">${t.html}</div><div class="card"><h3>Reddingspercentage</h3>${cap('Reddingen ÷ schoten op doel, voor keepers met minstens het gekozen aantal schoten. Onder de naam: matchen en schoten.')}${bars(top.map(k => ({ n: k.name, v: k.svp * 100, k, sub: `${k.gk} M · ${k.sh} schoten` })), { max: 100, fmt: (v, i) => `${nl(v, 1)}% (${i.k.sh})` })}</div></div>
  <p class="note">Schoten = reddingen + tegengoals, zoals de keeper ze in de opstelling kreeg. M = matchen met reddingen in het verslag, invalbeurten inbegrepen.</p>`;
  el.insertAdjacentHTML('afterbegin', covNote(filtered(), ['sv']));
  t.bind(el); bindRel(el); $('#kmin').onchange = e => { st.min = Math.max(0, +e.target.value || 0); render(); };
  $('#cp').onclick = () => copyCsv(cols, ks).then(() => $('#cp').textContent = 'Gekopieerd', () => $('#cp').textContent = 'Kopiëren mislukt');
};

V.straffen = async (el) => {
  const ms = played(filtered());
  const eds = new Map();
  const byType = new Map(), byReason = new Map(), byPer = [0, 0, 0, 0], buck = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  let n = 0, evm = 0;
  for (const m of ms) { const ev = D.ev.get(m.id); if (!ev) continue; let any = false;
    for (const e of ev) { if (e[1] !== 'P' || !teamOk(e[4])) continue; any = true; n++; const tk = e[8] + '|' + (editionFor(m.d)?.editie || ''); byType.set(tk, (byType.get(tk) || 0) + 1);
      const ci = codeInfo(e[9], m.d); const key = e[9] || '?'; if (!byReason.has(key)) byReason.set(key, { n: 0, names: new Map(), rules: new Map() }); const br = byReason.get(key); br.n++; br.names.set(ci.name, (br.names.get(ci.name) || 0) + 1); if (ci.rule) br.rules.set(ci.ed, ci.rule); eds.set(ci.ed, (eds.get(ci.ed) || 0) + 1); if (e[2] >= 1 && e[2] <= 3) { byPer[e[2] - 1]++; buck[e[2] - 1][Math.min(3, Math.floor(e[3] / 300))]++; } else if (e[2] === 4) byPer[3]++; }
    if (ev.length && D.penSeason.has(m.s)) evm++; }
  const ps = playerStats(ms).filter(p => p.pen).sort((a, b) => b.pim - a.pim || b.pen - a.pen);
  const tt = teamEventStats(ms);
  const nPen = selSeasons(ms, true);
  const teams = [...tt].filter(([k, o]) => (!F.teams.size || F.teams.has(k)) && o.evm).map(([k, o]) => ({ n: k, v: F.rel ? (o.evm ? o.pim / o.evm : 0) : o.pim, o, sub: ctx(o.evm, o.seas.size, nPen) })).sort((a, b) => b.v - a.v);
  const reasons = [...byReason].sort((a, b) => b[1].n - a[1].n).map(([k, r]) => ({ n: (/^\d+$/.test(k) ? k + ' ' : '') + [...r.names.keys()].join(' → '), v: r.n }));
  const multiEd = [...eds.keys()].filter(Boolean).length > 1;
  const cols = [{ k: 'name', h: 'Speler', l: true, asc: true, f: r => `<b>${esc(r.name)}</b>` }, { k: 'team', h: 'Ploeg', l: true, asc: true }, { k: 'gp', h: 'M' }, { k: 'pen', h: 'Straffen', rel: 'pm' }, { k: 'pim', h: 'PIM', b: true, rel: 'pm' }, ...(F.rel ? [] : [{ k: 'ppm2', h: 'Straffen/M', v: r => r.gp ? r.pen / r.gp : 0, f: r => nl(r.gp ? r.pen / r.gp : 0, 2) }])];
  const rcols = relCols(cols);
  const t = table('straffen' + (F.rel ? 'R' : ''), rcols, ps.filter(p => !F.rel || p.gp >= 5), { key: 'pim', click: r => openProfile(r.id), limit: 50 });
  el.innerHTML = covNote(ms, ['pen']) + `<div class="kpis"><div class="kpi"><div class="num">${n}</div><div class="l">straffen in ${evm} matchen met strafregistratie</div></div><div class="kpi"><div class="num">${nl(evm ? n / evm : 0)}</div><div class="l">straffen per match</div></div>${(() => { const agg = new Map(); for (const [tk, v] of byType) { const [p, ed] = tk.split('|'); const lbl = penTypeName(p, toInt((RULES?.edities.find(x => x.editie === ed) || {}).geldig_vanaf || '0')); agg.set(lbl, (agg.get(lbl) || 0) + v); } return [...agg].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `<div class="kpi"><div class="num">${v}</div><div class="l">${esc(k)}</div></div>`).join(''); })()}</div>
  ${multiEd ? `<div class="cov" role="note"><b>Je selectie loopt over meerdere IFF-spelregeledities (${[...eds.keys()].filter(Boolean).sort().join(', ')})</b><ul><li>Elke straf staat onder de officiële naam van de editie die gold op de matchdatum. Waar een code van naam veranderde, staat "oud → nieuw".</li><li>Sommige codes kregen een andere betekenis (bv. 302 was "Match penalty 2" en is sinds juli 2022 "Match penalty"). Zie Spelregeledities onderaan.</li></ul></div>` : ''}
  <div class="grid2"><div class="card"><h3>Soort fout <small>officiële IFF-benaming</small></h3>${cap('Hoe vaak elke strafcode voorkwam, met de naam uit de IFF-spelregels die gold op de matchdatum, en het aandeel in alle straffen.')}${bars(reasons, { fmt: v => `${v} (${pct(v, n)})` })}</div>
  <div class="card"><h3>Strafminuten per ploeg${F.rel ? ' <small>per match met verslag</small>' : ''}</h3>${cap('Strafminuten per ploeg. Onder de naam: matchen met strafregistratie en in hoeveel van de seizoenen van de selectie de ploeg meedeed. Vergelijk bij ongelijke aantallen best "per match".')}${bars(teams, { fmt: (v, i) => F.rel ? `${nl(v, 1)} min/M` : `${v} min · ${i.o.pen}×` })}</div>
  <div class="card"><h3>Wanneer vallen de straffen?</h3>${cap('Aantal straffen per blok van 5 minuten in elke periode.')}${n ? hist([0, 1, 2].map(p => ({ label: `${p + 1}e periode`, cells: buck[p].map((v, i) => ({ l: i < 3 ? `${p + 1}.${i * 5}` : `${p + 1}.15+`, v })) }))) + `<p class="note">Per periode: ${byPer.slice(0, 3).map((v, i) => `${i + 1}e ${v}`).join(' · ')}.</p>` : '<p class="muted">Geen straffen.</p>'}</div>
  <div class="card"><h3>Meest bestrafte spelers${F.rel ? ' <small>per match, min. 5 matchen</small>' : ''}</h3>${cap('Spelers gerangschikt op strafminuten (PIM). Klik voor het spelersprofiel.')}${t.html}</div></div>
  ${rulesCard(byReason, eds)}`;
  el.insertAdjacentHTML('afterbegin', `<div class="tools">${relToggle()}</div>`);
  t.bind(el); bindRel(el);
};

// ---------- clubs: all teams of one club (the team filter is ignored here)
V.clubs = async (el) => {
  const pm = played(filtered({ team: false }));
  const cnt = new Map();
  for (const m of pm) for (const c of new Set([clubOfTeam(m.h), clubOfTeam(m.a)])) if (c) cnt.set(c, (cnt.get(c) || 0) + 1);
  if (!cnt.size) { el.innerHTML = '<div class="empty">Geen clubgegevens in deze selectie.</div>'; return; }
  const st = sortState.club || (sortState.club = { id: store.get('club', 0) });
  if (F.teams.size) { for (const m of D.matches) { const t = [m.h, m.a].find(x => F.teams.has(teamName(x)) && cnt.has(clubOfTeam(x))); if (t) { st.id = clubOfTeam(t); break; } } }
  if (!cnt.has(st.id)) st.id = [...cnt].sort((a, b) => b[1] - a[1])[0][0];
  const cid = st.id, mine = t => clubOfTeam(t) === cid;
  const cm = pm.filter(m => mine(m.h) || mine(m.a));
  const R = new Map(), serPim = new Map(), posCache = new Map();
  for (const m of cm) for (const side of [0, 1]) {
    const t = side ? m.a : m.h; if (!mine(t)) continue;
    const k = `${m.s}|${m.t}|${teamName(t)}`;
    const o = R.get(k) || (R.set(k, { s: m.s, t: m.t, season: seasonName(m.s), series: serMap.get(m.t)?.norm || '', team: teamName(t), last: null, gp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, pl: new Set(), pim: 0, evm: 0 }), R.get(k));
    const e = effScore(m), r = resFor(m, side);
    o.gp++; o.gf += side ? e.a : e.h; o.ga += side ? e.h : e.a; if (r === 'W') { o.w++; o.pts += 2; } else if (r === 'D') { o.d++; o.pts++; } else o.l++;
    if (!o.last || m.d > o.last.d) o.last = m;
    for (const l of D.lu.get(m.id) || []) if (l[1] === t) o.pl.add(l[2]);
    const ev = D.ev.get(m.id);
    if (ev && ev.length && D.penSeason.has(m.s)) { o.evm++; for (const x of ev) if (x[1] === 'P' && x[4] === t) o.pim += penMin(x[8]); }
  }
  const rows = [...R.values()];
  for (const o of rows) {
    o.ppm = o.pts / o.gp; o.npl = o.pl.size; o.pimpm = o.evm ? o.pim / o.evm : null;
    if (o.series !== 'Cup' && o.last) {
      const rid = o.last.r;
      if (!posCache.has(rid)) { const rmm = D.matches.filter(m => m.r === rid); posCache.set(rid, officialSort(teamTable(rmm, false), rmm)); }
      const tab = posCache.get(rid), i = tab.findIndex(x => x.name === o.team);
      o.pos = i < 0 ? null : i + 1; o.of = tab.length; o.round = roundMap.get(rid)?.name || '';
    }
    const sk = o.s + '|' + o.t;
    if (!serPim.has(sk)) { let pim = 0, tm = 0; for (const m of D.matches) { if (m.s !== o.s || m.t !== o.t || !m.pl) continue; const ev = D.ev.get(m.id); if (!ev || !ev.length || !D.penSeason.has(m.s)) continue; tm += 2; for (const x of ev) if (x[1] === 'P') pim += penMin(x[8]); } serPim.set(sk, tm ? pim / tm : null); }
    o.serPim = serPim.get(sk);
  }
  const tot = rows.reduce((a, o) => { for (const k of ['gp', 'w', 'd', 'l', 'gf', 'ga', 'pts']) a[k] += o[k]; return a; }, { gp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 });
  // players per season: youth = played at least one youth match for the club that season
  const PS = new Map(), allPl = new Set(), youthPl = new Set();
  for (const o of rows) { const x = PS.get(o.s) || (PS.set(o.s, { sen: new Set(), you: new Set(), gp: 0, pts: 0, teams: new Set() }), PS.get(o.s)); x.gp += o.gp; x.pts += o.pts; x.teams.add(o.team); for (const p of o.pl) { (isYouth(o.t) ? x.you : x.sen).add(p); allPl.add(p); if (isYouth(o.t)) youthPl.add(p); } }
  const seasonsAsc = [...PS.keys()].sort(bySeason);
  const ps = playerStats(cm, { teamPred: mine });
  const sc = [...ps].filter(p => p.pts).sort((a, b) => b.pts - a.pts || b.g - a.g);
  const loyal = [...ps].sort((a, b) => b.gp - a.gp || b.pts - a.pts);
  const t = table('clubtab', [
    { k: 'season', h: 'Seizoen', l: true, v: r => seasonYear(r.s) * 100 + (99 - (r.series.length)) },
    { k: 'series', h: 'Reeks', l: true, asc: true }, { k: 'team', h: 'Ploeg', l: true, asc: true },
    { k: 'gp', h: 'M' }, { k: 'w', h: 'W' }, { k: 'd', h: 'G' }, { k: 'l', h: 'V', asc: true },
    { k: 'gf', h: 'Voor' }, { k: 'ga', h: 'Tegen', asc: true }, { k: 'ppm', h: 'Pnt/M', b: true, f: r => nl(r.ppm, 2) },
    { k: 'pos', h: 'Plaats', title: 'Plaats in het (huidige of eind)klassement van de laatste fase waarin de ploeg speelde', asc: true, v: r => r.pos ?? null, f: r => r.pos ? `${r.pos}/${r.of}` : '–' },
    { k: 'npl', h: 'Spelers', title: 'Verschillende spelers in de opstellingen' },
    { k: 'pimpm', h: 'Strafmin/M', title: 'Strafminuten per match, tussen haakjes het gemiddelde per ploeg in die reeks', asc: true, f: r => r.pimpm == null ? '–' : `${nl(r.pimpm, 1)} <span class="muted">(${nl(r.serPim, 1)})</span>` },
  ], rows, { key: 'season', limit: 60, click: r => { F.teams.clear(); F.teams.add(r.team); W.team.summary(); onFilter(); location.hash = 'ploegen'; } });
  const opts = [...cnt].sort((a, b) => clubName(a[0]).localeCompare(clubName(b[0]), 'nl')).map(([c, n]) => `<option value="${c}" ${c === cid ? 'selected' : ''}>${esc(clubName(c))} (${n})</option>`).join('');
  el.innerHTML = `<div class="tools"><label class="muted" for="clubsel">Club</label><select id="clubsel">${opts}</select><span class="muted">Alle ploegen van de club binnen de gekozen seizoenen, reeksen en periode; de ploegfilter geldt hier niet.</span></div>
  <div class="kpis">
    <div class="kpi"><div class="num">${new Set(rows.map(r => r.team)).size}</div><div class="l">ploegen in ${seasonsAsc.length} seizoen(en)</div></div>
    <div class="kpi"><div class="num">${tot.gp}</div><div class="l">matchen · ${tot.w}-${tot.d}-${tot.l} (W-G-V)</div></div>
    <div class="kpi"><div class="num">${pct(tot.pts, 2 * tot.gp)}</div><div class="l">van de punten behaald</div></div>
    <div class="kpi"><div class="num">${allPl.size}</div><div class="l">verschillende spelers${youthPl.size ? `, waarvan ${youthPl.size} in jeugdreeksen` : ''}</div></div>
    <div class="kpi"><div class="num">${tot.gf}-${tot.ga}</div><div class="l">goals voor en tegen</div></div>
  </div>
  <div class="card"><h3>Ploegen per seizoen en reeks</h3>${cap('Elke ploeg van de club per seizoen en reeks. Klik op een rij om de hele site op die ploeg te filteren.')}${t.html}</div>
  <div class="grid2">
    <div class="card"><h3>Spelers per seizoen</h3>${cap('Aantal verschillende spelers dat voor de club speelde: donker = enkel seniorenreeksen, licht = (ook) jeugdreeksen.')}${bars(seasonsAsc.map(s => { const x = PS.get(s); const sen = [...x.sen].filter(p => !x.you.has(p)).length; return { n: seasonName(s), v: sen, v2: x.you.size, sub: `${x.teams.size} ploeg(en)` }; }), { fmt: (v, i) => `${v + i.v2} (${v} sen. · ${i.v2} jeugd)`, top: 99 })}</div>
    <div class="card"><h3>Resultaten per seizoen</h3>${cap('Behaalde punten in procent van het maximum (2 per match), alle ploegen van de club samen.')}${bars(seasonsAsc.map(s => { const x = PS.get(s); return { n: seasonName(s), v: x.pts / (2 * x.gp) * 100, sub: `${x.gp} M` }; }), { max: 100, fmt: v => nl(v, 0) + '%', top: 99 })}</div>
    <div class="card"><h3>Topschutters van de club</h3>${cap('Goals (donker) en assists (licht) voor ploegen van deze club in de selectie.')}${bars(sc.map(p => ({ n: p.name, v: p.g, v2: p.a, p, sub: `${p.gp} M · ${nl(p.ppm, 2)} pnt/M` })), { fmt: (v, i) => `${i.p.g}+${i.p.a}=${i.p.pts}` })}</div>
    <div class="card"><h3>Meeste matchen</h3>${cap('Spelers met de meeste matchen voor de club in de selectie.')}${bars(loyal.map(p => ({ n: p.name, v: p.gp, sub: `${p.nseas} seiz. · ${[...p.teams].length} ploeg(en)` })), { fmt: v => `${v} M` })}</div>
  </div>
  <p class="note">De club van een ploeg komt uit de wedstrijdgegevens van de federatie. Samenwerkingsploegen (bv. "Union …") staan bij de club die de federatie aangeeft. Spelers zonder opstelling in een match (oudere seizoenen) tellen niet mee bij Spelers.</p>`;
  t.bind(el);
  $('#clubsel').onchange = e => { st.id = +e.target.value; store.set('club', st.id); if (F.teams.size) { F.teams.clear(); W.team.summary(); onFilter(); } else render(); };
};

// ---------- refereeing: penalty patterns for the referee committee
V.arbitrage = async (el) => {
  const all = played(filtered());
  const ms = all.filter(m => !m.ff && D.penSeason.has(m.s) && (D.ev.get(m.id) || []).length);
  if (!ms.length) { el.innerHTML = covNote(all, ['pen']) + '<div class="empty">Geen matchen met strafregistratie in deze selectie (straffen staan in de verslagen vanaf 2013-14).</div>'; return; }
  let n = 0, home = 0, zero = 0, heavy = 0, ppg = 0, bench = 0;
  const S = new Map(), RF = new Map(), code = new Map(), codeS = new Map(), top = [];
  for (const m of ms) {
    const ev = D.ev.get(m.id), pens = ev.filter(e => e[1] === 'P');
    const h = pens.filter(e => e[4] === m.h).length, a = pens.filter(e => e[4] === m.a).length;
    const pp = ev.filter(e => e[1] === 'G' && hasCode(e[9], 'PP')).length, b = pens.filter(e => !String(e[8]).startsWith('P10')).length;
    n += pens.length; home += h; ppg += pp; bench += b; if (!pens.length) zero++;
    const o = S.get(m.s) || (S.set(m.s, { s: m.s, season: seasonName(m.s), d: m.d, m: 0, n: 0, h: 0, a: 0, b2: 0, b5: 0, p10: 0, mp: 0, ppg: 0, bench: 0, zero: 0 }), S.get(m.s));
    o.m++; o.n += pens.length; o.h += h; o.a += a; o.ppg += pp; o.bench += b; if (!pens.length) o.zero++; if (m.d < o.d) o.d = m.d;
    for (const e of pens) {
      const p = String(e[8]);
      if (p === 'B2') o.b2++; else if (p === 'B2+2' || p === 'B5') { o.b5++; heavy++; } else if (p.startsWith('P10')) { o.p10++; heavy++; } else { o.mp++; heavy++; }
      const c = e[9] || '?'; code.set(c, (code.get(c) || 0) + 1);
      const cs = codeS.get(c) || (codeS.set(c, new Map()), codeS.get(c)); cs.set(m.s, (cs.get(m.s) || 0) + 1);
    }
    if (m.ref) { const r = RF.get(m.ref) || (RF.set(m.ref, { n: m.ref, m: 0, p: 0, h: 0 }), RF.get(m.ref)); r.m++; r.p += pens.length; r.h += h; }
    top.push({ m, k: pens.length });
  }
  const seasonsAsc = [...S.keys()].sort(bySeason);
  const st = stateStats(ms, F.teams.size ? teamOk : null);
  const lastD = Math.max(...ms.map(m => m.d));
  const refs = [...RF.values()].filter(r => r.m >= 10).sort((a, b) => b.p / b.m - a.p / a.m);
  const refMatches = ms.filter(m => m.ref).length;
  const topCodes = [...code].sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => x[0]);
  const shownS = seasonsAsc.slice(-10);
  const codeRows = topCodes.map(c => `<tr><th class="l" title="${esc(offence(c, lastD))}">${esc(offence(c, lastD))}</th>${shownS.map(s => { const v = codeS.get(c)?.get(s) || 0, tot = S.get(s).n; const sh = tot ? v / tot : 0; return `<td title="${esc(seasonName(s))}: ${v} van ${tot}" style="background:color-mix(in srgb, var(--brand2) ${Math.min(70, Math.round(sh * 200))}%, transparent)">${tot ? nl(sh * 100, 0) + '%' : '–'}</td>`; }).join('')}</tr>`).join('');
  const sTab = table('arb', [
    { k: 'season', h: 'Seizoen', l: true, v: r => seasonYear(r.s) }, { k: 'ed', h: 'Editie', title: 'IFF-spelregeleditie', l: true, v: r => editionFor(r.d)?.editie || '', f: r => esc(editionFor(r.d)?.editie || '–') },
    { k: 'm', h: 'M' }, { k: 'pm', h: 'Straffen/M', b: true, v: r => r.n / r.m, f: r => nl(r.n / r.m, 2) },
    { k: 'b2', h: '2′', title: '2 minuten', v: r => r.b2 / r.m, f: r => nl(r.b2 / r.m, 2) },
    { k: 'b5', h: '2+2′ / 5′', title: 'Zware bankstraf: 5 minuten tot juni 2022, daarna 2+2 minuten (per match)', v: r => r.b5 / r.m, f: r => nl(r.b5 / r.m, 2) },
    { k: 'p10', h: '10′', title: '10 minuten persoonlijke straf (per match)', v: r => r.p10 / r.m, f: r => nl(r.p10 / r.m, 2) },
    { k: 'mp', h: 'Matchstraf', title: 'Matchstraffen per 100 matchen', v: r => r.mp / r.m, f: r => nl(r.mp / r.m * 100, 1) },
    { k: 'zero', h: 'Zonder straf', v: r => r.zero / r.m, f: r => pct(r.zero, r.m) },
    { k: 'h', h: 'Thuis', title: 'Aandeel van de straffen voor de thuisploeg', v: r => r.n ? r.h / r.n : null, f: r => pct(r.h, r.n) },
    { k: 'pp', h: 'PP-goals/straf', title: 'Powerplaygoals per 2- of 5-minutenstraf (geen percentage geslaagde powerplays)', v: r => r.bench ? r.ppg / r.bench : null, f: r => r.bench ? nl(r.ppg / r.bench, 2) : '–' },
  ], [...S.values()], { key: 'season', limit: 40, stack: false });
  el.innerHTML = covNote(all, ['pen']) + `<div class="kpis">
    <div class="kpi"><div class="num">${nl(n / ms.length, 2)}</div><div class="l">straffen per match (${ms.length} matchen)</div></div>
    <div class="kpi"><div class="num">${pct(zero, ms.length)}</div><div class="l">matchen zonder straf</div></div>
    <div class="kpi"><div class="num">${pct(home, n)}</div><div class="l">van de straffen voor de thuisploeg</div></div>
    <div class="kpi"><div class="num">${pct(heavy, n)}</div><div class="l">zwaarder dan 2 minuten</div></div>
    <div class="kpi"><div class="num">${bench ? nl(ppg / bench, 2) : '–'}</div><div class="l">powerplaygoals per bankstraf</div></div>
  </div>
  <div class="grid2">
    <div class="card"><h3>Straffen per match, per seizoen</h3>${cap('Gemiddeld aantal straffen per match: donker voor de thuisploeg, licht voor de uitploeg. Onder het seizoen: aantal matchen en de IFF-spelregeleditie.')}${bars(seasonsAsc.map(s => { const o = S.get(s); return { n: seasonName(s), v: o.h / o.m, v2: o.a / o.m, o, sub: `${o.m} M · editie ${editionFor(o.d)?.editie || '?'}` }; }), { fmt: (v, i) => `${nl(i.o.n / i.o.m, 2)} · ${pct(i.o.h, i.o.n)} thuis`, top: 99 })}</div>
    <div class="card"><h3>Straffen naar stand</h3>${cap(`Straffen per 60 minuten speeltijd, naargelang de ploeg voor of achter stond op het moment van de straf${F.teams.size ? ' (enkel straffen van de gekozen ploeg)' : ''}.`)}${st.n ? bars(STATES.map((l, i) => ({ n: l, v: st.time[i] ? st.pen[i] / (st.time[i] / 3600) : 0, sub: `${st.pen[i]} straffen · ${nl(st.time[i] / 3600, 0)} u` })), { fmt: v => nl(v, 2) + '/60′' }) + `<p class="note">Enkel reguliere speeltijd, in ${st.n} matchen waarvan de goals met tijdstip volledig zijn. Speeltijd per stand berekend uit de tijdstippen van de goals; de periodeduur per reeks is afgeleid uit de verslagen.</p>` : '<p class="muted">Geen matchen met volledige tijdstippen.</p>'}</div>
    <div class="card"><h3>Aangeduide scheidsrechtersclub</h3>${cap('Straffen per match volgens de club die de federatie aanduidde om te fluiten (gegevens sinds 2022-23, clubs met minstens 10 matchen). Donker = straffen thuisploeg, licht = uitploeg.')}${refs.length ? bars(refs.map(r => ({ n: r.n, v: r.h / r.m, v2: (r.p - r.h) / r.m, r, sub: `${r.m} M · ${pct(r.h, r.p)} thuis` })), { fmt: (v, i) => nl(i.r.p / i.r.m, 2) }) + `<p class="note">${refMatches} van de ${ms.length} matchen hebben een aangeduide club. Verschillen hangen sterk af van welke reeksen en ploegen een club fluit: vergelijk best binnen één reeks. RDG = de scheidsrechtersgroep van de federatie. Namen van individuele scheidsrechters worden niet bewaard of getoond.</p>` : '<p class="muted">Geen aangeduide scheidsrechtersclubs in deze selectie (dat veld bestaat sinds 2022-23).</p>'}</div>
    <div class="card"><h3>Matchen met de meeste straffen</h3>${cap('De matchen in de selectie met het hoogste aantal straffen. Klik voor het verslag.')}${top.sort((a, b) => b.k - a.k).slice(0, 8).map(x => matchRow(x.m, `<b>${x.k} straffen</b>${x.m.ref ? ` · ${esc(x.m.ref)}` : ''}`)).join('')}</div>
  </div>
  <div class="card"><h3>Per seizoen in detail</h3>${cap('Straffen per match naar soort, aandeel matchen zonder straf, aandeel voor de thuisploeg en powerplaygoals per bankstraf.')}${sTab.html}<p class="note">Zware bankstraf: 5 minuten tot juni 2022, daarna 2+2 minuten. Matchstraf per 100 matchen.</p></div>
  <div class="card"><h3>Strafcodes per seizoen</h3>${cap('Aandeel van de 10 meest voorkomende strafcodes in alle straffen van elk seizoen (laatste 10 seizoenen van de selectie). Zo zie je verschuivingen in wat er gefloten wordt, bv. na een nieuwe spelregeleditie.')}<div class="scroll"><table class="h2h"><thead><tr><th class="l">Code</th>${shownS.map(s => `<th>${esc(seasonName(s))}</th>`).join('')}</tr></thead><tbody>${codeRows}</tbody></table></div><p class="note">Naam volgens de meest recente editie in de selectie; zie Straffen → Spelregeledities voor de namen per editie.</p></div>`;
  sTab.bind(el); bindMatchRows(el);
};

function rulesCard(byReason, eds) {
  if (!RULES) return '';
  const used = [...byReason.keys()].filter(k => /^\d+$/.test(k)).sort((a, b) => b.length - a.length || a.localeCompare(b));
  const E = RULES.edities;
  const nameIn = (ed, code) => { let e = ed, k = 0; while (e && !(e.codes || {})[code] && e.erft_van && k++ < 5) e = E.find(x => x.editie === e.erft_van); return e && e.codes[code]; };
  const head = E.map(e => `<th class="l">${esc(e.editie)}<br><small class="muted">vanaf ${esc(dstr(toInt(e.geldig_vanaf)))}${e.status !== 'bevestigd' ? ' · *' : ''}</small></th>`).join('');
  const rows = used.map(code => { let prev = null; return `<tr><td class="l b">${esc(code)}</td>${E.map(e => { const c = nameIn(e, code); const txt = c ? `${esc(c[0])}${c[1] ? ` <span class="muted">${esc(c[1])}</span>` : ''}` : '<span class="muted">–</span>'; const changed = prev !== null && (c ? c[0] : '') !== prev; prev = c ? c[0] : ''; return `<td class="l"${changed ? ' style="background:var(--cov-bg,light-dark(#fdf6e3,#2a2414))"' : ''}>${txt}</td>`; }).join('')}</tr>`; }).join('');
  const chg = (RULES.wijzigingen || []).map(w => `<li><b>${esc(w.editie)}</b>: ${esc(w.tekst)}</li>`).join('');
  const per = [...eds].filter(([k]) => k).sort().map(([k, v]) => `${esc(k)}: ${v}`).join(' · ');
  return `<div class="card"><h3>Spelregeledities (IFF Rules of the Game) <small>strafcodes van het wedstrijdblad</small></h3>${cap('Welke naam en welk regelnummer elke strafcode had in elke editie van de IFF-spelregels, en wat er veranderde.')}
  ${per ? `<p class="muted" style="margin-top:0">Straffen in deze selectie per editie: ${per}</p>` : ''}
  <ul>${chg}</ul>
  <div class="scroll"><table><thead><tr><th class="l">Code</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
  <p class="note">Gekleurd = andere benaming dan in de vorige editie. Getal na de naam = regelnummer in die editie. * = codelijst nog niet bevestigd; tot dan worden de namen van de vorige editie gebruikt. Bronnen: IFF-wedstrijdbladen 2014 en 2018, wedstrijdblad 2024-25 (editie 2022), IFF Rules of the Game.</p></div>`;
}

// ---------- player profile
V.speler = async (el) => {
  const st = sortState.prof || (sortState.prof = { q: '', all: true });
  const search = `<div class="tools"><input type="search" id="pq" placeholder="Zoek een speler op naam…" value="${esc(st.q)}" aria-label="Zoek speler" autocomplete="off"><label class="muted"><input type="checkbox" id="pall" ${st.all ? 'checked' : ''}> Hele carrière (seizoen- en periodefilters negeren)</label></div><div id="pres"></div>`;
  if (!profileId) {
    el.innerHTML = search + '<div class="empty">Zoek een speler, of klik op een naam in Spelers, Keepers of Straffen.</div>';
    bindProfileSearch(el, st); return;
  }
  // load all seasons with detail for career
  if (st.all) { const my = renderSeq; msg('Carrière laden…'); await ensureSeasons(new Set(D.meta.evseasons)); if (my !== renderSeq) return; }
  const pid = profileId;
  const pool = st.all ? D.matches : filtered({ team: false });
  const mine = played(pool).filter(m => (D.lu.get(m.id) || []).some(l => l[2] === pid) || (D.ev.get(m.id) || []).some(e => e[5] === pid || e[6] === pid));
  // per season/series rows
  const groups = new Map();
  for (const m of mine) { const k = m.s + '|' + m.t; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
  const rows = [...groups].map(([k, arr]) => { const p = playerStats(arr, { teamFilter: false }).find(x => x.id === pid) || { gp: 0, g: 0, a: 0, pts: 0, pen: 0, pim: 0, ppg: 0, gk: 0, sv: 0, ga: 0 }; return { s: arr[0].s, t2: arr[0].t, season: seasonName(arr[0].s), series: serMap.get(arr[0].t)?.norm || '', team: p.team || '', ...p, ppm: p.gp ? p.pts / p.gp : 0 }; }).sort((a, b) => b.season.localeCompare(a.season) || a.series.localeCompare(b.series));
  const tot = playerStats(mine, { teamFilter: false }).find(x => x.id === pid) || { gp: 0, g: 0, a: 0, pts: 0, pen: 0, pim: 0, ppg: 0, shg: 0, gwg: 0, mvp: 0, gk: 0, gkAll: 0, sv: 0, ga: 0 };
  const isGk = (tot.gkAll || 0) > tot.gp / 2;
  // rank on points among all players of that season and series
  for (const r of rows) {
    const all = playerStats(D.matches.filter(m => m.s === r.s && m.t === r.t2), { teamFilter: false }).filter(p => p.pts || p.gp > p.gkAll);
    r.rank = 1 + all.filter(p => p.pts > r.pts).length; r.of = all.length;
  }
  const byP = new Map(), toP = new Map();
  for (const m of mine) for (const e of D.ev.get(m.id) || []) { if (e[1] !== 'G') continue; if (e[5] === pid && e[6]) byP.set(e[6], (byP.get(e[6]) || 0) + 1); if (e[6] === pid && e[5]) toP.set(e[5], (toP.get(e[5]) || 0) + 1); }
  const partners = (M, title, capt) => M.size ? `<h3 style="margin-top:16px">${title}</h3>${cap(capt)}${bars([...M].sort((a, b) => b[1] - a[1]).map(([p, v]) => ({ n: playerName(p), v })), { top: 6 })}` : '';
  // game log
  const log = [...mine].sort((a, b) => b.d - a.d).map(m => { const lu = (D.lu.get(m.id) || []).find(l => l[2] === pid); const ev = D.ev.get(m.id) || []; const evGoals = ev.some(e => e[1] === 'G'); const team = (lu && lu[1]) || (ev.find(e => (e[5] === pid || e[6] === pid) && e[4]) || [])[4] || 0; const g = evGoals ? ev.filter(e => e[1] === 'G' && e[5] === pid).length : (lu ? lu[4] : 0); const a = evGoals ? ev.filter(e => (e[1] === 'G' && e[6] === pid) || (e[1] === 'A' && e[5] === pid)).length : (lu ? lu[5] : 0); const pens = ev.filter(e => e[1] === 'P' && e[5] === pid); const my = team === m.h ? m.hs : m.as, op = team === m.h ? m.as : m.hs; return { m, team, opp: !team ? null : team === m.h ? m.a : m.h, res: !team ? '' : my > op ? 'W' : my < op ? 'L' : 'D', score: team ? `${my}-${op}` : `${m.hs}-${m.as}`, g, a, pim: pens.reduce((s, e) => s + penMin(e[8]), 0), sv: lu && lu[6] ? lu[7] : null, ga: lu && lu[6] ? lu[8] : null, mvp: lu && lu[9] }; });
  // goal timing
  const buck = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let gt = 0; const kinds = new Map();
  for (const m of mine) for (const e of D.ev.get(m.id) || []) { if (e[1] === 'G' && e[5] === pid && e[2] >= 1 && e[2] <= 3) { buck[e[2] - 1][Math.min(3, Math.floor(e[3] / 300))]++; gt++; } if (e[1] === 'P' && e[5] === pid) { const rn = offence(e[9], m.d); kinds.set(rn, (kinds.get(rn) || 0) + 1); } }
  const career = table('career', [
    { k: 'season', h: 'Seizoen', l: true, asc: true }, { k: 'series', h: 'Reeks', l: true, asc: true }, { k: 'team', h: 'Ploeg', l: true, asc: true },
    { k: 'gp', h: 'M' }, ...(isGk ? [{ k: 'sv', h: 'Redd.' }, { k: 'ga', h: 'Tegen' }, { k: 'svp', h: 'Redd. %', f: r => r.svp == null ? '–' : nl(r.svp * 100, 1) + '%' }] : [{ k: 'g', h: 'G' }, { k: 'a', h: 'A' }, { k: 'pts', h: 'Pnt', b: true }, { k: 'ppm', h: 'Pnt/M', f: r => nl(r.ppm, 2) }, { k: 'rank', h: 'Rang', title: 'Plaats op punten tussen alle spelers van die reeks in dat seizoen', asc: true, f: r => `${r.rank}/${r.of}` }]), { k: 'pim', h: 'PIM', v: r => D.penSeason.has(r.s) ? r.pim : null, f: r => D.penSeason.has(r.s) ? r.pim : '–' },
  ], rows, { key: 'season', limit: 60, stack: false });
  const glog = table('gamelog', [
    { k: 'd', h: 'Datum', l: true, v: r => r.m.d, f: r => dstr(r.m.d) }, { k: 'opp', h: 'Tegen', l: true, v: r => r.opp ? teamName(r.opp) : '', f: r => r.opp ? esc(teamName(r.opp)) : `<span class="muted">${esc(teamName(r.m.h))} – ${esc(teamName(r.m.a))}</span>` },
    { k: 'res', h: 'Uitslag', v: r => r.res, f: r => `${r.res ? resPill(r.res) : ''} ${esc(r.score)}` },
    ...(isGk ? [{ k: 'sv', h: 'Redd.' }, { k: 'ga', h: 'Tegen' }] : [{ k: 'g', h: 'G' }, { k: 'a', h: 'A' }]), { k: 'pim', h: 'PIM' },
    { k: 'mvp', h: 'MVP', f: r => r.mvp ? '★' : '' },
  ], log, { key: 'd', limit: 25, click: r => openMatch(r.m.id), stack: false });
  const name = playerName(pid);
  const chron = [...log].sort((x, y) => x.m.d - y.m.d);
  const best = k => chron.reduce((b, r) => (r[k] > (b ? b[k] : -1) ? r : b), null);
  for (const r of log) r.pts = (r.g || 0) + (r.a || 0);
  const bg = best('g'), bp = best('pts');
  let streak = 0, cur = 0; for (const r of chron) { if (r.pts > 0) { cur++; streak = Math.max(streak, cur); } else cur = 0; }
  const hat = log.filter(r => r.g >= 3).length;
  const lastN = n => { const x = chron.slice(-n); return x.length ? x.reduce((a, r) => a + r.pts, 0) / x.length : null; };
  // goals by the score at that moment (own team's point of view), matches with complete times only
  const byState = [0, 0, 0];
  for (const m of mine) { const tl = timeline(m); if (!tl) continue; for (const { e, h, a } of tl) if (e[1] === 'G' && e[5] === pid && e[4]) { const d = e[4] === m.h ? h - a : a - h; byState[d < 0 ? 0 : d === 0 ? 1 : 2]++; } }
  // opponents
  const opp = new Map(); for (const r of log) { if (!r.opp) continue; const k = teamName(r.opp); const o = opp.get(k) || (opp.set(k, { name: k, gp: 0, g: 0, a: 0, w: 0, d: 0, l: 0, sv: 0, ga: 0 }), opp.get(k)); o.gp++; o.g += r.g || 0; o.a += r.a || 0; if (r.res === 'W') o.w++; else if (r.res === 'D') o.d++; else if (r.res === 'L') o.l++; o.sv += r.sv || 0; o.ga += r.ga || 0; }
  const oppT = table('popp', [{ k: 'name', h: 'Tegenstander', l: true, asc: true }, { k: 'gp', h: 'M' }, ...(isGk ? [{ k: 'svp', h: 'Redd. %', v: r => (r.sv + r.ga) ? r.sv / (r.sv + r.ga) : null, f: r => (r.sv + r.ga) ? nl(r.sv / (r.sv + r.ga) * 100, 1) + '%' : '–' }] : [{ k: 'g', h: 'G' }, { k: 'a', h: 'A' }, { k: 'pts', h: 'Pnt', v: r => r.g + r.a, f: r => r.g + r.a }]), { k: 'w', h: 'W-G-V', v: r => r.w - r.l, f: r => `${r.w}-${r.d}-${r.l}` }], [...opp.values()], { key: 'gp', limit: 40, stack: false });
  const shut = log.filter(r => r.sv != null && r.sv > 0 && r.ga === 0).length;
  const rec = (lab, val, r) => `<div><span class="muted">${lab}</span><b>${val}</b>${r ? `<span class="muted">${dstr(r.m.d)} · ${esc(teamName(r.m.h))} – ${esc(teamName(r.m.a))}</span>` : ''}</div>`;
  const records = isGk
    ? `<div class="rec">${rec('Shutouts (0 tegengoals)', shut)}${rec('Vorm: redd. % laatste 5', (() => { const x = chron.filter(r => r.sv != null).slice(-5); const sv = x.reduce((a, r) => a + r.sv, 0), ga = x.reduce((a, r) => a + (r.ga || 0), 0); return sv + ga ? nl(sv / (sv + ga) * 100, 1) + '%' : '–'; })())}${rec('Matchen met reddingen', log.filter(r => r.sv != null).length)}</div>`
    : `<div class="rec">${bg && bg.g ? rec('Meeste goals in één match', bg.g, bg) : ''}${bp && bp.pts ? rec('Meeste punten in één match', bp.pts, bp) : ''}${rec('Hattricks (3+ goals)', hat)}${rec('Langste reeks met een punt', `${streak} matchen`)}${rec('Vorm: punten per match, laatste 5', nl(lastN(5), 2))}${rec('Laatste 10', nl(lastN(10), 2))}${rec('Beslissende goals', tot.gwg || 0)}</div>`;
  const stateHtml = !isGk && byState.some(Boolean) ? `<h3 style="margin-top:16px">Goals volgens stand</h3>${cap('Stand op het moment van de goal, vanuit de eigen ploeg (enkel matchen met volledige tijdstippen).')}${bars(['bij achterstand', 'bij gelijke stand', 'bij voorsprong'].map((n, i) => ({ n, v: byState[i] })))}` : '';
  const cmpIds = (st.cmp || []).filter(x => x !== pid);
  const cmpRows = [pid, ...cmpIds].map(id => { const all = played(D.matches); const p = playerStats(all.filter(m => (D.lu.get(m.id) || []).some(l => l[2] === id) || (D.ev.get(m.id) || []).some(e => e[5] === id || e[6] === id)), { teamFilter: false }).find(x => x.id === id) || { gp: 0, g: 0, a: 0, pts: 0, pim: 0, nseas: 0, sv: 0, ga: 0 }; return { id, name: playerName(id), ...p, ppm: p.gp ? p.pts / p.gp : 0 }; });
  const cmpHtml = `<div class="card"><h3>Vergelijken</h3>${cap('Zet andere spelers naast deze speler (hele carrière in de databank).')}<div class="tools"><input type="search" id="cq" placeholder="Voeg een speler toe…" aria-label="Speler toevoegen om te vergelijken" autocomplete="off"></div><div id="cres"></div>${cmpIds.length ? `<div class="scroll"><table><thead><tr><th class="l">Speler</th><th>M</th><th>Seiz.</th><th>G</th><th>A</th><th>Pnt</th><th>Pnt/M</th><th>PIM</th><th>Redd. %</th><th></th></tr></thead><tbody>${cmpRows.map(r => `<tr><td class="l">${esc(r.name)}</td><td>${r.gp}</td><td>${r.nseas || 0}</td><td>${r.g}</td><td>${r.a}</td><td><b>${r.pts}</b></td><td>${nl(r.ppm, 2)}</td><td>${r.pim}</td><td>${r.svp != null ? nl(r.svp * 100, 1) + '%' : '–'}</td><td>${r.id === pid ? '' : `<button class="btn" data-rm="${r.id}" aria-label="Verwijder uit vergelijking">×</button>`}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`;
  el.innerHTML = search + `<div class="card"><h2>${esc(name)}</h2><p class="muted" style="margin:-6px 0 12px">${esc([...new Set(rows.map(r => r.team).join(', ').split(', ').filter(Boolean))].join(' · '))} · ${st.all ? 'hele carrière in de databank' : 'binnen de gekozen filters'}</p>${covNote(mine, isGk ? ['sv', 'pen'] : ['pen', 'ev'])}
  <div class="kpis">${(isGk ? [[tot.gkAll, 'matchen in doel'], [tot.sv, 'reddingen'], [tot.ga, 'tegengoals'], [tot.svp == null ? '–' : nl(tot.svp * 100, 1) + '%', 'reddingspercentage']] : [[tot.gp, 'matchen'], [tot.g, 'goals'], [tot.a, 'assists'], [tot.pts, 'punten'], [nl(tot.gp ? tot.pts / tot.gp : 0, 2), 'punten per match'], [tot.ppg, 'powerplaygoals'], [tot.gwg, 'beslissende goals']]).concat([[tot.pim, 'strafminuten'], [tot.mvp, 'MVP-titels']]).map(([v, l]) => `<div class="kpi"><div class="num">${v}</div><div class="l">${l}</div></div>`).join('')}</div>
  <div class="prof"><div><h3>Per seizoen en reeks</h3>${cap(isGk ? 'Statistieken per seizoen en reeks waarin de speler meedeed.' : 'Statistieken per seizoen en reeks waarin de speler meedeed. Rang = plaats op punten tussen alle spelers van die reeks dat seizoen.')}${career.html}</div>
  <div>${gt ? `<h3>Wanneer scoort ${esc(name.split(' ').slice(-1)[0])}?</h3>${cap('Goals van deze speler per blok van 5 minuten in elke periode.')}${hist([0, 1, 2].map(p => ({ label: `${p + 1}e periode`, cells: buck[p].map((v, i) => ({ l: i < 3 ? `${p + 1}.${i * 5}` : `${p + 1}.15+`, v })) })))}<p class="note">${gt} goals met tijdstip.</p>` : ''}
  ${kinds.size ? `<h3 style="margin-top:16px">Straffen</h3>${cap('Straffen van deze speler per strafcode (IFF-benaming van de editie op de matchdatum).')}${bars([...kinds].sort((a, b) => b[1] - a[1]).map(([n, v]) => ({ n, v })))}` : ''}
  ${partners(byP, 'Assists gekregen van', 'Wie gaf de assist bij de goals van deze speler (enkel matchen met verslag).')}${partners(toP, 'Assists gegeven aan', 'Bij wiens goals deze speler de assist gaf.')}
  ${rows.length > 1 && !isGk ? `<h3 style="margin-top:16px">Punten per seizoen</h3>${cap('Goals (donker) en assists (licht) per seizoen en reeks.')}${bars([...rows].sort((a, b) => a.season.localeCompare(b.season)).map(r => ({ n: `${r.season} ${r.series}`, v: r.g, v2: r.a, r })), { fmt: (v, i) => `${i.r.g}+${i.r.a}` })}` : ''}</div></div></div>
  <div class="card"><h3>Records en vorm</h3>${cap('Persoonlijke records en vorm over de matchen hierboven.')}${records}${stateHtml}</div>
  <div class="card"><h3>Per tegenstander</h3>${cap('Prestaties tegen elke tegenstander.')}${oppT.html}</div>
  ${cmpHtml}
  <div class="card"><h3>Matchlog <small>klik voor het verslag</small></h3>${cap('Alle matchen van de speler, de meest recente eerst.')}${glog.html}</div>`;
  career.bind(el); glog.bind(el); oppT.bind(el); bindProfileSearch(el, st);
  { const cq = $('#cq', el), cres = $('#cres', el), idx = Object.entries(D.players).filter(([id]) => +id > 0);
    cq.oninput = () => { const t = cq.value.trim().toLowerCase(); if (t.length < 2) { cres.innerHTML = ''; return; } const hits = idx.filter(([, v]) => v[0].toLowerCase().includes(t)).slice(0, 10);
      cres.innerHTML = hits.map(([id, v]) => `<button class="btn" style="margin:3px" data-c="${esc(id)}">${esc(v[0])}</button>`).join('') || '<p class="muted">Geen speler gevonden.</p>';
      $$('[data-c]', cres).forEach(b => b.onclick = () => { st.cmp = [...new Set([...(st.cmp || []), +b.dataset.c])].slice(0, 4); render(); }); };
    $$('[data-rm]', el).forEach(b => b.onclick = () => { st.cmp = (st.cmp || []).filter(x => x !== +b.dataset.rm); render(); }); }
};
function bindProfileSearch(el, st) {
  const q = $('#pq', el), res = $('#pres', el);
  const idx = Object.entries(D.players);
  const run = () => { st.q = q.value; const t = q.value.trim().toLowerCase(); if (t.length < 2) { res.innerHTML = ''; return; }
    const hits = idx.filter(([, v]) => v[0].toLowerCase().includes(t)).slice(0, 12);
    res.innerHTML = hits.length ? `<div class="card" style="padding:6px">${hits.map(([id, v]) => `<button class="btn" style="margin:3px" data-p="${esc(id)}">${esc(v[0])}</button>`).join('')}</div>` : '<p class="muted">Geen speler gevonden.</p>';
    $$('[data-p]', res).forEach(b => b.onclick = () => { st.q = ''; openProfile(+b.dataset.p); }); };
  q.oninput = run; run();
  $('#pall', el).onchange = e => { st.all = e.target.checked; render(); };
}
function openProfile(id) { profileId = id; store.set('profile', id); if (location.hash !== '#speler') location.hash = 'speler'; else render(); }

// ---------- match dialog
function openMatch(id) {
  const m = D.matches.find(x => x.id === id); if (!m) return;
  const ev = (D.ev.get(id) || []).slice().sort(evOrder);
  const lu = D.lu.get(id) || [];
  const s = serMap.get(m.t); const p = m.per || [];
  const perTxt = m.pl && p.some(Boolean) ? [0, 1, 2].map(i => `${p[i] || 0}-${p[5 + i] || 0}`).join(', ') + (p[3] || p[8] ? `, vl. ${p[3]}-${p[8]}` : '') + (p[4] || p[9] ? `, strafsl. ${p[4]}-${p[9]}` : '') : '';
  const tm = sec => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  const PN = ['', '1e', '2e', '3e', 'vl.'];
  const TAG = { PP: 'powerplay', SH: 'ondertal', PS: 'strafslag', EN: 'leeg doel', WG: 'zonder keeper', DP: 'uitgestelde straf', ESH: 'gelijk ondertal', OG: 'eigen doel' };
  const timed = ev.some(e => (e[1] === 'G' || e[1] === 'O') && e[2] >= 1);
  let h = 0, a = 0;
  const items = ev.filter(e => e[1] !== 'K').map(e => {
    const known = !!e[4], home = e[4] === m.h; let txt = '';
    const sc = () => timed && known ? `<b>${h}-${a}</b> ` : '';
    if (e[1] === 'G') { if (known) home ? h++ : a++; txt = `${sc()}${esc(playerName(e[5]))}${e[6] ? ` <span class="muted">(${esc(playerName(e[6]))})</span>` : ''}${TAG[e[9]] ? `<span class="tag">${TAG[e[9]]}</span>` : ''}`; }
    else if (e[1] === 'O') { if (known) home ? a++ : h++; txt = `${sc()}eigen doelpunt`; }
    else if (e[1] === 'A') txt = `<span class="muted">assist</span> ${esc(playerName(e[5]))}`;
    else if (e[1] === 'P') { const ci = codeInfo(e[9], m.d); txt = `<span title="${esc(penTypeName(e[8], m.d))}${ci.rule ? ` · IFF rule ${esc(ci.rule)} (editie ${esc(ci.ed)})` : ''}">${esc(e[8])} – ${esc(offence(e[9], m.d))}</span> · ${esc(playerName(e[5]))}`; }
    else if (e[1] === 'T') txt = 'Time-out';
    else if (e[1] === 'M') txt = `Gemiste strafslag · ${esc(playerName(e[5]))}`;
    if (!known && e[1] !== 'T') txt += '<span class="tag">ploeg onbekend</span>';
    const eff = e[1] === 'O' ? !home : home;
    const t = e[2] || e[3] ? `${PN[e[2]] || ''} ${tm(e[3])}` : '';
    return `<li class="${eff || !known ? '' : 'away'}"><span class="t">${t}</span><span>${txt}</span></li>`;
  }).join('');
  // legacy reports (before 2013-14) have no times: show scorers and assists per team instead of a timeline
  const legacySummary = () => {
    const col = (side, title) => {
      const evs = ev.filter(e => side == null ? !e[4] : e[4] === side);
      const cnt = k => { const c = new Map(); evs.filter(e => e[1] === k && e[5]).forEach(e => c.set(e[5], (c.get(e[5]) || 0) + 1)); return [...c].sort((x, y) => y[1] - x[1]).map(([p, n]) => `${esc(playerName(p))}${n > 1 ? ` (${n})` : ''}`).join(', '); };
      const g = cnt('G'), a = cnt('A');
      return g || a ? `<div><h3>${esc(title)}</h3><p style="margin:0 0 4px"><b>Goals:</b> ${g || '–'}</p><p style="margin:0"><b>Assists:</b> ${a || '–'}</p></div>` : '';
    };
    return `<p class="note">Oud matchverslag: geen tijdstippen. De ploeg van een speler is afgeleid uit de matchen die hij speelde.</p><div class="grid2" style="margin-top:8px">${col(m.h, teamName(m.h))}${col(m.a, teamName(m.a))}${col(null, 'Ploeg onbekend')}</div>`;
  };
  const lineup = side => { const rows = lu.filter(l => side == null ? l[1] !== m.h && l[1] !== m.a : l[1] === side).sort((x, y) => y[6] - x[6] || (y[4] + y[5]) - (x[4] + x[5]) || x[3] - y[3]); return rows.length ? `<table><thead><tr><th class="l">#</th><th class="l">Speler</th><th>G</th><th>A</th></tr></thead><tbody>${rows.map(l => `<tr class="click" data-p="${esc(l[2])}"><td class="l">${esc(l[3] || '')}</td><td class="l">${esc(playerName(l[2]))}${l[6] ? ' <span class="tag">keeper</span>' : ''}${l[9] ? ' ★' : ''}</td><td>${l[6] ? `${l[7]} r.` : l[4] || ''}</td><td>${l[6] ? `${l[8]} t.` : l[5] || ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Geen opstelling.</p>'; };
  $('#dlg-c').innerHTML = `<p class="muted" style="margin:0 40px 6px 0">${esc(s?.norm || '')} · ${esc(seasonName(m.s))}${m.day ? ` · speeldag ${m.day}` : ''} · ${dstr(m.d)} ${esc(m.tm)}${D.meta.halls[m.hall] ? ` · ${esc(D.meta.halls[m.hall])}` : ''}</p>${refLine(m)}
  <h2 id="dlg-t" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">${esc(teamName(m.h))} <span class="num" style="font-size:40px">${m.pl && m.hs != null ? `${m.hs} – ${m.as}` : 'vs'}</span> ${esc(teamName(m.a))}</h2>
  ${perTxt ? `<p class="muted">Per periode: ${perTxt}</p>` : ''}
  ${matchExtras(m)}
  ${ffKind(m) === 'odd' ? `<div class="ffnote">⚠ <b>Onduidelijk forfait.</b> De federatie heeft deze match als forfait gemarkeerd (${esc(ffWho(m))}) en telt ze in haar klassement als ${m.ff === 3 ? 'verlies voor beide ploegen' : m.ff === 1 ? '0-5' : '5-0'}, maar de matchpagina toont de gespeelde score ${m.hs}-${m.as}. Mogelijk wordt dit nog aangepast. Persoonlijke statistieken tellen de gespeelde match mee.<br><span class="muted">Technisch: in de wedstrijddata van de federatie (de API achter floorballbelgium.be) staat bij match ${m.id} <code>${ffField(m)} = true</code> naast score ${m.hs}-${m.as}. Hun klassement past dat veld toe; de matchpagina toont het niet. Een reden staat er niet bij (het opmerkingenveld is leeg).</span></div>` : m.ff ? `<p class="muted">Forfait ${esc(ffWho(m))}${m.hs === 0 && m.as === 0 && m.ff !== 3 ? ` (telt als ${m.ff === 1 ? '0-5' : '5-0'})` : ''}.</p>` : ''}
  ${items && !timed ? legacySummary() : items ? `<h3>Verloop</h3><ul class="tl">${items}</ul>` : `<p class="muted">${m.pl ? 'Geen matchverslag beschikbaar.' : 'Deze match moet nog gespeeld worden.'}</p>`}
  ${lu.length ? `<div class="grid2" style="margin-top:16px"><div><h3>${esc(teamName(m.h))}</h3><div class="scroll">${lineup(m.h)}</div></div><div><h3>${esc(teamName(m.a))}</h3><div class="scroll">${lineup(m.a)}</div></div>${lu.some(l => l[1] !== m.h && l[1] !== m.a) ? `<div><h3>Ploeg onbekend</h3><div class="scroll">${lineup(null)}</div></div>` : ''}</div>` : ''}`;
  $$('#dlg-c tr[data-p]').forEach(tr => tr.onclick = () => { closeDlg(); openProfile(+tr.dataset.p); });
  bindMatchRows($('#dlg-c'));
  $('#dlg').classList.add('open'); $('#dlg-x').focus();
}
function matchExtras(m) {
  const out = [];
  const tl = m.pl ? timeline(m) : null;
  if (tl) {
    const L = periodLen(m.t), end = 3 * L + (tl.some(x => x.e[2] === 4) ? 600 : 0);
    const W = 640, H = 120, X = sec => 30 + sec / end * (W - 40), pts = [[0, 0]];
    let maxH = 0, maxA = 0, d = 0; const tin = { h: 0, d: 0, a: 0 }; let last = 0;
    const add = (at, nd) => { const dt = Math.max(0, Math.min(at, 3 * L) - last); tin[d > 0 ? 'h' : d < 0 ? 'a' : 'd'] += dt; last = Math.max(last, Math.min(at, 3 * L)); pts.push([at, d]); d = nd; pts.push([at, d]); maxH = Math.max(maxH, d); maxA = Math.max(maxA, -d); };
    const pens = [];
    for (const { e, h, a } of tl) { const at = (e[2] - 1) * L + Math.min(e[3], L); if (e[1] === 'G' || e[1] === 'O') { const home = (e[4] === m.h) !== (e[1] === 'O'); add(at, (h - a) + (home ? 1 : -1)); } if (e[1] === 'P') pens.push([at, e[4] === m.h]); }
    { const dt = Math.max(0, 3 * L - last); tin[d > 0 ? 'h' : d < 0 ? 'a' : 'd'] += dt; } pts.push([end, d]);
    const mx = Math.max(2, maxH, maxA), Y = v => H / 2 - v / mx * (H / 2 - 12);
    const path = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join('');
    const grid = [1, 2, 3].map(i => `<line x1="${X(i * L)}" x2="${X(i * L)}" y1="4" y2="${H - 4}" stroke="var(--line)"/>`).join('') + `<line x1="30" x2="${W - 10}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--line)"/>`;
    const pm = pens.map(([at, home]) => `<rect x="${X(at) - 1.5}" y="${home ? 2 : H - 9}" width="3" height="7" fill="var(--gold)"><title>Straf ${home ? esc(teamName(m.h)) : esc(teamName(m.a))}</title></rect>`).join('');
    const mins = s2 => Math.round(s2 / 60);
    out.push(`<h3>Scoreverloop</h3><svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="Scoreverloop: boven de lijn ${esc(teamName(m.h))} voor, onder de lijn ${esc(teamName(m.a))} voor">${grid}<path d="${path}" fill="none" stroke="var(--brand2)" stroke-width="2"/>${pm}<text x="2" y="14">${esc(teamName(m.h)).slice(0, 3)}</text><text x="2" y="${H - 4}">${esc(teamName(m.a)).slice(0, 3)}</text></svg>
    <p class="muted" style="margin:2px 0 10px">Lijn = doelpuntenverschil (boven: ${esc(teamName(m.h))} voor). Gele streepjes = straffen (boven thuisploeg, onder uitploeg). Grootste voorsprong: ${esc(teamName(m.h))} +${maxH}, ${esc(teamName(m.a))} +${maxA}. Tijd op voorsprong in de reguliere speeltijd: ${esc(teamName(m.h))} ${mins(tin.h)}′, gelijk ${mins(tin.d)}′, ${esc(teamName(m.a))} ${mins(tin.a)}′.</p>`);
  }
  // head-to-head (all seasons in the data)
  const hn = teamName(m.h), an = teamName(m.a);
  const prev = played(D.matches).filter(x => x.id !== m.id && ((teamName(x.h) === hn && teamName(x.a) === an) || (teamName(x.h) === an && teamName(x.a) === hn))).sort((a, b) => b.d - a.d);
  if (prev.length) {
    let w = 0, dr = 0, l = 0;
    for (const x of prev) { const r = resFor(x, teamName(x.h) === hn ? 0 : 1); r === 'W' ? w++ : r === 'D' ? dr++ : l++; }
    out.push(`<h3>Onderlinge duels</h3><p class="muted" style="margin:0 0 4px">${esc(hn)} tegen ${esc(an)}: ${prev.length} eerdere matchen, ${w}-${dr}-${l} (W-G-V).</p>${prev.slice(0, 5).map(x => matchRow(x)).join('')}`);
  }
  out.push(`<p style="margin:10px 0 0"><a href="https://www.floorballbelgium.be/en/match/${+m.id}" target="_blank" rel="noopener noreferrer">Officieel verslag op floorballbelgium.be ↗</a></p>`);
  return out.join('');
}
function downloadIcs(ms) {
  const z = n => String(n).padStart(2, '0'), ics = t => String(t).replace(/[\\;,]/g, c => '\\' + c).replace(/\n/g, ' ');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Belgian Floorball Stats//NL', 'CALSCALE:GREGORIAN'];
  for (const m of ms) {
    const [hh, mm] = (m.tm || '00:00').split(':').map(Number), dt = `${m.d}T${z(hh || 0)}${z(mm || 0)}00`;
    const endH = (hh || 0) + 2;
    lines.push('BEGIN:VEVENT', `UID:${m.id}@belgian-floorball-stats`, `DTSTAMP:${m.d}T000000Z`, `DTSTART;TZID=Europe/Brussels:${dt}`, `DTEND;TZID=Europe/Brussels:${m.d}T${z(Math.min(23, endH))}${z(mm || 0)}00`,
      `SUMMARY:${ics(teamName(m.h) + ' – ' + teamName(m.a))}`, `LOCATION:${ics(D.meta.halls[m.hall] || '')}`, `DESCRIPTION:${ics((serMap.get(m.t)?.norm || '') + ' · ' + seasonName(m.s))}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' })); a.download = 'floorball-kalender.ics';
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function closeDlg() { $('#dlg').classList.remove('open'); }
$('#dlg-x').onclick = closeDlg; $('#dlg').onclick = e => { if (e.target.id === 'dlg') closeDlg(); };

// ---------- referees: who refereed which matches (registered by the federation from 2013-14, not for every match)
function refStats(ms) {
  // expected penalties per match in the same season and series, to compare like with like
  const base = new Map();
  for (const m of played(D.matches)) { if (m.ff || !D.penSeason.has(m.s)) continue; const ev = D.ev.get(m.id); if (!ev || !ev.length) continue; const k = m.s + '|' + m.t; const b = base.get(k) || (base.set(k, { m: 0, p: 0 }), base.get(k)); b.m++; b.p += ev.filter(e => e[1] === 'P').length; }
  const R = new Map(), P = new Map(); let withRef = 0, n = 0;
  const mk = (map, k, init) => map.get(k) || (map.set(k, init()), map.get(k));
  for (const m of played(ms)) {
    if (m.ff) continue; n++;
    const ids = [...new Set(D.rf.get(m.id) || [])].filter(i => i > 0); if (!ids.length) continue; withRef++;
    const ev = D.ev.get(m.id); const reg = D.penSeason.has(m.s) && ev && ev.length;
    const pens = reg ? ev.filter(e => e[1] === 'P') : [];
    const b = base.get(m.s + '|' + m.t); const exp = reg && b && b.m ? b.p / b.m : null;
    const pim = pens.reduce((a, e) => a + penMin(e[8]), 0), home = pens.filter(e => e[4] === m.h).length;
    const sn = serMap.get(m.t)?.norm || '';
    const upd = o => { o.m++; o.seas.add(m.s); o.ser.set(sn, (o.ser.get(sn) || 0) + 1); o.ms.push(m); if (reg) { o.em++; o.p += pens.length; o.pim += pim; o.home += home; if (!pens.length) o.zero++; if (exp != null) o.exp += exp; } };
    for (const id of ids) { const o = mk(R, id, () => ({ id, name: playerName(id), m: 0, seas: new Set(), ser: new Map(), partners: new Map(), em: 0, p: 0, pim: 0, zero: 0, home: 0, exp: 0, ms: [] })); upd(o); for (const j of ids) if (j !== id) o.partners.set(j, (o.partners.get(j) || 0) + 1); }
    if (ids.length >= 2) { const [a, c] = [...ids].sort((x, y) => x - y); upd(mk(P, a + '-' + c, () => ({ a, b: c, name: `${playerName(a)} & ${playerName(c)}`, m: 0, seas: new Set(), ser: new Map(), em: 0, p: 0, pim: 0, zero: 0, home: 0, exp: 0, ms: [] }))); }
  }
  const fin = o => { o.pm = o.em ? o.p / o.em : null; o.rel = o.em && o.exp ? (o.p - o.exp) / o.exp : null; o.nseas = o.seas.size; o.levels = [...o.ser].sort((x, y) => y[1] - x[1]).map(x => x[0]); return o; };
  return { refs: [...R.values()].map(fin), duos: [...P.values()].map(fin), withRef, n };
}
const relTxt = r => r == null ? '–' : (r > 0 ? '+' : '') + nl(r * 100, 0) + '%';
const NUANCE = `<div class="nuance"><b>Zo lees je deze cijfers.</b> Het zijn statistieken van de matchen die een scheidsrechter of duo floot, geen beoordeling. Een straf wordt niet aan één van beide scheidsrechters toegeschreven. Veel of weinig straffen zegt niets over goed of slecht fluiten: reeks, ploegen, wedstrijdverloop en spelregeleditie spelen mee. Vergelijk daarom met <b>“t.o.v. reeks”</b>: het verschil met het gemiddelde aantal straffen in dezelfde reeksen en seizoenen. Kijk altijd naar het aantal matchen; er is bewust geen rangschikking van beste of slechtste scheidsrechters.</div>`;

// referee data still being filled in: which seasons of the selection are incomplete (counts would be too low)
const FIRST_REF_Y = 2013;  // the federation registers referees from 2013-14 on
const rfFetched = id => !!((D.cov.get(id) || 0) & 8);
function refGap(ms) {
  const per = new Map(); let old = 0;
  for (const m of played(ms)) { if (m.ff) continue; if (seasonYear(m.s) < FIRST_REF_Y) { old++; continue; } const o = per.get(m.s) || (per.set(m.s, { n: 0, f: 0 }), per.get(m.s)); o.n++; if (rfFetched(m.id)) o.f++; }
  const gap = [...per].filter(([, o]) => o.f < o.n).sort((a, b) => bySeason(b[0], a[0]));
  const oldTxt = old ? `<p class="note">De federatie registreert scheidsrechters pas vanaf 2013-14: de ${old} matchen van vroeger in deze selectie hebben er geen. Ook daarna ontbreken ze bij een klein deel van de matchen.</p>` : '';
  if (!gap.length) return oldTxt;
  const none = gap.filter(([, o]) => !o.f), part = gap.filter(([, o]) => o.f);
  return `<div class="ffnote">⚠ <b>Scheidsrechters zijn nog niet voor alle matchen opgehaald.</b> Aantallen per scheidsrechter zijn daardoor te laag. ${part.length ? `Deels: ${part.map(([s2, o]) => `${esc(seasonName(s2))} (${o.f}/${o.n})`).join(', ')}. ` : ''}${none.length ? `Nog niets: ${none.length === 1 ? esc(seasonName(none[0][0])) : `${esc(seasonName(none[none.length - 1][0]))} tot ${esc(seasonName(none[0][0]))}`}. ` : ''}Elke update van de site vult oudere matchen aan (meest recente eerst).</div>` + oldTxt;
}
V.scheidsrechters = async (el) => {
  const ms = filtered();
  const RS = refStats(ms);
  if (refId) return refProfile(el, refId, RS, ms);
  const st = sortState.refFilter || (sortState.refFilter = { min: 5, q: '' });  // not "refs": that is the state of the table with id "refs"
  const q = st.q.trim().toLowerCase();
  const refs = RS.refs.filter(r => r.m >= st.min && (!q || r.name.toLowerCase().includes(q)));
  const duos = RS.duos.filter(r => r.m >= Math.max(3, Math.min(st.min, 10)) && (!q || r.name.toLowerCase().includes(q)));
  const cols = [
    { k: 'name', h: 'Scheidsrechter', l: true, asc: true }, { k: 'm', h: 'M', title: 'Gefloten matchen in de selectie' }, { k: 'nseas', h: 'Seiz.' },
    { k: 'levels', h: 'Reeksen', l: true, v: r => r.levels.join(', '), f: r => esc(r.levels.slice(0, 3).join(', ') + (r.levels.length > 3 ? ' …' : '')) },
    { k: 'pn', h: 'Partners', title: 'Aantal verschillende scheidsrechterspartners', v: r => r.partners ? r.partners.size : 0, f: r => r.partners ? r.partners.size : '' },
    { k: 'pm', h: 'Straffen/M', title: 'Gemiddeld aantal straffen per match (matchen met strafregistratie)', f: r => nl(r.pm, 2) },
    { k: 'rel', h: 't.o.v. reeks', title: 'Verschil met het gemiddelde aantal straffen per match in dezelfde reeksen en seizoenen', f: r => relTxt(r.rel) },
    { k: 'pimm', h: 'Strafmin/M', v: r => r.em ? r.pim / r.em : null, f: r => r.em ? nl(r.pim / r.em, 1) : '–' },
    { k: 'zero', h: 'Zonder straf', v: r => r.em ? r.zero / r.em : null, f: r => pct(r.zero, r.em) },
    { k: 'home', h: 'Thuis', title: 'Aandeel van de straffen voor de thuisploeg', v: r => r.p ? r.home / r.p : null, f: r => pct(r.home, r.p) },
  ];
  const t = table('refs', cols, refs, { key: 'm', limit: 50, click: r => { refId = r.id; render(); } });
  const td = table('duos', cols.filter(c => c.k !== 'pn').map(c => c.k === 'name' ? { ...c, h: 'Duo' } : c), duos, { key: 'm', limit: 30 });
  const perSeason = new Map(); for (const m of played(ms)) { if (m.ff) continue; const ids = (D.rf.get(m.id) || []).filter(i => i > 0); if (!ids.length) continue; const x = perSeason.get(m.s) || (perSeason.set(m.s, new Set()), perSeason.get(m.s)); ids.forEach(i => x.add(i)); }
  el.innerHTML = covNote(ms, ['pen']) + NUANCE + `<div class="kpis">
    <div class="kpi"><div class="num">${RS.refs.length}</div><div class="l">scheidsrechters in de selectie</div></div>
    <div class="kpi"><div class="num">${RS.withRef}/${RS.n}</div><div class="l">matchen met geregistreerde scheidsrechters</div></div>
    <div class="kpi"><div class="num">${RS.duos.length}</div><div class="l">verschillende duo's</div></div></div>
    ${refGap(ms)}
    <div class="tools"><input type="search" id="rq" placeholder="Zoek scheidsrechter…" value="${esc(st.q)}" aria-label="Zoek scheidsrechter"><label class="muted" for="rmin">Minimum matchen</label><select id="rmin">${[1, 5, 10, 25, 50].map(v => `<option ${v === st.min ? 'selected' : ''}>${v}</option>`).join('')}</select><span class="muted">Klik op een naam voor het profiel.</span></div>
    <div class="card"><h3>Scheidsrechters</h3>${cap('Alle scheidsrechters met minstens het gekozen aantal matchen in de selectie.')}${t.html}</div>
    <div class="grid2"><div class="card"><h3>Duo's</h3>${cap('Scheidsrechters die samen floten, met minstens 3 (of het gekozen minimum, max. 10) matchen.')}${td.html}</div>
    <div class="card"><h3>Actieve scheidsrechters per seizoen</h3>${cap('Aantal verschillende scheidsrechters per seizoen in de selectie.')}${bars([...perSeason].sort((a, b) => bySeason(a[0], b[0])).map(([s2, x]) => ({ n: seasonName(s2), v: x.size })), { top: 99 })}</div></div>`;
  t.bind(el); td.bind(el); bindMatchRows(el);
  $('#rmin').onchange = e => { st.min = +e.target.value; render(); };
  $('#rq').oninput = e => { st.q = e.target.value; clearTimeout(st.t); st.t = setTimeout(() => { render(); requestAnimationFrame(() => { const i = $('#rq'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 250); };
};
function refProfile(el, id, RS, ms) {
  const o = RS.refs.find(r => r.id === id);
  const back = '<p><a href="#scheidsrechters" id="rback">← alle scheidsrechters</a></p>';
  if (!o) { el.innerHTML = back + '<div class="empty">Deze scheidsrechter floot geen matchen in de huidige selectie. Verruim de filters (bv. alle seizoenen).</div>'; $('#rback').onclick = e => { e.preventDefault(); refId = null; render(); }; return; }
  const mine = o.ms;
  const reg = mine.filter(m => D.penSeason.has(m.s) && (D.ev.get(m.id) || []).length);
  // per season vs. the average of the same season and series
  const RSs = new Map(); for (const m of mine) { const x = RSs.get(m.s) || (RSs.set(m.s, []), RSs.get(m.s)); x.push(m); }
  const rows = [...RSs].map(([s2, arr]) => { const r = refStats(arr).refs.find(x => x.id === id); return { s: s2, season: seasonName(s2), m: arr.length, levels: r.levels.join(', '), pm: r.pm, rel: r.rel, zero: r.em ? r.zero / r.em : null }; });
  const t = table('refseas', [{ k: 'season', h: 'Seizoen', l: true, v: r => seasonYear(r.s) }, { k: 'm', h: 'M' }, { k: 'levels', h: 'Reeksen', l: true }, { k: 'pm', h: 'Straffen/M', f: r => nl(r.pm, 2) }, { k: 'rel', h: 't.o.v. reeks', f: r => relTxt(r.rel), title: 'Verschil met het gemiddelde in dezelfde reeksen en dat seizoen' }, { k: 'zero', h: 'Zonder straf', f: r => r.zero == null ? '–' : nl(r.zero * 100, 0) + '%' }], rows, { key: 'season', limit: 40, stack: false });
  const codes = new Map(), buck = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let lastD = 0;
  for (const m of reg) { lastD = Math.max(lastD, m.d); for (const e of D.ev.get(m.id)) if (e[1] === 'P') { const c = offence(e[9], m.d); codes.set(c, (codes.get(c) || 0) + 1); if (e[2] >= 1 && e[2] <= 3) buck[e[2] - 1][Math.min(3, Math.floor(e[3] / 300))]++; } }
  const stt = stateStats(reg, null);
  el.innerHTML = back + refGap(ms) + NUANCE + `<div class="card"><h2>${esc(o.name)}</h2><p class="muted" style="margin:-6px 0 12px">Scheidsrechter · ${o.nseas} seizoen(en) in de selectie · ${esc(o.levels.join(', '))}</p>
  <div class="kpis"><div class="kpi"><div class="num">${o.m}</div><div class="l">gefloten matchen</div></div><div class="kpi"><div class="num">${o.partners.size}</div><div class="l">verschillende partners</div></div>
  <div class="kpi"><div class="num">${nl(o.pm, 2)}</div><div class="l">straffen per match (${o.em} matchen met registratie)</div></div><div class="kpi"><div class="num">${relTxt(o.rel)}</div><div class="l">t.o.v. het gemiddelde in dezelfde reeksen</div></div>
  <div class="kpi"><div class="num">${pct(o.zero, o.em)}</div><div class="l">matchen zonder straf</div></div><div class="kpi"><div class="num">${pct(o.home, o.p)}</div><div class="l">van de straffen voor de thuisploeg</div></div></div></div>
  <div class="card"><h3>Per seizoen</h3>${cap('Matchen en straffen per seizoen, vergeleken met het gemiddelde van dezelfde reeksen in dat seizoen.')}${t.html}</div>
  <div class="grid2">
    <div class="card"><h3>Reeksen</h3>${cap('Aantal gefloten matchen per reeks.')}${bars(o.levels.map(l => ({ n: l, v: o.ser.get(l) })))}</div>
    <div class="card"><h3>Partners</h3>${cap('Met wie deze scheidsrechter het vaakst floot.')}${bars([...o.partners].sort((a, b) => b[1] - a[1]).map(([p2, v]) => ({ n: playerName(p2), v })), { top: 10 })}</div>
    <div class="card"><h3>Strafcodes</h3>${cap('Straffen in de matchen die deze scheidsrechter floot, per strafcode.')}${codes.size ? bars([...codes].sort((a, b) => b[1] - a[1]).map(([n2, v]) => ({ n: n2, v })), { top: 10 }) : '<p class="muted">Geen straffen geregistreerd.</p>'}</div>
    <div class="card"><h3>Straffen per periode</h3>${cap('Straffen per blok van 5 minuten in elke periode.')}${hist([0, 1, 2].map(pi => ({ label: `${pi + 1}e periode`, cells: buck[pi].map((v, i) => ({ l: i < 3 ? `${pi + 1}.${i * 5}` : `${pi + 1}.15+`, v })) })))}</div>
    <div class="card"><h3>Straffen naar stand</h3>${cap('Straffen per 60 minuten speeltijd, naargelang de bestrafte ploeg voor of achter stond.')}${stt.n ? bars(STATES.map((l, i) => ({ n: l, v: stt.time[i] ? stt.pen[i] / (stt.time[i] / 3600) : 0, sub: `${stt.pen[i]} straffen` })), { fmt: v => nl(v, 2) + '/60′' }) : '<p class="muted">Geen matchen met volledige tijdstippen.</p>'}</div>
    <div class="card"><h3>Gefloten matchen</h3>${cap('De meest recente matchen. Klik voor het verslag.')}${[...mine].sort((a, b) => b.d - a.d).slice(0, 15).map(m => matchRow(m)).join('')}${mine.length > 15 ? `<details class="more"><summary>Toon alle ${mine.length}</summary>${[...mine].sort((a, b) => b.d - a.d).slice(15).map(m => matchRow(m)).join('')}</details>` : ''}</div>
  </div>`;
  t.bind(el); bindMatchRows(el);
  $('#rback').onclick = e => { e.preventDefault(); refId = null; render(); };
}

// ---------- history: long-term trends, champions and records (all seasons; level/series/phase filters apply)
function lineChart(pts, { fmt = v => nl(v, 1), note = '', marks = [] } = {}) {
  const ok = pts.filter(p => p.y != null && isFinite(p.y)); if (ok.length < 2) return '<p class="muted">Te weinig seizoenen met gegevens.</p>';
  const W = 320, H = 130, L = 36, Rm = 8, T = 10, B = 22;
  const ys = ok.map(p => p.y), lo = Math.min(0, ...ys), hi = Math.max(...ys) || 1;
  const X = i => L + i / (pts.length - 1) * (W - L - Rm), Y = v => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const segs = []; let cur = [];
  pts.forEach((p, i) => { if (p.y == null || !isFinite(p.y)) { if (cur.length) segs.push(cur); cur = []; } else cur.push(`${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`); }); if (cur.length) segs.push(cur);
  const mk = marks.map(m2 => { const i = pts.findIndex(p => p.x === m2.x); return i < 0 ? '' : `<line x1="${X(i)}" x2="${X(i)}" y1="${T}" y2="${H - B}" stroke="var(--gold)" stroke-dasharray="3 3"><title>${esc(m2.t)}</title></line>`; }).join('');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(pts.map(p => p.x + ': ' + (p.y == null ? 'geen gegevens' : fmt(p.y))).join('; '))}">
    <line x1="${L}" x2="${W - Rm}" y1="${Y(lo)}" y2="${Y(lo)}" stroke="var(--line)"/>${mk}
    ${segs.map(sg => `<polyline points="${sg.join(' ')}" fill="none" stroke="var(--brand2)" stroke-width="2"/>`).join('')}
    ${pts.map((p, i) => p.y == null || !isFinite(p.y) ? '' : `<circle cx="${X(i)}" cy="${Y(p.y)}" r="3" fill="var(--brand2)"><title>${esc(p.x)}: ${esc(fmt(p.y))}</title></circle>`).join('')}
    <text x="${L - 4}" y="${Y(hi) + 4}" text-anchor="end">${esc(fmt(hi))}</text><text x="${L - 4}" y="${Y(lo) + 4}" text-anchor="end">${esc(fmt(lo))}</text>
    <text x="${L}" y="${H - 6}">${esc(pts[0].x)}</text><text x="${W - Rm}" y="${H - 6}" text-anchor="end">${esc(pts[pts.length - 1].x)}</text></svg>${note ? `<p class="muted" style="margin:2px 0 0;font-size:12px">${note}</p>` : ''}`;
}
// per-season aggregates of a set of played matches; key(m) splits them (e.g. per series), '' = one group
function seasonAgg(pm, key = () => '') {
  const G = new Map();
  const get = (k, s2) => { if (!G.has(k)) G.set(k, new Map()); const M = G.get(k); if (!M.has(s2)) M.set(s2, { clubs: new Set(), teams: new Set(), pl: new Set(), refs: new Set(), n: 0, nf: 0, goals: 0, close: 0, big: 0, ff: 0, pen: 0, penm: 0, hw: 0, dr: 0, mg: 0, gev: 0, ast: 0, pp: 0, codes: 0, lun: 0, lus: 0, tpts: new Map() }); return M.get(s2); };
  for (const m of pm) {
    const k = key(m); if (k == null) continue;
    const o = get(k, m.s); o.n++;
    for (const t of [m.h, m.a]) { o.teams.add(teamName(t)); const c = clubOfTeam(t); if (c) o.clubs.add(c); }
    for (const i of D.rf.get(m.id) || []) if (i > 0) o.refs.add(i);
    const lu = D.lu.get(m.id) || []; for (const l of lu) if (l[2] > 0) o.pl.add(l[2]);
    if (m.ff) { o.ff++; continue; }
    o.nf++; o.goals += m.hs + m.as; const d = Math.abs(m.hs - m.as); o.mg += d; if (d <= 1) o.close++; if (d >= 5) o.big++;
    if (m.hs > m.as) o.hw++; else if (m.hs === m.as) o.dr++;
    if (lu.length) { const per = new Map(); for (const l of lu) per.set(l[1], (per.get(l[1]) || 0) + 1); for (const v of per.values()) { o.lun++; o.lus += v; } }
    const ev = D.ev.get(m.id);
    if (ev && ev.length) {
      if (D.penSeason.has(m.s)) { o.penm++; o.pen += ev.filter(e => e[1] === 'P').length; }
      for (const e of ev) { if (e[1] === 'G') { o.gev++; if (e[6]) o.ast++; if (e[9]) o.codes++; if (hasCode(e[9], 'PP')) o.pp++; } else if (e[1] === 'A') o.ast++; }
    }
    for (const [t, side] of [[m.h, 0], [m.a, 1]]) { const tk = teamName(t); const x = o.tpts.get(tk) || (o.tpts.set(tk, { gp: 0, p: 0 }), o.tpts.get(tk)); x.gp++; const r = resFor(m, side); x.p += r === 'W' ? 2 : r === 'D' ? 1 : 0; }
  }
  return G;
}
const balanceOf = o => { const xs = [...o.tpts.values()].filter(x => x.gp >= 5).map(x => x.p / (2 * x.gp)); if (xs.length < 3) return null; const mu = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - mu) ** 2, 0) / xs.length) * 100; };
// key figures per season: [id, title, value(o), options]; null = not measurable that season (no zero)
const TREND = [
  ['goals', 'Goals per match', o => o.nf ? o.goals / o.nf : null, {}],
  ['straf', 'Straffen per match', o => o.penm ? o.pen / o.penm : null, { note: 'Straffen staan pas in de verslagen vanaf 2013-14: daarvoor geen waarde, geen nul.' }],
  ['marge', 'Gemiddeld doelpuntenverschil', o => o.nf ? o.mg / o.nf : null, { note: 'Gemiddeld verschil tussen winnaar en verliezer; hoger = meer eenzijdige matchen.' }],
  ['nipt', 'Nipte matchen (≤ 1 goal) %', o => o.nf ? o.close / o.nf * 100 : null, { fmt: v => nl(v, 0) + '%' }],
  ['ruim', 'Ruime uitslagen (≥ 5 goals) %', o => o.nf ? o.big / o.nf * 100 : null, { fmt: v => nl(v, 0) + '%' }],
  ['thuis', 'Thuiswinst %', o => o.nf ? o.hw / o.nf * 100 : null, { fmt: v => nl(v, 0) + '%', note: 'Aandeel matchen gewonnen door de thuisploeg (gelijke spelen tellen niet als thuiswinst).' }],
  ['gelijk', 'Gelijke spelen %', o => o.nf ? o.dr / o.nf * 100 : null, { fmt: v => nl(v, 0) + '%' }],
  ['assist', 'Goals met assist %', o => o.gev >= 20 ? o.ast / o.gev * 100 : null, { fmt: v => nl(v, 0) + '%', note: 'Enkel seizoenen met doelpuntenverslagen; vroege verslagen registreren minder assists.' }],
  ['pp', 'Powerplaygoals %', o => o.codes >= 10 && o.gev >= 20 ? o.pp / o.gev * 100 : null, { fmt: v => nl(v, 1) + '%', note: 'Aandeel goals in powerplay; enkel seizoenen waarin goals een code (PP, SH, PS) krijgen.' }],
  ['balans', 'Competitieve balans', o => balanceOf(o), { note: 'Spreiding (standaardafwijking) van het puntenpercentage van de ploegen; lager = evenwichtiger. Het meest zinvol per reeks.' }],
  ['ploegen', 'Ploegen', o => o.teams.size, { fmt: v => nl(v, 0) }],
  ['spelers', 'Spelers per ploeg per match', o => o.lun && o.lus / o.lun >= 6 ? o.lus / o.lun : null, { note: 'Gemiddelde grootte van de opstelling. Vóór 2013-14 bevatten opstellingen enkel spelers met punten: daar geen waarde.' }],
];
// several series in one chart: one fixed colour per series (never by rank), legend + label at the end of each line
const CMP = [['D1', 'var(--c1)'], ['D2', 'var(--c2)'], ['D3', 'var(--c3)'], ['D4', 'var(--c4)'], ['Dames', 'var(--c5)']];
const cmpKey = m => { const n = serMap.get(m.t)?.norm || ''; if (n === 'Women') return 'Dames'; const k = levelOf(n); return k ? 'D' + k : null; };
function multiLine(xs, lines, { fmt = v => nl(v, 1) } = {}) {
  const ok = lines.flatMap(l => l.pts.filter(v => v != null && isFinite(v))); if (ok.length < 2) return '<p class="muted">Te weinig gegevens.</p>';
  const W = 640, H = 220, L = 40, Rm = 52, T = 10, B = 24, lo = Math.min(0, ...ok), hi = Math.max(...ok) || 1;
  const X = i => L + (xs.length > 1 ? i / (xs.length - 1) : 0.5) * (W - L - Rm), Y = v => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi];
  let out = `<svg class="spark multi" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(lines.map(l => l.name).join(', '))} per seizoen">`;
  out += ticks.map(v => `<line x1="${L}" x2="${W - Rm}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${Y(v) + 4}" text-anchor="end">${esc(fmt(v))}</text>`).join('');
  out += `<text x="${L}" y="${H - 6}">${esc(xs[0])}</text><text x="${W - Rm}" y="${H - 6}" text-anchor="end">${esc(xs[xs.length - 1])}</text>`;
  const ends = [];
  for (const l of lines) {
    const segs = []; let cur = [];
    l.pts.forEach((v, i) => { if (v == null || !isFinite(v)) { if (cur.length) segs.push(cur); cur = []; } else cur.push([X(i), Y(v)]); }); if (cur.length) segs.push(cur);
    out += segs.map(sg => sg.length > 1 ? `<polyline points="${sg.map(p => p.map(q => q.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${l.color}" stroke-width="2"/>` : '').join('');
    out += l.pts.map((v, i) => v == null || !isFinite(v) ? '' : `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3.5" fill="${l.color}" stroke="var(--panel)" stroke-width="1.5"><title>${esc(l.name)} ${esc(xs[i])}: ${esc(fmt(v))}</title></circle>`).join('');
    const li = l.pts.map((v, i) => v == null || !isFinite(v) ? -1 : i).filter(i => i >= 0).pop();
    if (li != null) ends.push({ y: Y(l.pts[li]), x: X(li), name: l.name });
  }
  ends.sort((a, b) => a.y - b.y); for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 12) ends[i].y = ends[i - 1].y + 12;  // labels never overlap
  out += ends.map(e => `<text x="${e.x + 6}" y="${e.y + 4}" class="lbl">${esc(e.name)}</text>`).join('');
  return out + '</svg>' + `<p class="legend">${lines.map(l => `<span><i style="background:${l.color}"></i>${esc(l.name)}</span>`).join('')}</p>`;
}
V.historiek = async (el) => {
  const hm = D.matches.filter(m => matchOk(m, { team: false, season: false }));
  const pm = played(hm);
  const seasons = [...new Set(hm.map(m => m.s))].sort(bySeason);
  const S = seasonAgg(pm).get('') || new Map();
  const P = f => seasons.map(s2 => ({ x: seasonName(s2), y: S.get(s2) ? f(S.get(s2), s2) : null }));
  const refMarks = [{ x: '2013-14', t: 'Straffen worden geregistreerd vanaf 2013-14' }];
  const charts = [
    ['Clubs', P(o => o.clubs.size), { fmt: v => nl(v, 0) }],
    ['Spelers in opstellingen', P(o => o.pl.size || null), { fmt: v => nl(v, 0), note: 'Enkel spelers in een opstelling; oude seizoenen hebben minder opstellingen.' }],
    ['Scheidsrechters', P(o => o.refs.size || null), { fmt: v => nl(v, 0), note: 'Seizoenen zonder waarde: scheidsrechters (nog) niet in de data.' }],
    ['Forfaits', P(o => o.ff), { fmt: v => nl(v, 0) }],
    ...TREND.map(([id, t2, f, o]) => [t2, P(f), id === 'straf' ? { ...o, marks: refMarks } : o]),
  ];
  // series compared: same key figure, one line per division (all seasons; the phase filter applies, the series filter not)
  const cm = played(D.matches.filter(m => m.fase !== 'beker' && (!F.fases.size || F.fases.has(m.fase))));
  const CG = seasonAgg(cm, cmpKey), cSeasons = [...new Set(cm.map(m => m.s))].sort(bySeason);
  const metric = TREND.find(x => x[0] === sortState.cmpm) || TREND[0];
  const cmpLines = CMP.filter(([k]) => CG.has(k)).map(([k, color]) => ({ name: k, color, pts: cSeasons.map(s2 => { const o = CG.get(k).get(s2); return o ? metric[2](o) : null; }) }));
  const cmpTbl = `<details class="cov info"><summary>Toon als tabel</summary><div class="scroll"><table><thead><tr><th class="l">Seizoen</th>${cmpLines.map(l => `<th>${esc(l.name)}</th>`).join('')}</tr></thead><tbody>${cSeasons.map((s2, i) => `<tr><td class="l">${esc(seasonName(s2))}</td>${cmpLines.map(l => `<td>${l.pts[i] == null ? '–' : esc((metric[3].fmt || (v => nl(v, 1)))(l.pts[i]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
  const cmpCard = `<div class="card"><h3>Reeksen vergelijken</h3>${cap('Eén kerncijfer per seizoen, met een lijn per reeks (D1 tot D4 en dames). Zo zie je of een evolutie in heel het Belgische floorball speelt of in één reeks. Reeksen met weinig matchen (bv. de eerste damesseizoenen) schommelen sterker. De reeksfilter geldt hier niet, de fasefilter wel.')}
    <div class="tools"><label class="muted" for="cmpm">Kerncijfer</label><select id="cmpm">${TREND.map(([id, t2]) => `<option value="${id}">${esc(t2)}</option>`).join('')}</select></div>
    ${multiLine(cSeasons.map(seasonName), cmpLines, { fmt: metric[3].fmt || (v => nl(v, 1)) })}${metric[3].note ? `<p class="muted" style="margin:2px 0 0;font-size:12px">${metric[3].note}</p>` : ''}${cmpTbl}</div>`;
  // champions: per season and series (senior and women series): winner of the last title play-off match, otherwise 1st of the official standings
  const champ = [];
  const serSel = F.series.size ? [...F.series] : ['Adults D1', 'Adults', 'Women'];
  for (const s2 of seasons) for (const sn of serSel) {
    const sm = pm.filter(m => m.s === s2 && serMap.get(m.t)?.norm === sn); if (!sm.length) continue;
    const P = [...new Set(sm.map(m => m.t))].map(prizes).find(x => x && x[1] != null);
    if (P) { champ.push({ s: s2, season: seasonName(s2), ser: sn, who: teamName(P[1]), r2: P[2] != null ? teamName(P[2]) : '', r3: P[3] != null ? teamName(P[3]) : '', sc: P.S.map(playerName).join(', '), how: 'officieel (federatie)' }); continue; }
    const po = sm.filter(m => m.fase === 'playoffs' && !m.ff);
    let who = '', how = '';
    if (po.length) {
      const lastDay = Math.max(...po.map(m => m.d)); const wins = new Map(); po.forEach(m => { const r = resFor(m, 0); const w = r === 'W' ? m.h : r === 'L' ? m.a : null; if (w) wins.set(teamName(w), (wins.get(teamName(w)) || 0) + 1); });
      const fin = po.filter(m => m.d === lastDay).sort((a, b) => ((wins.get(teamName(b.h)) || 0) + (wins.get(teamName(b.a)) || 0)) - ((wins.get(teamName(a.h)) || 0) + (wins.get(teamName(a.a)) || 0)))[0];
      const r = resFor(fin, 0); if (r !== 'D') { who = teamName(r === 'W' ? fin.h : fin.a); how = `play-offs: ${teamName(fin.h)} – ${teamName(fin.a)} ${fin.hs}-${fin.as} (${dstr(fin.d)})`; }
    }
    if (!who) { const reg = sm.filter(m => m.fase === 'regulier'); const pool = reg.length ? reg : sm.filter(m => m.fase !== 'beker' && m.fase !== 'promdeg'); const byR = new Map(); pool.forEach(m => byR.set(m.r, (byR.get(m.r) || 0) + 1)); const rid = [...byR].sort((a, b) => b[1] - a[1])[0]?.[0]; if (rid != null) { const rm = D.matches.filter(m => m.r === rid); const tab = officialSort(teamTable(rm, false), rm); if (tab.length) { who = tab[0].name; const open = rm.some(m => !m.pl), curS = D.meta.seasons.find(x => x.cur)?.id === s2; how = `1e in het klassement (${tab[0].pts} pnt)${open ? (curS ? ' – seizoen nog bezig' : ' – seizoen niet volledig afgewerkt') : ''}${!po.length && sm.some(m => m.fase === 'playoffs') ? '' : ''}`; } } }
    if (who) champ.push({ s: s2, season: seasonName(s2), ser: sn, who, r2: '', r3: '', sc: '', how: 'afgeleid: ' + how });
  }
  const ct = table('champ', [{ k: 'season', h: 'Seizoen', l: true, v: r => seasonYear(r.s) }, { k: 'ser', h: 'Reeks', l: true }, { k: 'who', h: 'Kampioen', l: true, b: true },
    { k: 'r2', h: 'Tweede', l: true }, { k: 'r3', h: 'Derde', l: true }, { k: 'sc', h: 'Topschutter', l: true }, { k: 'how', h: 'Bron', l: true }], champ, { key: 'season', limit: 60, stack: false });
  const titles = new Map(); for (const c of champ) titles.set(c.who, (titles.get(c.who) || 0) + 1);
  // records
  const nf = pm.filter(m => !m.ff);
  const bigW = [...nf].sort((a, b) => Math.abs(b.hs - b.as) - Math.abs(a.hs - a.as))[0], most = [...nf].sort((a, b) => (b.hs + b.as) - (a.hs + a.as))[0];
  let pg = null; for (const m of nf) for (const l of D.lu.get(m.id) || []) if (l[2] > 0 && (!pg || l[4] > pg.g)) pg = { g: l[4], id: l[2], m };
  const ps = playerStats(pm, { teamFilter: false }).filter(p => p.id > 0);
  const allTime = [...ps].sort((a, b) => b.pts - a.pts || b.g - a.g).slice(0, 15);
  const clubSeasons = new Map(); for (const [s2, o] of S) for (const c of o.clubs) clubSeasons.set(c, (clubSeasons.get(c) || 0) + 1);
  const rec = (lab, val, m) => `<div><span class="muted">${lab}</span><b>${val}</b>${m ? `<span class="muted">${dstr(m.d)} · ${esc(teamName(m.h))} – ${esc(teamName(m.a))}</span>` : ''}</div>`;
  el.innerHTML = `<p class="note">Historiek over <b>alle seizoenen</b> in de databank; de filters Niveau, Reeks en Fase gelden wel, de seizoen- en periodefilter niet. Een sprong in een lijn kan ook een registratiewijziging zijn (bv. straffen pas vanaf 2013-14, scheidsrechters stapsgewijs aangevuld) en niet altijd een echte verandering.</p>
  <div class="card"><h3>Trends per seizoen</h3>${cap(`Elke lijn is één kerncijfer per seizoen over ${F.series.size ? esc([...F.series].join(', ')) : 'alle gekozen reeksen samen'}. Ga met de muis over een punt voor de waarde. Kies een reeks bovenaan om één competitie te volgen.`)}<div class="lc">${charts.map(([t2, pts, o]) => `<div><h4>${esc(t2)}</h4>${lineChart(pts, o)}</div>`).join('')}</div></div>
  ${cmpCard}
  <div class="card"><h3>Kampioenen</h3>${cap(`Per seizoen het podium van ${esc(serSel.join(', '))} (kies een reeks om een andere reeks te zien).`)}${ct.html}
  ${titles.size ? `<h3 style="margin-top:14px">Titels per ploeg</h3>${bars([...titles].sort((a, b) => b[1] - a[1]).map(([n, v]) => ({ n, v })), { fmt: v => v + (v === 1 ? ' titel' : ' titels'), top: 12 })}` : ''}
  <p class="note">Bron “officieel”: de prijzenlijst van de federatie (kampioen, tweede, derde, topschutter). Waar die ontbreekt, is de kampioen afgeleid uit de uitslagen: de winnaar van de laatste play-offmatch, anders de eerste in het klassement.</p></div>
  <div class="card"><h3>Records</h3>${cap('Uitschieters over alle seizoenen in de selectie.')}<div class="rec">${bigW ? rec('Grootste overwinning', `${bigW.hs}-${bigW.as}`, bigW) : ''}${most ? rec('Meeste goals in één match', most.hs + most.as, most) : ''}${pg ? rec(`Meeste goals van een speler in één match: ${esc(playerName(pg.id))}`, pg.g, pg.m) : ''}</div>
  <h3 style="margin-top:14px">Topschutters aller tijden</h3>${bars(allTime.map(p => ({ n: p.name, v: p.g, v2: p.a, p, sub: `${p.gp} M · ${p.nseas} seiz.` })), { fmt: (v, i) => `${i.p.g}+${i.p.a}=${i.p.pts}`, top: 15 })}
  <h3 style="margin-top:14px">Langst actieve clubs</h3>${bars([...clubSeasons].sort((a, b) => b[1] - a[1]).map(([c, v]) => ({ n: clubName(c), v })), { fmt: v => `${v} seizoenen`, top: 10 })}</div>`;
  ct.bind(el); bindMatchRows(el);
  $('#cmpm').value = metric[0]; $('#cmpm').onchange = e => { sortState.cmpm = e.target.value; render(); };
};

// ---------- routing & render
let exportRows = null;
let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const h = (location.hash || '#overzicht').slice(1).split('?')[0];
  view = V[h] ? h : 'overzicht';
  $$('#tabs a').forEach(a => a.toggleAttribute('aria-current', false) || (a.getAttribute('href') === '#' + view && a.setAttribute('aria-current', 'page')));
  const el = $('#main');
  const seasons = F.seasons.size && view !== 'historiek' ? F.seasons : new Set(D.meta.evseasons);
  if ([...seasons].some(s => !D.loaded.has(s) && D.meta.evseasons.includes(s))) { el.innerHTML = '<p class="load" id="loadmsg">Matchdetails laden…</p>'; await ensureSeasons(seasons); }
  if (seq !== renderSeq) return;
  exportRows = null;
  try { await V[view](el); } catch (err) { console.error(err); el.innerHTML = `<div class="empty">Er ging iets mis bij het tekenen van deze weergave: ${esc(err.message)}</div>`; }
  syncUrl();
  const at = $('#tabs a[aria-current]'); if (at && at.scrollIntoView && innerWidth < 900) { const nav = $('#tabs'); nav.scrollLeft = at.offsetLeft - (nav.clientWidth - at.offsetWidth) / 2; }
}
// ---------- shareable links: the filters live in the address (#view?s=29&r=Adults%20D1&t=…)
function stateQuery() {
  const p = new URLSearchParams();
  if (F.seasons.size) p.set('s', [...F.seasons].join(','));
  if (F.niveau.size) p.set('n', [...F.niveau].join(','));
  if (F.series.size) p.set('r', [...F.series].join('|'));
  if (F.fases.size) p.set('f', [...F.fases].join(','));
  if (F.teams.size) p.set('t', [...F.teams].join('|'));
  if (F.from) p.set('van', F.from); if (F.to) p.set('tot', F.to);
  if (F.ffField) p.set('ff', '1'); if (F.rel) p.set('pm', '1');
  if (view === 'speler' && profileId) p.set('p', profileId);
  if (view === 'scheidsrechters' && refId) p.set('sr', refId);
  return p.toString();
}
function syncUrl() { const q = stateQuery(); const want = '#' + view + (q ? '?' + q : ''); if (location.hash !== want) history.replaceState(null, '', want); }
function readUrl() {
  const h = location.hash.slice(1), i = h.indexOf('?'); if (i < 0) return;
  const p = new URLSearchParams(h.slice(i + 1)), list = (k, sep = ',') => (p.get(k) || '').split(sep).filter(Boolean);
  for (const k of ['seasons', 'niveau', 'series', 'teams', 'fases']) F[k].clear();
  list('s').map(Number).filter(Number.isFinite).forEach(x => F.seasons.add(x));
  list('n').filter(x => NIVEAUS.includes(x)).forEach(x => F.niveau.add(x));
  list('r', '|').forEach(x => F.series.add(x)); list('t', '|').forEach(x => F.teams.add(x));
  list('f').filter(x => FASE_FALLBACK[x]).forEach(x => F.fases.add(x));
  F.from = +p.get('van') || 0; F.to = +p.get('tot') || 0; F.ffField = p.get('ff') === '1'; F.rel = p.get('pm') === '1';
  if (+p.get('p')) { profileId = +p.get('p'); store.set('profile', profileId); }
  refId = +p.get('sr') || null;
}
addEventListener('claude:export', e => { const t = $('#main table'); if (exportRows && t) e.detail.setRows('#' + t.id, exportRows()); });

// ---------- test hook (used by the automated tests; harmless for visitors)
window.__fb = { D, F, structNote, openMatch: id => openMatch(id), refStats: ms => refStats(ms), niveauOf, officialSort, filtered, played, teamTable, playerStats, teamEventStats, coverage, stateStats, timeline, seasonRows, clubOfTeam, flowRows: ms => flowTable(ms).rows, endOfSeason, prizes, nextMove, knockout, seasonName, teamName, onFilter: () => onFilter(), render: () => render() };

// ---------- boot
(async () => {
  try {
    const [meta, matches, players] = await Promise.all([
      getJSON('data/meta.json'),
      getJSON('data/matches.json', n => msg(`Matchen laden… ${Math.round(n / 1024)} kB`)),
      getJSON('data/players.json'),
    ]);
    try { RULES = await getJSON('regels.json'); } catch { RULES = null; }
    D.meta = meta; D.players = players; D.matches = matches.map(m2o);
    D.matches.forEach(m => mById.set(m.id, m));
    for (const m of [...D.matches].sort((a, b) => a.d - b.d)) for (const t of [m.h, m.a]) { const c = clubOfTeam(t); if (c && !(meta.clubs || {})[c]) clubFallback.set(c, teamName(t)); }
    meta.series.forEach(s => serMap.set(s.id, s)); meta.rounds.forEach(r => roundMap.set(r.id, r));
    for (const m of D.matches) { const r = roundMap.get(m.r); if (r && r.fase) { m.fase = String(r.fase); m.groep = String(r.groep || ''); } }
    // the federation sometimes lists a match twice (same date and teams), once without a result: hide that copy
    const playedKey = new Set(D.matches.filter(m => m.pl).map(m => `${m.d}|${m.h}|${m.a}`));
    D.matches = D.matches.filter(m => m.pl || !playedKey.has(`${m.d}|${m.h}|${m.a}`));
    const cur = meta.seasons.find(s => s.cur) || meta.seasons[meta.seasons.length - 1];
    // last successful data update (set by the build); flag it when it is more than 2 days old
    const built = meta.built ? new Date(meta.built) : null;
    const st = $('#stamp');
    if (built && !isNaN(built)) {
      const ageH = (Date.now() - built) / 36e5;
      st.textContent = `Laatste data-update: ${built.toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}${ageH > 48 ? ' · mogelijk verouderd' : ''}`;
      st.classList.toggle('old', ageH > 48);
      st.title = `${D.matches.length.toLocaleString('nl-BE')} matchen · ${meta.seasons.length} seizoenen`;
    } else st.textContent = `${D.matches.length.toLocaleString('nl-BE')} matchen · ${meta.seasons.length} seizoenen`;
    getJSON('versies.json').then(v => { const x = (v.versies || [])[0]; if (x) $('#version').textContent = '· versie ' + x.versie; }).catch(() => {});
    { const p = $('#permission'); if (p) p.textContent = 'De stand van de toestemming van de federatie staat in de privacyverklaring.'; }
    const saved = store.get('f', null);
    if (saved) { (saved.niveau || []).forEach(n => F.niveau.add(n)); saved.seasons.forEach(s => F.seasons.add(s)); saved.series.forEach(s => F.series.add(s)); saved.teams.forEach(t => F.teams.add(t)); (saved.fases || []).forEach(f => F.fases.add(f)); F.from = saved.from || 0; F.to = saved.to || 0; F.ffField = !!saved.ffField; F.rel = !!saved.rel; }
    else F.seasons.add(cur.id);
    W.season = multiSelect($('#dd-season'), { label: 'lb-season', allText: 'Alle seizoenen', set: F.seasons, search: false, options: () => [...meta.seasons].reverse().map(s => ({ v: s.id, t: s.name + (s.cur ? ' (huidig)' : '') })), onChange: () => { W.series.draw(); W.fase.draw(); onFilter(); } });
    if (location.hash.includes('?')) { readUrl(); W.season.summary(); }  // a shared link wins over the remembered filters
    W.niveau = multiSelect($('#dd-niveau'), { label: 'lb-niveau', allText: 'Alle niveaus', set: F.niveau, search: false, options: () => NIVEAUS.map(n => ({ v: n, t: n })), onChange: () => { W.series.draw(); W.fase.draw(); onFilter(); } });
    W.series = multiSelect($('#dd-series'), { label: 'lb-series', allText: 'Alle reeksen', set: F.series, options: seriesOptions, onChange: onFilter });
    W.team = multiSelect($('#dd-team'), { label: 'lb-team', allText: 'Alle ploegen', set: F.teams, options: teamOptions, onChange: onFilter });
    W.fase = multiSelect($('#dd-fase'), { label: 'lb-fase', allText: 'Alle fases', set: F.fases, search: false, options: faseOptions, onChange: onFilter });
    const fi = $('#from'), ti = $('#to');
    const syncDates = () => { fi.value = F.from ? toIso(F.from) : ''; ti.value = F.to ? toIso(F.to) : ''; };
    syncDates();
    fi.onchange = () => { F.from = toInt(fi.value); onFilter(); }; ti.onchange = () => { F.to = toInt(ti.value); onFilter(); };
    $$('#presets button').forEach(b => b.onclick = () => {
      const [lo, hi] = seasonRange(); const p = b.dataset.p;
      if (p === 'all') { F.from = 0; F.to = 0; }
      else if (p === '30') { const d = new Date(); d.setDate(d.getDate() - 30); F.from = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); F.to = 0; }
      else { const y = Math.floor(hi / 10000); if (p === 'h1') { F.from = 0; F.to = (Math.floor(lo / 10000)) * 10000 + 1231; } else { F.from = (Math.floor(lo / 10000) + 1) * 10000 + 101; F.to = 0; } }
      syncDates(); onFilter();
    });
    const ft = $('#ftoggle'); ft.onclick = () => { const o = document.body.classList.toggle('fopen'); ft.setAttribute('aria-expanded', o); };
    // phones: compact tables by default (fewer columns); "Alle kolommen" shows everything
    const setCompact = on => { document.body.classList.toggle('compact', on); $('#fcompact').textContent = on ? 'Alle kolommen' : 'Compacte tabellen'; $('#fcompact').setAttribute('aria-pressed', String(!on)); };
    setCompact(store.get('compact', true)); $('#fcompact').onclick = () => { const on = !document.body.classList.contains('compact'); store.set('compact', on); setCompact(on); };
    $('#freset').onclick = () => { for (const k of ['seasons', 'niveau', 'series', 'teams', 'fases']) F[k].clear(); F.seasons.add(cur.id); F.from = F.to = 0; F.ffField = false; syncDates(); W.season.summary(); onFilter(); };
    $('#fshare').onclick = () => { syncUrl(); const b = $('#fshare'); navigator.clipboard.writeText(location.href).then(() => { b.textContent = 'Link gekopieerd'; setTimeout(() => b.textContent = 'Kopieer link', 2000); }, () => { b.textContent = 'Kopiëren mislukt'; }); };
    // one handler: a link with filters first sets the filters, then the view is drawn
    addEventListener('hashchange', () => { const q = location.hash.split('?')[1] || ''; if (q && q !== stateQuery()) { readUrl(); W.season.summary(); syncDates(); onFilter(); } else render(); });
    chips(); await render();
  } catch (err) { console.error(err); $('#main').innerHTML = `<div class="empty">De gegevens konden niet geladen worden (${esc(err.message)}).</div>`; }
})();
}
