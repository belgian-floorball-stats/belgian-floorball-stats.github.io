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
// search folds case and accents: 'sebastien' finds 'Sébastien', 'Haesebrouck' finds 'Haësebrouck'
const fold = x => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fmtInt = x => (x == null || !isFinite(x)) ? '–' : Math.round(x).toLocaleString('nl-BE');  // 5.868
const nl = (x, d = 1) => (x == null || !isFinite(x)) ? '–' : x.toFixed(d).replace('.', ',');
const pct = (a, b, d = 0) => b ? nl(a / b * 100, d) + '%' : '–';
const dstr = n => { const s = String(n); return s.length === 8 ? `${s.slice(6)}/${s.slice(4, 6)}/${s.slice(0, 4)}` : ''; };
const dshort = n => { const s = String(n); return s.length === 8 ? `${s.slice(6)}/${s.slice(4, 6)}` : ''; };
// dd/mm, with the two-digit calendar year of the date itself when it is not within the twelve months before ref
const dshortY = (n, ref) => { const s = String(n); if (s.length !== 8) return ''; return ref && Math.abs(ref - n) < 10000 ? dshort(n) : `${dshort(n)}/${s.slice(2, 4)}`; };
const toDate = n => new Date(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100);
const toInt = iso => iso ? +iso.replace(/-/g, '') : 0;
const toIso = n => { const s = String(n); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`; };
const today = () => { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('fbstats.' + k)) ?? d; } catch { return d; } },
                set(k, v) { try { localStorage.setItem('fbstats.' + k, JSON.stringify(v)); } catch {} } };

// ---------- state
const D = { cov: new Map(), penSeason: new Set(), codeSeason: new Set(), mvpSeason: new Set(), meta: null, matches: [], players: {}, seasonData: {}, ev: new Map(), lu: new Map(), rf: new Map(), loaded: new Set() };
const F = { seasons: new Set(), niveau: new Set(), series: new Set(), teams: new Set(), fases: new Set(), from: 0, to: 0, ffField: false, rel: false };
let refId = null;  // referee profile
let duoId = null;  // duo profile: 'lowest id-highest id'
let matchId = null;  // match open in the dialog (shareable: #…?m=id)
let shownMatch = null;  // match whose report the dialog shows now
// Forfaits: the federation flags them; its standings count 0-5 (or a loss for both).
// 'odd' = the recorded score is a real result (not 0-0 and not the forfeit score) - shown as 28-2 on the
// federation's match pages, so the outcome may still change. Users can choose to count those as played.
const FF_SCORE = { 1: [0, 5], 2: [5, 0], 3: [0, 0] };
// one status per match (methodology "Matchstatus"); postponed or cancelled cannot be told apart in the source
function matchStatus(m) {
  if (!m.pl || m.hs == null) return m.d >= today() ? { k: 'plan', t: 'nog te spelen' } : { k: 'nores', t: 'nog geen uitslag', tip: 'Datum voorbij, geen uitslag bij de federatie: uitgesteld, afgelast of nog niet ingevoerd.' };
  if (ffAhead(m)) return { k: 'ffahead', t: 'forfait, vooraf geregistreerd', tip: 'De federatie registreerde dit forfait al vóór de matchdatum: het telt mee in het klassement, maar er wordt niet gespeeld.' };
  if (m.ff) return (D.ev.get(m.id) || []).length ? { k: 'ffrep', t: 'forfait met verslag', tip: 'Er werd gespeeld (er is een matchverslag), maar de federatie rekent de match als forfait.' } : { k: 'ff', t: 'forfait' };
  return { k: 'play', t: 'gespeeld' };
}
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
    // seasons where goal types (PP/SH/PS) and MVPs were registered: elsewhere these are "not registered", not 0
    if (data.ev.some(e => e[1] === 'G' && e[9])) D.codeSeason.add(s);
    if (data.lu.some(l => l[9])) D.mvpSeason.add(s);
    D.loaded.add(s); dispatchEvent(new Event('fb:seasonloaded'));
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
// played up to today: a forfeit registered before its match date counts in the standings, but is no recent result
const playedNow = arr => played(arr).filter(m => m.d <= today());
const ffAhead = m => m.ff && m.d > today();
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
      if (m.d <= today()) o.form.push({ res, m });  // a forfeit the federation registered ahead of its date is a result, not recent form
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
// phases whose order differs from the federation's, with the reason as far as it can be established (round id)
const KL_DEV = {
  187: 'Seizoen 2019-20, afgebroken door COVID: bij gelijke punten en overwinningen plaatst de federatie op doelsaldo, niet op het onderlinge resultaat. Deze site volgt het onderlinge resultaat.',
  199: 'Seizoen 2019-20, afgebroken door COVID: de ploegen speelden niet even veel matchen. De federatie lijkt dan op punten per match te rangschikken; deze site volgt de gewone regel.',
  220: 'Seizoen 2020-21, afgebroken door COVID (4 van de 9 matchen gespeeld): de federatie rangschikt op doelsaldo; deze site gebruikt het onderlinge resultaat omdat er geen matchen meer gepland zijn.',
  287: 'Onverklaard: bij gelijke punten en overwinningen gebruikt de federatie hier het doelsaldo vóór het onderlinge resultaat, anders dan in de andere fases. Gemeld als vraag aan de federatie.',
};
function officialSort(rows, ms) {
  const byPts = new Map(); for (const r of rows) { const k = r.pts; if (!byPts.has(k)) byPts.set(k, []); byPts.get(k).push(r); }
  const overall = (a, b) => (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.name.localeCompare(b.name);
  // the federation uses the mutual result only once the phase is complete; while matches remain, goal difference
  // decides (checked on the phases that differed: 2026-27 D3 East and West, 2019-20 U13 and 2020-21 U16 phases)
  const phaseDone = !ms.some(m => !m.pl && !m.ff && m.d >= today());
  const out = [];
  for (const pts of [...byPts.keys()].sort((a, b) => b - a)) {
    const byW = new Map(); for (const r of byPts.get(pts)) { if (!byW.has(r.w)) byW.set(r.w, []); byW.get(r.w).push(r); }
    for (const w of [...byW.keys()].sort((a, b) => b - a)) {
      const g = byW.get(w);
      if (g.length < 2) { out.push(...g); continue; }
      const names = new Set(g.map(r => r.name));
      const mutual = played(ms).filter(m => names.has(teamName(m.h)) && names.has(teamName(m.a)) && teamName(m.h) !== teamName(m.a));
      const pairs = new Map(); for (const m of mutual) { const k = [teamName(m.h), teamName(m.a)].sort().join('\u0001'); pairs.set(k, (pairs.get(k) || 0) + 1); }
      const complete = phaseDone && pairs.size === g.length * (g.length - 1) / 2 && new Set(pairs.values()).size === 1;
      const H = new Map(complete ? teamTable(mutual, false).map(r => [r.name, r]) : []);
      const h = n => H.get(n) || { pts: 0, w: 0, gf: 0, ga: 0 };
      out.push(...[...g].sort((a, b) => h(b.name).pts - h(a.name).pts || (h(b.name).w || 0) - (h(a.name).w || 0) || (h(b.name).gf - h(b.name).ga) - (h(a.name).gf - h(a.name).ga) || h(b.name).gf - h(a.name).gf || overall(a, b)));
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
      if (k === 'P') { o.pen++; o.pim += penMin(pen); if (isBench(pen)) { o.taken++; g(opp).drawn++; } }
      if (k === 'G') { if (hasCode(code, 'PP')) { o.ppg++; g(opp).ppga++; } if (hasCode(code, 'SH')) o.shg++; if (hasCode(code, 'PS')) o.psg++; if (hasCode(code, 'EN') || hasCode(code, 'WG')) o.en++; }
      if (k === 'O') o.og++;
    }
    if (hasSv(m.id)) { g(m.h).svm++; g(m.a).svm++; for (const l of lu || []) { if (l[6]) { const o = g(l[1]); o.sa += l[7] + l[8]; o.sv += l[7]; } } }
  }
  return T;
}
function penMin(p) { if (!p) return 0; if (p === 'B2') return 2; if (p === 'B2+2') return 4; if (p === 'B5') return 5; if (p.startsWith('P10')) return 10; if (p === 'MP') return 24; if (p.startsWith('MP') || p === 'M') return 25; const n = parseInt(p.replace(/\D/g, '')); return isFinite(n) ? n : 2; }
// ---------- shared definitions (the same figure is computed the same way on every tab; see methodology)
// bench penalty: everything that puts a team short-handed (2, 2+2, 5 minutes, match penalties), not the 10-minute
// personal penalty. Denominator of "powerplay goals per bench penalty"
const isBench = p => !String(p || '').startsWith('P10') && p !== 'MS';
// penalties: all registered penalties in matches with penalty registration (from 2013-14; a forfeit with a match
// report counts, the game was played). With a team filter: the penalties of the selected teams.
// per: periods 1-3, [3] overtime, [4] no time registered
function penTotals(ms) {
  const o = { n: 0, matches: 0, per: [0, 0, 0, 0, 0] };
  for (const m of played(ms)) {
    const ev = D.ev.get(m.id); if (!ev || !ev.length || !D.penSeason.has(m.s)) continue;
    o.matches++;
    for (const e of ev) if (e[1] === 'P' && teamOk(e[4])) { o.n++; o.per[e[2] >= 1 && e[2] <= 4 ? e[2] - 1 : 4]++; }
  }
  return o;
}
const benchMin = p => p === 'B2' ? 2 : p === 'B2+2' ? 4 : p === 'B5' ? 5 : (p || '').startsWith('MP') ? 5 : 0;

// player stats; when the match has event goals we trust events, otherwise lineup goal/assist fields
const hasCode = (c, k) => String(c || '').split('+').includes(k);
const evOrder = (a, b) => (a[2] || 9) - (b[2] || 9) || a[3] - b[3];
function playerStats(ms, { teamFilter = true, teamPred = null } = {}) {
  const P = new Map();
  const g = (pid, team) => { if (!P.has(pid)) P.set(pid, { id: pid, teams: new Set(), gp: 0, g: 0, a: 0, ppg: 0, shg: 0, psg: 0, gwg: 0, pen: 0, pim: 0, mvp: 0, penM: 0, codeM: 0, gwgM: 0, mvpM: 0, gk: 0, gkAll: 0, sv: 0, ga: 0, matches: new Set(), teamIds: new Set(), seasons: new Set() }); const o = P.get(pid); if (team) { o.teams.add(teamName(team)); o.teamIds.add(team); } return o; };
  const teamGames = new Map();  // matches per team id in the selection: denominator for participation
  for (const m of played(ms)) for (const t of [m.h, m.a]) teamGames.set(t, (teamGames.get(t) || 0) + 1);
  for (const m of played(ms)) {
    const ev = D.ev.get(m.id) || []; const lu = D.lu.get(m.id) || [];
    const evGoals = ev.some(e => e[1] === 'G');
    const tOk = t => teamPred ? teamPred(t) : (!teamFilter || teamOk(t));
    // what this match registered: the denominators of penalties, goal types, game-winners and MVPs
    const av = { penM: ev.length > 0 && D.penSeason.has(m.s), codeM: evGoals && D.codeSeason.has(m.s), gwgM: evGoals && ev.some(e => e[1] === 'G' && e[2] >= 1), mvpM: D.mvpSeason.has(m.s) && lu.length > 0 };
    const add = o => { o.matches.add(m.id); o.gp++; for (const k in av) if (av[k]) o[k]++; };
    const teamOf = new Map();
    for (const l of lu) {
      teamOf.set(l[2], l[1]); if (!tOk(l[1])) continue;
      const o = g(l[2], l[1]); if (!o.matches.has(m.id)) add(o);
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
        if (p1) { const o = g(p1, team); if (!o.matches.has(m.id)) add(o); o.g++; if (hasCode(code, 'PP')) o.ppg++; if (hasCode(code, 'SH')) o.shg++; if (hasCode(code, 'PS')) o.psg++; if (e === gwgEv) o.gwg++; }
        if (p2) { const o = g(p2, team); if (!o.matches.has(m.id)) add(o); o.a++; }
      } else if (k === 'A' && p1) { const o = g(p1, team); if (!o.matches.has(m.id)) add(o); o.a++;
      } else if (k === 'P' && p1) { const o = g(p1, team); if (!o.matches.has(m.id)) add(o); o.pen++; o.pim += penMin(pen); }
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
// c.den: the matches in which this figure was registered (e.g. penalties only from 2013-14). Without any such
// match the value is "not registered" (–), not 0, and "per match" divides by those matches only
const NA = '<span class="muted" title="Niet geregistreerd in deze matchen">–</span>';
function relCols(cols, den = 'gp') {
  return cols.map(c0 => {
    const c = c0.den ? { ...c0, title: (c0.title || c0.h) + ' (enkel matchen waarin dit geregistreerd werd)' } : c0;
    if (!F.rel || !c.rel) {
      if (!c.den) return c;
      const base = c.v || (r => r[c.k]);
      return { ...c, v: r => r[c.den] ? base(r) : null, f: r => r[c.den] ? (c.f ? c.f(r) : esc(base(r))) : NA };
    }
    const d = c.den || den, base = c.v || (r => r[c.k]);
    if (c.rel === 'pct') return { ...c, h: c.h + ' %', title: (c.title || c.h) + ' in procent van de matchen', v: r => r[d] ? base(r) / r[d] * 100 : null, f: r => r[d] ? nl(base(r) / r[d] * 100, 0) + '%' : '–' };
    return { ...c, h: c.h + '/M', title: (c.title || c.h) + ' per match', v: r => r[d] ? base(r) / r[d] : null, f: r => r[d] ? nl(base(r) / r[d], 2) : (c.den ? NA : '–') };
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
const REL_NOTE = '<p class="note">Per match = totaal gedeeld door het aantal gespeelde matchen in de selectie. Geregistreerde deelname = matchen van de speler ÷ alle matchen van zijn ploeg(en) in de selectie (bv. blessures, later ingestroomd). Seiz. = aantal seizoenen in de selectie. Gebruik bij "per match" een minimum aantal matchen om uitschieters te vermijden.</p>';

// ---------- generic UI pieces
// short explanations of abbreviations, shown when hovering a column header
const GLOSS = { M: 'Gespeelde matchen', W: 'Gewonnen', V: 'Verloren', Pnt: 'Punten', 'Pnt/M': 'Punten per match', PIM: 'Strafminuten: 2′ = 2, 2+2′ = 4, 5′ = 5, 10′ = 10, matchstraf 24 à 25 (zie Methodologie)', PPG: 'Goals in powerplay', SHG: 'Goals in ondertal', PSG: 'Goals uit strafslagen', GWG: 'Beslissende goals: de goal die de winnaar één goal voor zette op het eindtotaal van de verliezer', '+/-': 'Doelsaldo', 'W %': 'Winstpercentage', Seiz: 'Aantal seizoenen', 'Seiz.': 'Aantal seizoenen', 'Redd.': 'Reddingen', 'Redd. %': 'Reddingspercentage = reddingen ÷ (reddingen + tegengoals)', GAA: 'Tegengoals per match in doel', Deelname: 'Geregistreerde deelname: matchen waarin de speler in de opstelling of het verslag staat ÷ alle matchen van zijn ploeg(en) in de selectie (ook matchen van vóór of na zijn periode bij die ploeg)' };
function table(id, cols, rows, { key, dir = -1, click, limit = 100, stack = true } = {}) {
  const st = sortState[id] || (sortState[id] = { key: key || cols.find(c => c.sort)?.k, dir });
  if (st.def === undefined) st.def = key || cols.find(c => c.sort)?.k;  // default order: not written in the link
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
    if (click) $$(`#t-${id} tr.click`, root).forEach(tr => { const go = () => click(rows[+tr.dataset.i]); tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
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
// names come from an external source: a cell starting with = + - @ (or a tab or CR) could run as a formula in a
// spreadsheet, so it is prefixed with an apostrophe (CSV injection)
const csvSafe = v => { const t = String(v ?? ''); return /^[=+\-@\t\r]/.test(t) ? "'" + t : t; };
function copyCsv(cols, rows) {
  const lines = [cols.map(c => c.h).join(';')].concat(rows.map(r => cols.map(c => { const v = c.csv ? c.csv(r) : (c.v ? c.v(r) : r[c.k]); return typeof v === 'number' ? String(v).replace('.', ',') : `"${csvSafe(v).replace(/"/g, '""')}"`; }).join(';')));
  return navigator.clipboard.writeText(lines.join('\n'));
}
const resPill = r => `<span class="pill ${r}">${r === 'W' ? 'W' : r === 'L' ? 'V' : 'G'}</span>`;

// ---------- filter widgets
function multiSelect(el, { label, options, set, allText, onChange, search = true }) {
  el.innerHTML = `<button class="ddb" type="button" aria-haspopup="true" aria-expanded="false" aria-labelledby="${label}"></button><div class="ddp" role="group">${search ? '<input type="search" placeholder="Zoeken…" aria-label="Zoeken in lijst">' : ''}<div class="acts"><button type="button" data-a="all" title="Vink alle opties aan die de zoekterm bevatten (zonder zoekterm: geen filter)">Alle zichtbare</button><button type="button" data-a="none" title="Geen filter: alles telt mee">Filter wissen</button></div><div class="opts"></div></div>`;
  const btn = $('.ddb', el), opts = $('.opts', el), q = $('input[type=search]', el);
  const summary = () => { const names = options().filter(o => set.has(o.v)).map(o => o.t); btn.textContent = !set.size ? allText : set.size === 1 ? names[0] ?? [...set][0] : set.size <= 3 && names.join(', ').length <= 38 ? names.join(', ') : `${set.size} geselecteerd`; btn.title = set.size ? options().filter(o => set.has(o.v)).map(o => o.t).join(', ') : allText; };
  const draw = () => {
    const term = fold((q?.value || '')); let last = null;
    opts.innerHTML = options().filter(o => !term || fold(o.t).includes(term)).map(o => { const g = o.g && o.g !== last ? `<div class="grp">${esc(o.g)}</div>` : ''; last = o.g; return `${g}<label class="opt"><input type="checkbox" value="${esc(o.v)}" ${set.has(o.v) ? 'checked' : ''}> ${esc(o.t)}${o.n != null ? ` <span class="muted">(${o.n})</span>` : ''}</label>`; }).join('') || '<div class="muted" style="padding:8px">Niets gevonden</div>';
    $$('input[type=checkbox]', opts).forEach(cb => cb.onchange = () => { const o = options().find(x => String(x.v) === cb.value); if (cb.checked) set.add(o.v); else set.delete(o.v); summary(); onChange(); });
  };
  btn.onclick = () => { const open = !el.classList.contains('open'); $$('.dd.open').forEach(d => { d.classList.remove('open'); $('.ddb', d).setAttribute('aria-expanded', 'false'); }); if (open) { el.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); draw(); q?.focus(); } };
  if (q) q.oninput = draw;
  $('[data-a=all]', el).onclick = () => { set.clear(); options().forEach(o => { if (!(q?.value) || fold(o.t).includes(fold(q.value))) set.add(o.v); }); if (!q?.value) set.clear(); draw(); summary(); onChange(); };
  $('[data-a=none]', el).onclick = () => { set.clear(); draw(); summary(); onChange(); };
  summary();
  return { summary, draw };
}
document.addEventListener('click', e => { if (!e.target.closest('.dd')) $$('.dd.open').forEach(d => { d.classList.remove('open'); $('.ddb', d).setAttribute('aria-expanded', 'false'); }); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $$('.dd.open').forEach(d => d.classList.remove('open')); closeDlg(); } });

let W = {};
let syncDatesFn = () => {};  // set once the date fields exist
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
  if (F.from && F.to && F.from > F.to) { [F.from, F.to] = [F.to, F.from]; syncDatesFn(); }  // a period that ends before it starts: swapped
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

// ---------- penalty categories that stay comparable across the IFF rule editions. The match record only gives the
// type (B2, B5, B2+2, P10, MP1-3, MP) and the code; the 2022 edition renamed and merged types (see regels.json).
// MP1 before 2022 is put with the technical match penalty: an approximation, stated on the page.
const PEN_CAT = [['minor', 'Kleine bankstraf (2′)', 'B2'], ['major', 'Grote bankstraf (5′, sinds 2022 2+2′)', 'B5, B2+2'], ['pers', 'Persoonlijke straf (10′)', 'P10'],
  ['tmp', 'Matchstraf 1 / technische matchstraf', 'MP1; MP met code 301'], ['mp', 'Matchstraf 2-3 / matchstraf', 'MP2, MP3; MP met andere code'], ['oth', 'Soort onbekend', 'andere of leeg']];
function penCat(type, code) {
  const t = String(type || '');
  if (t === 'B2') return 'minor'; if (t === 'B5' || t === 'B2+2') return 'major'; if (t.includes('P10')) return 'pers';
  if (t === 'MP1') return 'tmp'; if (t === 'MP2' || t === 'MP3') return 'mp'; if (t === 'MP') return code === '301' ? 'tmp' : 'mp';
  return 'oth';
}
// per season of the selection: matches with penalty registration (same base as penTotals) and counts per category and code
function penEvo(ms) {
  const S = new Map();
  for (const m of played(ms)) {
    const ev = D.ev.get(m.id); if (!ev || !ev.length || !D.penSeason.has(m.s)) continue;
    const o = S.get(m.s) || (S.set(m.s, { m: 0, n: 0, cat: new Map(), code: new Map(), d: m.d }), S.get(m.s)); o.m++; o.d = Math.min(o.d, m.d);
    for (const e of ev) if (e[1] === 'P' && teamOk(e[4])) { o.n++; const k = penCat(e[8], e[9]); o.cat.set(k, (o.cat.get(k) || 0) + 1); const c = e[9] && e[9] !== 'N/A' ? e[9] : '?'; o.code.set(c, (o.code.get(c) || 0) + 1); }
  }
  return S;
}
// first season of each IFF edition within a list of seasons (ascending)
function editionStarts(seasonsAsc, S) {
  const out = new Map(); let prev = null;
  for (const s2 of seasonsAsc) { const ed = editionFor(S.get(s2).d)?.editie || ''; if (prev !== null && ed !== prev) out.set(s2, ed); prev = ed; }
  return out;
}
function penEvoCard(ms) {
  const st = sortState.penEvo || (sortState.penEvo = { rows: 'cat', val: 'p100' });
  const S = penEvo(ms); const seasonsAsc = [...S.keys()].sort(bySeason);
  if (!seasonsAsc.length) return '';
  const edS = editionStarts(seasonsAsc, S), lastS = seasonsAsc[seasonsAsc.length - 1], open = seasonIdOpen(lastS);
  const tot = new Map(); for (const o of S.values()) for (const [k, v] of (st.rows === 'cat' ? o.cat : o.code)) tot.set(k, (tot.get(k) || 0) + v);
  let rows;
  if (st.rows === 'cat') rows = PEN_CAT.filter(c => tot.get(c[0])).map(c => ({ k: c[0], n: c[1], sub: c[2] }));
  else { const top = [...tot].filter(([k]) => k !== '?').sort((a, b) => b[1] - a[1]).slice(0, 12); rows = top.map(([k]) => ({ k, n: offence(k, S.get(lastS).d), sub: '' }));
    const rest = [...tot].filter(([k]) => !top.some(t => t[0] === k)); if (rest.length) rows.push({ k: '__rest', n: 'Overige codes' + (tot.get('?') ? ' (incl. zonder code)' : ''), sub: '', rest: rest.map(r => r[0]) }); }
  const cnt = (o, r) => r.rest ? r.rest.reduce((a, k) => a + (o.code.get(k) || 0), 0) : ((st.rows === 'cat' ? o.cat : o.code).get(r.k) || 0);
  const val = (o, r) => st.val === 'abs' ? cnt(o, r) : cnt(o, r) / o.m * 100;
  const fmtV = v => st.val === 'abs' ? fmtInt(v) : (v >= 10 ? nl(v, 0) : nl(v, 1));
  const short = s2 => String(seasonName(s2)).replace(/^20(\d\d)-(\d\d)$/, '$1-$2');
  const head = `<tr><th class="l" scope="col">${st.rows === 'cat' ? 'Categorie' : 'Strafcode'}</th>${seasonsAsc.map(s2 => `<th scope="col" class="${edS.has(s2) ? 'edb' : ''}" title="${esc(seasonName(s2))} · ${S.get(s2).m} matchen met strafregistratie · IFF-editie ${esc(editionFor(S.get(s2).d)?.editie || '?')}">${esc(short(s2))}${edS.has(s2) ? `<small>IFF ${esc(edS.get(s2))}</small>` : ''}</th>`).join('')}<th scope="col">Totaal</th></tr>`;
  const body = rows.map(r => { const vs = seasonsAsc.map(s2 => val(S.get(s2), r)), mx = Math.max(...vs) || 1, all = seasonsAsc.reduce((a, s2) => a + cnt(S.get(s2), r), 0), allM = seasonsAsc.reduce((a, s2) => a + S.get(s2).m, 0);
    return `<tr><th class="l" scope="row" title="${esc(r.sub ? r.n + ' · ' + r.sub : r.n)}">${esc(r.n)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</th>${seasonsAsc.map((s2, i) => { const o = S.get(s2), c = cnt(o, r), a = Math.round(vs[i] / mx * 70), small = o.m < 20;
      return `<td class="${edS.has(s2) ? 'edb' : ''}${a > 40 ? ' hi' : ''}${small ? ' sm' : ''}" style="background:color-mix(in oklab, var(--c1) ${a}%, transparent)" title="${esc(r.n)} · ${esc(seasonName(s2))}${s2 === lastS && open ? ' (lopend seizoen)' : ''}: ${c} straf${c === 1 ? '' : 'fen'} in ${o.m} matchen = ${nl(c / o.m * 100, 1)} per 100 matchen${small ? ' · minder dan 20 matchen' : ''}">${c ? fmtV(vs[i]) : '·'}</td>`; }).join('')}<td class="b">${st.val === 'abs' ? fmtInt(all) : nl(all / allM * 100, 1)}</td></tr>`; }).join('');
  // evolution of the largest rows (without the minor bench penalty: it would flatten the others)
  const lineRows = rows.filter(r => r.k !== 'minor' && !r.rest).slice(0, 5);
  const pal = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)'];
  const SHORT = { major: 'Groot', pers: 'Persoonl.', tmp: 'MS1/techn.', mp: 'Matchstraf', oth: 'Onbekend' };
  const lines = lineRows.map((r, i) => ({ name: st.rows === 'cat' ? r.n.replace(/ \(.*$/, '') : r.k + ' ' + codeInfo(r.k, S.get(lastS).d).name, short: st.rows === 'cat' ? SHORT[r.k] : r.k, color: pal[i], pts: seasonsAsc.map(s2 => cnt(S.get(s2), r) / S.get(s2).m * 100) }));
  const marks = seasonsAsc.map((s2, i) => edS.has(s2) ? { i, t: 'IFF ' + edS.get(s2) } : null).filter(Boolean);
  const one = seasonsAsc.length < 2;
  return `<div class="card" id="penevo"><h3>Straffen per seizoen <small>per soort of strafcode</small></h3>${cap(`${st.val === 'abs' ? 'Aantal straffen' : 'Straffen per 100 matchen met strafregistratie'} per seizoen. Kleur per rij: hoe donkerder, hoe hoger t.o.v. het hoogste seizoen van die rij. Een verticale lijn markeert het eerste seizoen van een nieuwe IFF-spelregeleditie.`)}
    <div class="tools"><label class="muted" for="pe-rows">Rijen</label><select id="pe-rows"><option value="cat" ${st.rows === 'cat' ? 'selected' : ''}>Vergelijkbare categorieën</option><option value="code" ${st.rows === 'code' ? 'selected' : ''}>Strafcodes (top 12)</option></select>
    <label class="muted" for="pe-val">Waarde</label><select id="pe-val"><option value="p100" ${st.val === 'p100' ? 'selected' : ''}>Per 100 matchen</option><option value="abs" ${st.val === 'abs' ? 'selected' : ''}>Aantal</option></select></div>
    ${one ? '<p class="note">Je selectie bevat één seizoen. Kies meerdere seizoenen (bv. "Alle zichtbare") om de evolutie te zien.</p>' : ''}
    <div class="scroll" tabindex="0" role="region" aria-label="Tabel straffen per seizoen (horizontaal scrollen)"><table class="hm"><thead>${head}</thead><tbody>${body}</tbody></table></div>
    ${!one && lines.length ? `<h4>Evolutie per 100 matchen${st.rows === 'cat' ? ' <small>zonder kleine bankstraffen</small>' : ' <small>top 5 codes</small>'}</h4>${multiLine(seasonsAsc.map(short), lines, { fmt: v => nl(v, 1), cur: open ? seasonsAsc.length - 1 : -1, marks })}` : ''}
    <p class="note">${st.rows === 'cat' ? 'De categorieën vatten de soorten straf samen zodat ze over de spelregeledities heen vergelijkbaar blijven: in 2022 werd de 5-minutenstraf (B5) een grote bankstraf van 2+2 minuten en werden matchstraf 1/2/3 technische matchstraf (301) en matchstraf (302). Matchstraf 1 van vóór 2022 bij de technische matchstraf zetten is een benadering. ' : 'Een strafcode kan per editie een andere naam of betekenis hebben (bv. code 302 vóór en na juli 2022); de naam in de rij is die van het laatste seizoen, de tooltip per cel geeft de editie. '}Seizoenen met minder dan 20 matchen met strafregistratie staan cursief. ${open ? 'Het lopende seizoen is nog niet afgerond.' : ''}</p></div>`;
}
function bindPenEvo(el) {
  const st = sortState.penEvo; if (!st || !$('#pe-rows', el)) return;
  $('#pe-rows', el).onchange = e => { st.rows = e.target.value; render(); };
  $('#pe-val', el).onchange = e => { st.val = e.target.value; render(); };
}

// shown on top of the landing page (Overzicht); the full text is also in the privacy statement
const DISCLAIMER = `<div class="disclaimer" role="note"><p><b>Geen garantie op juistheid.</b> Belgian Floorball Stats is een onafhankelijk, niet-officieel project. Alle cijfers worden automatisch berekend uit de publieke gegevens van Floorball Belgium en kunnen fouten, onvolledigheden of vertragingen bevatten, zowel in de brongegevens als in de verwerking. Er wordt geen enkele garantie gegeven over de juistheid, volledigheid of actualiteit.</p>
<ul><li><b>Officieel</b> zijn enkel de uitslagen, klassementen en beslissingen van de federatie op <a href="https://www.floorballbelgium.be" rel="noopener">floorballbelgium.be</a>. Bij verschillen geldt altijd de federatie.</li>
<li><b>Interpreteer met zorg:</b> lees de uitleg bij elke grafiek en de meldingen over onvolledige data. Cijfers hangen af van de gekozen selectie, van wat er geregistreerd werd en van de context (reeks, tegenstanders, spelregels, aantal matchen).</li>
<li><b>Geen beoordeling van personen:</b> statistieken over spelers, keepers en scheidsrechters zeggen niets over iemands kwaliteit of gedrag en mogen niet zo gebruikt worden.</li>
<li>Aan deze cijfers kunnen geen rechten worden ontleend. De beheerder is niet aansprakelijk voor beslissingen of schade door het gebruik ervan. Fout gezien? Meld het via <a href="werkpunten.html">Werkpunten</a>.</li></ul></div>`;
V.overzicht = async (el) => {
  const ms = filtered(); const pm = played(ms);
  const goals = pm.reduce((s, m) => s + m.hs + m.as, 0);
  // with a team filter: goals of the chosen team(s), goals against them, and the total of both sides in these matches
  // (a match between two chosen teams counts both scores as own goals, never twice)
  const own = F.teams.size ? pm.reduce((s, m) => s + (teamOk(m.h) ? m.hs : 0) + (teamOk(m.a) ? m.as : 0), 0) : goals;
  const tsel = F.teams.size === 1 ? 'de gekozen ploeg' : 'de gekozen ploegen';
  const evStats = teamEventStats(ms);
  let pen = 0, pp = 0, drawn = 0; for (const [k, o] of evStats) { if (F.teams.size && !F.teams.has(k)) continue; pen += o.pen; pp += o.ppg; drawn += o.drawn; }
  const upcoming = ms.filter(m => !m.pl && m.d >= today()).sort((a, b) => a.d - b.d || a.tm.localeCompare(b.tm)).slice(0, 8);
  const ps = F.rel ? playerStats(ms).filter(p => p.gp >= 5).sort((a, b) => b.ppm - a.ppm || b.pts - a.pts).slice(0, 10)
                   : playerStats(ms).sort((a, b) => b.pts - a.pts || b.g - a.g).slice(0, 10);
  const tt = teamTable(ms).sort(rankSort); const nSel = selSeasons(ms);
  // goals per period / 5 minutes from events
  const per = [0, 0, 0, 0]; const buck = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let evm = 0;
  for (const m of pm) { const ev = D.ev.get(m.id); if (!ev || !ev.some(e => e[1] === 'G' && e[2] >= 1)) continue; evm++; for (const e of ev) { if (e[1] !== 'G' && e[1] !== 'O') continue; if (F.teams.size && !teamOk(e[1] === 'O' ? (e[4] === m.h ? m.a : m.h) : e[4])) continue; const p = e[2]; if (p >= 1 && p <= 3) { per[p - 1]++; buck[p - 1][Math.min(3, Math.floor(e[3] / 300))]++; } else if (p === 4) per[3]++; } }
  const PT = penTotals(ms);
  const big = [...pm].sort((a, b) => Math.abs(b.hs - b.as) - Math.abs(a.hs - a.as) || (b.hs + b.as) - (a.hs + a.as)).slice(0, 5);
  // dashboard: the most recent matchday (matches of the last 3 days with results), teams in form, top scorers per series
  const pmNow = playedNow(pm);
  const lastD = pmNow.reduce((x, m) => Math.max(x, m.d), 0);
  const lastDay = pmNow.filter(m => lastD && (toDate(lastD) - toDate(m.d)) / 864e5 <= 2).sort((a, b) => b.d - a.d || a.tm.localeCompare(b.tm));
  // "now": teams in form and top scorers only in the most recent season of the selection (not a team's last
  // matches years ago, e.g. a club that left D1 long since)
  const nowS = pmNow.find(m => m.d === lastD)?.s, nowPm = pmNow.filter(m => m.s === nowS), nowMs = ms.filter(m => m.s === nowS);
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
  el.innerHTML = DISCLAIMER + covNote(ms, ['pen', 'ev']) + `<div class="tools">${relToggle()}</div>
  <div class="kpis">
    <a class="kpi go" href="${filterHash('matchen')}"><div class="num">${pm.length}</div><div class="l">gespeelde matchen${ms.length > pm.length ? ` · ${ms.length - pm.length} nog te spelen` : ''}</div></a>
    <a class="kpi go" href="${filterHash('spelers')}"><div class="num">${own}</div><div class="l">${F.teams.size ? `goals van ${tsel} · ${goals - own} tegen · ${goals} in totaal in deze matchen` : `doelpunten · ${nl(pm.length ? goals / pm.length : 0)} per match`}</div></a>
    <a class="kpi go" href="${filterHash('straffen')}"><div class="num">${PT.matches ? fmtInt(PT.n) : '–'}</div><div class="l">${PT.matches ? `straffen${F.teams.size ? ` van ${tsel}` : ''} · ${nl(PT.n / PT.matches)} per match (${fmtInt(PT.matches)} matchen met strafregistratie)` : 'straffen: niet geregistreerd in deze selectie (pas vanaf 2013-14)'}</div></a>
    <a class="kpi go" href="${filterHash('straffen')}"><div class="num">${drawn ? nl(pp / drawn, 2) : '–'}</div><div class="l" title="Geen percentage geslaagde powerplays: de bron geeft niet aan wanneer een straf eindigt">powerplaygoals per bankstraf (${pp}/${drawn})</div></a>
    <a class="kpi go" href="${filterHash('ploegen')}"><div class="num">${tt.length}</div><div class="l">ploegen in selectie</div></a>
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
    if (D.penSeason.has(m.s) && ev.length) { o.penm++; for (const e of ev) { if (e[1] === 'P') { o.pen++; if (isBench(e[8])) o.bench++; } if (e[1] === 'G' && hasCode(e[9], 'PP')) o.ppg++; } }
  }
  if (cov) return [...S.values()];
  for (const o of S.values()) { o.nt = o.teams.size; o.np = o.pl.size; o.gpm = o.nf ? o.goals / o.nf : null; }
  return [...S.values()];
}

function refLine(m) {
  const ids = D.rf.get(m.id) || [];
  const names = ids.map(i => esc(playerName(i))).join(' en ');
  if (!names && !m.ref) return '';
  return `<p class="muted" style="margin:0 0 6px">Scheidsrechters: ${names || (m.pl ? '<i>niet geregistreerd</i>' : '<i>nog niet bekend</i>')}${m.ref ? ` <span class="tag" title="Club die de federatie aanduidde om te fluiten">aangeduid: ${esc(m.ref)}</span>` : ''}</p>`;
}

function matchRow(m, extra = '') {
  const s = serMap.get(m.t);
  const hw = m.pl && m.hs > m.as, aw = m.pl && m.as > m.hs;
  return `<div class="mrow" tabindex="0" data-m="${m.id}"><span class="muted">${dshortY(m.d, today())} ${esc(m.tm)}</span><span class="h ${hw ? 'w' : ''}">${esc(teamName(m.h))}</span><span class="sc">${m.pl && m.hs != null ? `${m.hs}-${m.as}` : '–'}</span><span class="${aw ? 'w' : ''}">${esc(teamName(m.a))}</span><span class="meta">${esc(s?.norm || '')} · ${esc(seasonName(m.s))}${m.day ? ` · speeldag ${m.day}` : ''}${faseLabel(m) ? ` · <span class="tag">${esc(faseLabel(m))}</span>` : ''}${ffKind(m) === 'odd' ? ` · <span class="tag warn" title="De federatie rekent deze match als forfait (${esc(ffWho(m))}), maar de site toont de gespeelde score. Mogelijk wordt dit nog aangepast.">forfait? ⚠</span>` : (st => st.k === 'play' || st.k === 'plan' ? '' : ` · <span class="tag"${st.tip ? ` title="${esc(st.tip)}"` : ''}>${esc(st.t)}</span>`)(matchStatus(m))}${m.per && (m.per[4] || m.per[9]) ? ' · strafslagen' : m.per && (m.per[3] || m.per[8]) ? ' · verlenging' : ''}${extra ? ' · ' + extra : ''}</span></div>`;
}
function bindMatchRows(el) { $$('.mrow', el).forEach(r => { const go = () => openMatch(+r.dataset.m); r.setAttribute('role', 'button'); r.onclick = go; r.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; }); }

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
const seasonIdOpen = s => D.matches.some(m => m.s === s && !m.pl && !m.ff && m.d >= today());  // a season (id) still has matches to play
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
  const unplayed = regs.reduce((a, x) => a + x.rm.filter(m => !m.pl && !m.ff).length, 0);  // past regular matches without a result (e.g. a stopped season)
  return { s, tid, P, podium, podSrc, src, final, moves, open, ko, season: s.season, unplayed };
}
// place (0-2) of a team on the podium for the honours: official, or filled from the results in a series for which the
// federation published prizes. A podium derived where it published nothing (stopped COVID seasons, U10) is no title.
function honourPlace(e, name) { const i = e.podium.indexOf(name); return i >= 0 && (e.podSrc[i] === 'officieel' || (e.P && !e.unplayed)) ? i : -1; }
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
  const note = `<p class="note">${e.src === 'officieel' ? 'Podium, topschutter en beste keeper: officieel, uit de prijzenlijst van de federatie.' : e.src === 'deels officieel' ? 'Podium deels officieel (prijzenlijst van de federatie); de plaats met “afgeleid” ontbreekt in die lijst of klopt er niet en is afgeleid uit de uitslagen.' : e.src ? `Podium ${esc(e.src)}; de federatie publiceerde voor deze reeks geen podium.` : ''} ${e.final && e.final.some(x => x.how.startsWith('play-offs')) ? 'Plaatsen na het podium: play-offploegen eerst, daarna de reguliere competitie.' : ''} ${e.unplayed && !e.open ? `<b>${e.unplayed} match${e.unplayed === 1 ? '' : 'en'} van de reguliere competitie zonder uitslag</b> (afgelast of stopgezet seizoen?): een afgeleide plaats is dan geen officiële titel. ` : ''}“Volgend seizoen” is vastgesteld uit de reeks waarin de ploeg het volgende seizoen effectief speelt: dat omvat promotie en degradatie, maar ook vrijwillige keuzes, inschrijvingen en herindelingen van de reeksen.</p>`;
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
    parts.push(`<div class="card"><h3>${esc(s?.norm || '')} · ${esc(seasonName(rm[0].s))}${r && r.name && r.name !== s?.name ? ` <small>${esc(r.name)}</small>` : ''}${rm[0].fase !== 'regulier' ? ` <span class="tag">${esc(faseName(rm[0].fase))}</span>` : ''} <small>${played(rm).length} gespeeld${left ? `, ${left} te spelen` : ''}${nores ? `, ${nores} zonder uitslag` : ''}</small></h3>${t.html}${oddNote}${KL_DEV[rid] && !analytic ? `<p class="note"><b>Volgorde wijkt af van de federatie.</b> ${esc(KL_DEV[rid])} <a href="methodologie.html#m-volgorde-bij-gelijke-punten">Methodologie</a></p>` : ''}</div>`);
  });
  const nOdd = ms.filter(m => ffKind(m) === 'odd').length;
  const ffTool = nOdd ? `<div class="tools"><label class="muted" for="ffmode">Forfaits met gespeelde score (${nOdd})</label><select id="ffmode"><option value="fed">tellen als forfait (zoals federatie)</option><option value="veld">tellen met gespeelde score</option></select></div>` : '';
  const sideTool = `<div class="tools"><label class="muted" for="klside">Matchen</label><select id="klside"><option value="all">alle (officieel klassement)</option><option value="home">enkel thuismatchen</option><option value="away">enkel uitmatchen</option></select><span class="muted">Vorm: laatste 5 matchen, oudste links.</span></div>`;
  const kind = analytic
    ? '<p class="cov info" role="note"><b>Analytische rangschikking</b> — berekend over de gekozen periode, enkel thuis- of uitmatchen, of met gespeelde scores bij forfaits; dit is niet het officiële klassement. Volgorde: punten, doelsaldo, goals.</p>'
    : '<p class="note" style="margin-bottom:12px">Per reeks staat bovenaan de <b>eindstand</b> (officieel podium, eindrangschikking en wie volgend seizoen in welke reeks speelt), daarna elke fase apart. Play-offs en promotie/degradatie in knock-outvorm staan als schema. Klassement per fase berekend uit de uitslagen: 2 punten voor winst, 1 voor gelijkspel, forfait = 0-5. Bij gelijke punten: meeste overwinningen, dan het onderlinge resultaat (als die ploegen even vaak tegen elkaar speelden), dan doelsaldo en gemaakte goals — zoals de federatie. Strafpunten of bonussen die de federatie apart toekent, zitten er niet in.</p>';
  const firstRm = byRound.get(rounds[0]), cc = firstRm && serMap.get(firstRm[0].t)?.norm !== 'Cup' && firstRm.some(m => m.pl) ? competitionCards(firstRm) : { html: '', bind: () => {} };
  el.innerHTML = sideTool + ffTool + kind + parts.slice(0, 2).join('') + cc.html + parts.slice(2).join('') + (rounds.length > 40 ? `<p class="muted">Eerste 40 van ${rounds.length} klassementen getoond; verfijn met seizoen of reeks.</p>` : '');
  tables.forEach(t => t.bind(el)); cc.bind(el); bindMatchRows(el);
  $$('a[data-p]', el).forEach(a => a.onclick = e => { e.preventDefault(); openProfile(+a.dataset.p); });
  $('#klside').value = sortState.klside || 'all'; $('#klside').onchange = e => { sortState.klside = e.target.value; render(); };
  if ($('#ffmode')) { $('#ffmode').value = F.ffField ? 'veld' : 'fed'; $('#ffmode').onchange = e => { F.ffField = e.target.value === 'veld'; onFilter(); }; }
  $$('.ffnote a[data-m]', el).forEach(a => a.onclick = e => { e.preventDefault(); openMatch(+a.dataset.m); });
};

V.matchen = async (el) => {
  // upcoming matches: the next one first; played matches: the most recent first
  const t0 = today(), next = m => (!m.pl || ffAhead(m)) && m.d >= t0;  // a forfeit registered ahead stays under the calendar, marked
  const ms = filtered();
  const up = ms.filter(next).sort((a, b) => a.d - b.d || a.tm.localeCompare(b.tm));
  const past = ms.filter(m => !next(m)).sort((a, b) => b.d - a.d || b.tm.localeCompare(a.tm));
  const st = sortState.matchen || (sortState.matchen = { page: 0, q: '', only: 'all' });
  const q = fold(st.q);
  const qOk = m => !q || fold(teamName(m.h)).includes(q) || fold(teamName(m.a)).includes(q);
  const upQ = up.filter(qOk);
  // "all": the next 10 matches on top, then the results; the full calendar is under "Nog te spelen"
  const list = st.only === 'next' ? upQ : st.only === 'played' ? past.filter(m => m.pl && qOk(m)) : [...upQ.slice(0, 10), ...past.filter(qOk)];
  const per = 60, pages = Math.ceil(list.length / per); st.page = Math.min(st.page, Math.max(0, pages - 1));
  const shown = list.slice(st.page * per, st.page * per + per);
  el.innerHTML = `<div class="tools"><input type="search" id="mq" placeholder="Zoek ploeg…" value="${esc(st.q)}" aria-label="Zoek ploeg"><select id="monly" aria-label="Status"><option value="all">Alle matchen</option><option value="played">Gespeeld</option><option value="next">Nog te spelen</option></select>${up.length ? '<button class="btn" id="mics" title="Download de nog te spelen matchen van deze selectie als agenda-bestand (Apple, Google, Outlook)">Kalender (.ics)</button>' : ''}<span class="muted">${list.length} matchen${st.only === 'all' && upQ.length > 10 ? ` · de eerstvolgende 10 van ${upQ.length} nog te spelen matchen staan bovenaan; kies "Nog te spelen" voor de hele kalender` : ''}</span></div>
  <div class="card" style="padding:4px 8px">${shown.map((m, i) => { const lab = x => next(x) ? 'Nog te spelen · eerstvolgende eerst' : 'Gespeeld · meest recente eerst'; const g = lab(m); const pg = i ? lab(shown[i - 1]) : ''; return (g !== pg && st.only === 'all' ? `<h3 style="margin:10px 4px 4px;font-size:14px">${g}</h3>` : '') + matchRow(m); }).join('') || '<div class="empty">Geen matchen.</div>'}</div>
  ${pages > 1 ? `<div class="pager"><button class="btn" id="mp" ${st.page ? '' : 'disabled'}>Vorige</button><span class="muted">pagina ${st.page + 1} van ${pages}</span><button class="btn" id="mn" ${st.page < pages - 1 ? '' : 'disabled'}>Volgende</button></div>` : ''}`;
  $('#monly').value = st.only;
  if ($('#mics')) $('#mics').onclick = () => downloadIcs(upQ.filter(m => !m.ff));
  $('#mq').oninput = e => { st.q = e.target.value; st.page = 0; clearTimeout(st.t); st.t = setTimeout(() => { render(); requestAnimationFrame(() => { const i = $('#mq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 250); };
  $('#monly').onchange = e => { st.only = e.target.value; st.page = 0; render(); };
  if ($('#mp')) { $('#mp').onclick = () => { st.page--; render(); }; $('#mn').onclick = () => { st.page++; render(); }; }
  bindMatchRows(el);
};

// attack against defence: goals for (x) and against (y) per match, with the averages of the selection
function gfgaCard(tt) {
  const rows = tt.filter(t => t.gp >= 3).map(t => ({ n: t.name, x: t.gf / t.gp, y: t.ga / t.gp, gp: t.gp }));
  if (rows.length < 3) return '';
  const gp = rows.reduce((a, r) => a + r.gp, 0), ax = rows.reduce((a, r) => a + r.x * r.gp, 0) / gp, ay = rows.reduce((a, r) => a + r.y * r.gp, 0) / gp;
  const W = 640, H = 380, L = 44, R = 16, T = 14, B = 40;
  const mxX = Math.max(...rows.map(r => r.x)) * 1.08, mxY = Math.max(...rows.map(r => r.y)) * 1.08;
  const X = v => L + v / mxX * (W - L - R), Y = v => T + v / mxY * (H - T - B);  // y grows downwards: fewer goals against = higher
  const tk = (mx) => { const st = mx > 8 ? 2 : 1; const a = []; for (let v = 0; v <= mx; v += st) a.push(v); return a; };
  const grid = tk(mxX).map(v => `<line x1="${X(v)}" x2="${X(v)}" y1="${T}" y2="${H - B}" stroke="var(--line)"/><text x="${X(v)}" y="${H - B + 14}" text-anchor="middle">${v}</text>`).join('')
    + tk(mxY).map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join('');
  const avg = `<line x1="${X(ax)}" x2="${X(ax)}" y1="${T}" y2="${H - B}" stroke="var(--mute)" stroke-dasharray="4 4"/><line x1="${L}" x2="${W - R}" y1="${Y(ay)}" y2="${Y(ay)}" stroke="var(--mute)" stroke-dasharray="4 4"/>`;
  const lbl = rows.length <= 12;
  // labels: try right, left, then a little lower/higher, so they overlap neither other labels nor points
  const pts = rows.map(r => [X(r.x), Y(r.y)]), boxes = [], cw = 5.6;
  const hit = (b1) => boxes.some(b2 => b1.x1 < b2.x2 && b2.x1 < b1.x2 && b1.y1 < b2.y2 && b2.y1 < b1.y2) || pts.some(([px, py]) => px > b1.x1 - 4 && px < b1.x2 + 4 && py > b1.y1 - 4 && py < b1.y2 + 4);
  const place = (cx, cy, txt) => { const w = txt.length * cw;
    for (const dy of [0, 12, -12, 24, -24, 36, -36]) for (const side of [1, -1]) { const x1 = side > 0 ? cx + 9 : cx - 9 - w, b1 = { x1, x2: x1 + w, y1: cy + dy - 8, y2: cy + dy + 3 };
      if (x1 < L || b1.x2 > W - R || b1.y1 < T || b1.y2 > H - B) continue; if (!hit(b1)) { boxes.push(b1); return { x: side > 0 ? cx + 9 : cx - 9, y: cy + dy + 1, a: side > 0 ? 'start' : 'end', dy }; } }
    return null; };
  const dots = [...rows].sort((a, b) => b.x - a.x).map(r => { const cx = X(r.x), cy = Y(r.y), t = `${r.n}: ${nl(r.x, 1)} voor, ${nl(r.y, 1)} tegen per match (${r.gp} M)`;
    const nm = r.n.length > 24 ? r.n.slice(0, 23) + '…' : r.n, at = lbl ? place(cx, cy, nm) : null;
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5" fill="var(--c1)" stroke="var(--panel)" stroke-width="2"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="12" fill="transparent" tabindex="0" data-t="${esc(t)}"><title>${esc(t)}</title></circle>${at && at.dy ? `<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(at.x + (at.a === 'start' ? -2 : 2)).toFixed(1)}" y2="${(at.y - 3).toFixed(1)}" stroke="var(--mute)" stroke-width="1"/>` : ''}${at ? `<text x="${at.x.toFixed(1)}" y="${at.y.toFixed(1)}" text-anchor="${at.a}" class="lbl">${esc(nm)}</text>` : ''}`; }).join('');
  const series = new Set(played(filtered()).map(m => serMap.get(m.t)?.norm)).size;
  return `<div class="card"><h3>Aanval tegenover verdediging</h3>${cap('Elke ploeg is een punt: rechts = veel goals per match, hoger = weinig tegengoals per match. Rechtsboven combineert een sterke aanval met een sterke verdediging. De stippellijnen zijn de gemiddelden van de selectie (gewogen naar matchen).')}
    <svg class="spark multi" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(rows.map(r => `${r.n}: ${nl(r.x, 1)} voor, ${nl(r.y, 1)} tegen`).join('; '))}">${grid}${avg}${dots}
    <text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle">goals voor per match →</text><text x="12" y="${T + 6}" transform="rotate(90 12 ${T + 6})">tegengoals per match →</text></svg><p class="mtip" id="gtip" aria-live="polite"></p>
    <p class="note">Ploegen met minstens 3 matchen in de selectie; forfaits tellen als 0-5 zoals in het klassement. ${series > 1 ? '<b>Je selectie bevat meerdere reeksen:</b> kies één reeks om ploegen van hetzelfde niveau te vergelijken. ' : ''}Waarden ook in de tabel hierboven (Voor/Tegen, "Per match").</p></div>`;
}
V.ploegen = async (el) => {
  if (F.teams.size === 1) return teamDashboard(el, [...F.teams][0]);
  const ms = filtered();
  const tt = teamTable(ms); const ev = teamEventStats(ms);
  for (const t of tt) { const e = ev.get(t.name) || {}; Object.assign(t, { pen: e.pen || 0, pim: e.pim || 0, ppg: e.ppg || 0, drawn: e.drawn || 0, taken: e.taken || 0, ppga: e.ppga || 0, shg: e.shg || 0, sa: e.sa || 0, sv: e.sv || 0, evm: e.evm || 0, pseas: e.seas ? e.seas.size : 0 }); t.gd = t.gf - t.ga; t.ppp = t.drawn ? t.ppg / t.drawn : null; t.pkv = t.taken ? t.ppga / t.taken : null; t.ppm = t.gp ? t.pts / t.gp : 0; t.svp = t.sa ? t.sv / t.sa : null; t.sapm = e.svm ? t.sa / e.svm : null; t.nseas = t.seasons.size; t.ppct = t.gp ? t.pts / (2 * t.gp) : null; }
  const cols = relCols([
    { k: 'name', h: 'Ploeg', l: true, asc: true },
    { k: 'nseas', h: 'Seiz.', title: 'Aantal seizoenen in de selectie' },
    { k: 'gp', h: 'M' }, { k: 'w', h: 'W', rel: 'pct' }, { k: 'd', h: 'G', rel: 'pct' }, { k: 'l', h: 'V', rel: 'pct', asc: true },
    { k: 'gf', h: 'Voor', rel: 'pm' }, { k: 'ga', h: 'Tegen', asc: true, rel: 'pm' }, { k: 'gd', h: '+/-', rel: 'pm', f: r => (r.gd > 0 ? '+' : '') + r.gd },
    { k: 'pts', h: 'Pnt', b: true }, { k: 'ppm', h: 'Pnt/M', b: F.rel, f: r => nl(r.ppm, 2) },
    { k: 'ppct', h: 'Pnt %', title: 'Behaalde punten in procent van het maximum (2 per match)', f: r => r.ppct == null ? '–' : nl(r.ppct * 100, 0) + '%' },
    { k: 'ppp', h: 'PP-goals/straf', title: 'Eigen powerplaygoals per bankstraf van de tegenstander (2, 2+2, 5 min en matchstraffen; geen 10 min). Geen percentage geslaagde powerplays: de bron geeft niet aan wanneer een straf eindigt.', f: r => r.ppp == null ? '–' : nl(r.ppp, 2) },
    { k: 'pkp', h: 'PP-tegengoals/straf', title: 'Powerplaygoals van de tegenstander per eigen bankstraf (lager = beter). Benadering, geen gemeten boxplaypercentage: een 2+2-straf telt als één straf maar kan twee tegengoals opleveren.', asc: true, v: r => r.pkv, f: r => r.pkv == null ? '–' : nl(r.pkv, 2) },
    { k: 'shg', h: 'SHG', title: 'Goals in ondertal', rel: 'pm', den: 'evm' },
    { k: 'pim', h: 'Strafmin.', asc: true, rel: 'pm', den: 'evm' }, { k: 'svp', h: 'Redd. %', f: r => r.svp == null ? '–' : nl(r.svp * 100, 1) + '%' },
    { k: 'sapm', h: 'Schoten tegen/M', asc: true, f: r => r.sapm == null ? '–' : nl(r.sapm, 1) },
  ]);
  const cmp = compareCard(ms);
  const t = table('ploegen' + (F.rel ? 'R' : ''), cols, tt, { key: F.rel ? 'ppm' : 'pts', click: r => { F.teams.clear(); F.teams.add(r.name); W.team.summary(); onFilter(); } });
  const per = tt.filter(x => x.gf).sort((a, b) => F.rel ? (b.gf / b.gp) - (a.gf / a.gp) : b.gf - a.gf); const nSel = selSeasons(ms);
  const nSeas = new Set(played(ms).map(m => m.s)).size;
  const uneven = nSeas > 1 && tt.some(x => x.nseas < nSeas);
  el.innerHTML = covNote(ms, ['pen', 'sv']) + `<div class="tools">${relToggle()}<button class="btn" id="cp">Kopieer als CSV</button><span class="muted">Klik op een ploeg om de hele pagina op die ploeg te filteren. Dit is een analytische rangschikking over de hele selectie, geen officieel klassement (zie Klassement).</span></div>${uneven && !F.rel ? '<p class="note" style="margin:-4px 0 10px">Niet alle ploegen speelden elk seizoen van deze selectie (zie Seiz.). Kies "Per match" om eerlijk te vergelijken.</p>' : ''}<div class="card">${t.html}${REL_NOTE}</div>
  ${favCard()}
  ${cmp.html}
  ${gfgaCard(tt)}
  ${defScatter(compTeams(ms).filter(r => !F.teams.size || F.teams.has(r.name)), null, DASH_MIN)}
  <div class="grid2"><div class="card"><h3>Goals per periode <small>voor (donker) en tegen (licht)${F.rel ? ', per match' : ''}</small></h3>${cap('Gescoorde (donker) en tegendoelpunten (licht) per ploeg; rechts de goals voor per periode.')}${bars(per.map(x => { const d = F.rel ? x.gp : 1; return { n: x.name, v: (x.per[0] + x.per[1] + x.per[2]) / d, v2: (x.pga[0] + x.pga[1] + x.pga[2]) / d, x, d, sub: ctx(x.gp, x.nseas, nSel) }; }), { fmt: (v, i) => [0, 1, 2].map(k => `${k + 1}e ${F.rel ? nl(i.x.per[k] / i.d, 2) : i.x.per[k]}`).join(' · ') })}</div>
  <div class="card"><h3>Strafminuten${F.rel ? ' per match' : ''}</h3>${cap('Strafminuten per ploeg, enkel uit matchen met strafregistratie (vanaf 2013-14).')}${bars([...tt].filter(x => x.evm).map(x => ({ n: x.name, v: F.rel ? x.pim / x.evm : x.pim, sub: ctx(x.evm, x.pseas, selSeasons(ms, true)) })).sort((a, b) => b.v - a.v), { fmt: v => F.rel ? nl(v, 1) : v })}</div></div>`;
  const fl = flowTable(ms); const hh = h2hBlock(ms);
  el.insertAdjacentHTML('beforeend', `<div class="card"><h3>Wedstrijdverloop</h3>${cap('Hoe ploegen omgaan met voorsprong en achterstand: wie scoort eerst, wat levert dat op, en wat gebeurt er in de slotfase en in nipte matchen.')}${fl.html}<p class="note">1e goal = matchen waarin de ploeg de eerste goal maakte (enkel matchen met tijdstippen). W na 1e = winstpercentage in die matchen. Pnt na 0-1 = punten per match nadat de tegenstander eerst scoorde (2 = altijd gewonnen). Na 2 per. = stand na twee periodes: winst % bij voorsprong, punten per match bij achterstand. Nipt = eindscore met hoogstens 1 goal verschil (W-G-V). Slot = goals voor en tegen in de laatste 5 minuten van de 3e periode. Getal tussen haakjes = aantal matchen.</p></div>${hh.html}`);
  t.bind(el); fl.bind(el); hh.bind(el); cmp.bind(el); bindFav(el); bindRel(el); $('#cp').onclick = () => copyCsv(cols, tt).then(() => $('#cp').textContent = 'Gekopieerd', () => $('#cp').textContent = 'Kopiëren mislukt');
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
    const e = m0.fase === 'beker' ? null : endOfSeason(m0.t), pi = e ? honourPlace(e, name) : -1, medal = pi >= 0 ? String(pi + 1) : null, fin = e?.final?.find(x => x.name === name);
    return { s: m0.s, ser: serMap.get(m0.t)?.norm || '', fase: faseLabel(m0), pos: i >= 0 ? `${i + 1}/${tab.length}` : '', end: medal ? ['🥇 kampioen', '🥈 2e', '🥉 3e'][medal - 1] + (e.podSrc[pi] === 'afgeleid' ? '*' : '') : fin ? `${fin.pos}e` : '', mv: nextMove(name, m0.s), gp: arr.length, pts: arr.reduce((a, x) => a + (x.r === 'W' ? 2 : x.r === 'D' ? 1 : 0), 0) }; }).filter(x => x.ser !== 'Cup');
  const honours = [...new Set(D.matches.filter(m => teamName(m.h) === name || teamName(m.a) === name).map(m => m.t))]
    .map(t => { const e = endOfSeason(t), i = e ? honourPlace(e, name) : -1; return i < 0 ? null : { k: String(i + 1), ser: serMap.get(t), der: e.podSrc[i] !== 'officieel' }; })
    .filter(x => x && x.ser).sort((a, b) => seasonYear(b.ser.season) - seasonYear(a.ser.season) || a.k - b.k);
  const last10 = res.slice(-10);
  const rec = (lab, val, m) => `<div><span class="muted">${lab}</span><b>${val}</b>${m ? `<span class="muted">${dstr(m.d)} · ${esc(teamName(m.h))} – ${esc(teamName(m.a))}</span>` : ''}</div>`;
  return `<div class="card"><h3>Ploegprofiel: ${esc(name)} <small>alle seizoenen in de databank</small></h3>${cap('Vorm, reeksen en records van deze ploeg over haar hele geschiedenis, los van de seizoenfilter.')}
  <p style="margin:0 0 10px">Vorm (laatste 10, oudste → recentste): ${last10.map(x => resPill(x.r)).join(' ')}</p>
  <div class="rec">${rec('Langste winstreeks', ws.n, ws.m)}${rec('Langste reeks zonder verlies', unb)}${rec('Langste verliesreeks', ls.n, ls.m)}${bigW ? rec('Grootste overwinning', `${bigW.f}-${bigW.a}`, bigW.m) : ''}${bigL ? rec('Zwaarste nederlaag', `${bigL.f}-${bigL.a}`, bigL.m) : ''}${rec('Matchen in de databank', all.length)}</div>
  ${honours.length ? `<p style="margin:12px 0 0"><span class="muted">Erelijst:</span> ${honours.map(x => `${['🥇', '🥈', '🥉'][x.k - 1]} ${esc(x.ser.norm)} ${esc(seasonName(x.ser.season))}${x.der ? '*' : ''}`).join(' · ')}${honours.some(x => x.der) ? '<br><small class="muted">* afgeleid uit de uitslagen: deze plaats ontbreekt in de prijzenlijst van de federatie of klopt er niet, zoals bij de eindstand in Klassement. Seizoenen waarvoor de federatie geen prijzen publiceerde (zoals de stopgezette coronaseizoenen) tellen niet mee.</small>' : ''}</p>` : ''}
  <h3 style="margin-top:14px">Seizoen per seizoen</h3>${cap('Reeks, plaats in de laatste fase die de ploeg dat seizoen speelde, eindplaats (na play-offs) en de reeks van het volgende seizoen.')}
  <div class="scroll"><table><thead><tr><th class="l">Seizoen</th><th class="l">Reeks</th><th class="l">Laatste fase</th><th>Plaats</th><th>Eindplaats</th><th class="l">Volgend seiz.</th><th>M</th><th>Pnt/M</th></tr></thead><tbody>${path.sort((a, b) => bySeason2(b.s, a.s)).map(x => `<tr><td class="l">${esc(seasonName(x.s))}</td><td class="l">${esc(x.ser)}</td><td class="l">${esc(x.fase || 'reguliere competitie')}</td><td>${esc(x.pos || '–')}</td><td>${esc(x.end || '–')}</td><td class="l">${moveTag(x.mv) || '–'}</td><td>${x.gp}</td><td>${nl(x.pts / x.gp, 2)}</td></tr>`).join('')}</tbody></table></div>${path.some(x => x.end.endsWith('*')) ? '<p class="note">* afgeleid uit de uitslagen: deze plaats ontbreekt in de prijzenlijst van de federatie.</p>' : ''}</div>`;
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
  const ps = playerStats(filtered()).filter(p => p.gp >= st.min && (!st.q || fold(p.name).includes(fold(st.q)) || fold(p.team).includes(fold(st.q))) && (p.gp > p.gk || p.g || p.a || p.pen));
  ps.forEach((p, i) => p.i = i);
  const cols = relCols([
    { k: 'name', h: 'Speler', l: true, asc: true, f: r => `<b>${esc(r.name)}</b>` },
    { k: 'team', h: 'Ploeg', l: true, asc: true },
    { k: 'nseas', h: 'Seiz.', title: 'Aantal seizoenen in de selectie' },
    { k: 'gp', h: 'M' },
    { k: 'part', h: 'Deelname', title: 'Geregistreerde deelname: matchen van de speler (opstelling of verslag) ÷ alle matchen van zijn ploeg(en) in de selectie', f: r => r.part == null ? '–' : nl(r.part * 100, 0) + '%' },
    { k: 'g', h: 'G', rel: 'pm' }, { k: 'a', h: 'A', rel: 'pm' }, { k: 'pts', h: 'Pnt', b: !F.rel, rel: 'pm' },
    ...(F.rel ? [] : [{ k: 'ppm', h: 'Pnt/M', f: r => nl(r.ppm, 2) }]),
    { k: 'ppg', h: 'PPG', title: 'Goals in powerplay', rel: 'pm', den: 'codeM' }, { k: 'shg', h: 'SHG', title: 'Goals in ondertal', rel: 'pm', den: 'codeM' }, { k: 'gwg', h: 'GWG', title: 'Beslissende goal', rel: 'pm', den: 'gwgM' },
    { k: 'pen', h: 'Str.', rel: 'pm', den: 'penM' }, { k: 'pim', h: 'PIM', title: 'Strafminuten (B2=2, P10=10, MP=25)', rel: 'pm', den: 'penM' }, { k: 'mvp', h: 'MVP', rel: 'pm', den: 'mvpM' },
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
  const perCode = new Map();  // per penalty code: who (players) and which teams
  const byType = new Map(), byReason = new Map(), byPer = [0, 0, 0, 0], buck = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  let n = 0, evm = 0;
  for (const m of ms) { const ev = D.ev.get(m.id); if (!ev) continue; let any = false;
    for (const e of ev) { if (e[1] !== 'P' || !teamOk(e[4])) continue; any = true; n++; const tk = e[8] + '|' + (editionFor(m.d)?.editie || ''); byType.set(tk, (byType.get(tk) || 0) + 1);
      const ci = codeInfo(e[9], m.d); const key = e[9] || '?'; if (!byReason.has(key)) byReason.set(key, { n: 0, names: new Map(), rules: new Map() }); const br = byReason.get(key); br.n++; br.names.set(ci.name, (br.names.get(ci.name) || 0) + 1);
      { const pc = perCode.get(key) || (perCode.set(key, { pl: new Map(), tm: new Map() }), perCode.get(key)); const tn = e[4] ? teamName(e[4]) : ''; if (tn) pc.tm.set(tn, (pc.tm.get(tn) || 0) + 1); if (e[5]) { const x = pc.pl.get(e[5]) || (pc.pl.set(e[5], { id: e[5], n: 0, pim: 0, teams: new Map() }), pc.pl.get(e[5])); x.n++; x.pim += penMin(e[8]); if (tn) x.teams.set(tn, (x.teams.get(tn) || 0) + 1); } } if (ci.rule) br.rules.set(ci.ed, ci.rule); eds.set(ci.ed, (eds.get(ci.ed) || 0) + 1); if (e[2] >= 1 && e[2] <= 3) { byPer[e[2] - 1]++; buck[e[2] - 1][Math.min(3, Math.floor(e[3] / 300))]++; } else if (e[2] === 4) byPer[3]++; }
    if (ev.length && D.penSeason.has(m.s)) evm++; }
  const ps = playerStats(ms).filter(p => p.pen).sort((a, b) => b.pim - a.pim || b.pen - a.pen);
  const tt = teamEventStats(ms);
  const nPen = selSeasons(ms, true);
  const teams = [...tt].filter(([k, o]) => (!F.teams.size || F.teams.has(k)) && o.evm).map(([k, o]) => ({ n: k, v: F.rel ? (o.evm ? o.pim / o.evm : 0) : o.pim, o, sub: ctx(o.evm, o.seas.size, nPen) })).sort((a, b) => b.v - a.v);
  const reasons = [...byReason].sort((a, b) => b[1].n - a[1].n).map(([k, r]) => ({ n: (/^\d+$/.test(k) ? k + ' ' : '') + [...r.names.keys()].join(' → '), v: r.n }));
  const multiEd = [...eds.keys()].filter(Boolean).length > 1;
  const cols = [{ k: 'name', h: 'Speler', l: true, asc: true, f: r => `<b>${esc(r.name)}</b>` }, { k: 'team', h: 'Ploeg', l: true, asc: true }, { k: 'gp', h: 'M' }, { k: 'pen', h: 'Straffen', rel: 'pm', den: 'penM' }, { k: 'pim', h: 'PIM', b: true, rel: 'pm', den: 'penM' }, ...(F.rel ? [] : [{ k: 'ppm2', h: 'Straffen/M', title: 'Straffen per match met strafregistratie', v: r => r.penM ? r.pen / r.penM : null, f: r => r.penM ? nl(r.pen / r.penM, 2) : NA }])];
  const rcols = relCols(cols);
  const t = table('straffen' + (F.rel ? 'R' : ''), rcols, ps.filter(p => !F.rel || p.gp >= 5), { key: 'pim', click: r => openProfile(r.id), limit: 50 });
  const PT = penTotals(ms);
  if (!PT.matches) { el.innerHTML = covNote(ms, ['pen']) + '<div class="empty"><b>Straffen niet geregistreerd</b> in deze selectie. De federatie registreert straffen in de matchverslagen pas vanaf 2013-14: voor oudere matchen is het aantal onbekend, niet nul.</div>'; return; }
  const codeSel = codeCard(perCode, byReason, PT, tt);
  el.innerHTML = covNote(ms, ['pen']) + `<div class="kpis"><div class="kpi"><div class="num">${fmtInt(PT.n)}</div><div class="l">straffen in ${fmtInt(PT.matches)} matchen met strafregistratie</div></div><div class="kpi"><div class="num">${nl(PT.n / PT.matches)}</div><div class="l">straffen per match</div></div>${(() => { const agg = new Map(); for (const [tk, v] of byType) { const [p, ed] = tk.split('|'); const lbl = penTypeName(p, toInt((RULES?.edities.find(x => x.editie === ed) || {}).geldig_vanaf || '0')); agg.set(lbl, (agg.get(lbl) || 0) + v); } return [...agg].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `<div class="kpi"><div class="num">${v}</div><div class="l">${esc(k)}</div></div>`).join(''); })()}</div>
  ${multiEd ? `<div class="cov" role="note"><b>Je selectie loopt over meerdere IFF-spelregeledities (${[...eds.keys()].filter(Boolean).sort().join(', ')})</b><ul><li>Elke straf staat onder de officiële naam van de editie die gold op de matchdatum. Waar een code van naam veranderde, staat "oud → nieuw".</li><li>Sommige codes kregen een andere betekenis (bv. 302 was "Match penalty 2" en is sinds juli 2022 "Match penalty"). Zie Spelregeledities onderaan.</li></ul></div>` : ''}
  <div class="grid2"><div class="card"><h3>Soort fout <small>officiële IFF-benaming</small></h3>${cap('Hoe vaak elke strafcode voorkwam, met de naam uit de IFF-spelregels die gold op de matchdatum, en het aandeel in alle straffen.')}${bars(reasons, { fmt: v => `${v} (${pct(v, n)})` })}</div>
  ${codeSel.html}
  ${penEvoCard(ms)}
  <div class="card"><h3>Strafminuten per ploeg${F.rel ? ' <small>per match met verslag</small>' : ''}</h3>${cap('Strafminuten per ploeg. Onder de naam: matchen met strafregistratie en in hoeveel van de seizoenen van de selectie de ploeg meedeed. Vergelijk bij ongelijke aantallen best "per match".')}${bars(teams, { fmt: (v, i) => F.rel ? `${nl(v, 1)} min/M` : `${v} min · ${i.o.pen}×` })}</div>
  <div class="card"><h3>Wanneer vallen de straffen?</h3>${cap('Aantal straffen per blok van 5 minuten in elke periode.')}${n ? hist([0, 1, 2].map(p => ({ label: `${p + 1}e periode`, cells: buck[p].map((v, i) => ({ l: i < 3 ? `${p + 1}.${i * 5}` : `${p + 1}.15+`, v })) }))) + `<p class="note">Per periode: ${PT.per.slice(0, 3).map((v, i) => `${i + 1}e ${fmtInt(v)}`).join(' · ')}${PT.per[3] ? ` · verlenging ${PT.per[3]}` : ''}${PT.per[4] ? ` · zonder tijdstip ${PT.per[4]}` : ''} (samen ${fmtInt(PT.n)}).</p>` : '<p class="muted">Geen straffen.</p>'}</div>
  <div class="card"><h3>Meest bestrafte spelers${F.rel ? ' <small>per match, min. 5 matchen</small>' : ''}</h3>${cap('Spelers gerangschikt op strafminuten (PIM). Klik voor het spelersprofiel.')}${t.html}</div></div>
  ${rulesCard(byReason, eds)}`;
  el.insertAdjacentHTML('afterbegin', `<div class="tools">${relToggle()}</div>`);
  t.bind(el); bindRel(el); codeSel.bind(el); bindPenEvo(el);
};
// per penalty code: who got it (players) and which teams have the largest share. Teams also per 10 matches with
// penalty registration (more matches = more penalties) and relative to their own penalties
function codeCard(perCode, byReason, PT, tt) {
  const codes = [...byReason].sort((a, b) => b[1].n - a[1].n);
  if (!codes.length) return { html: '', bind: () => {} };
  const st = sortState.penCode || (sortState.penCode = { c: null });
  if (!perCode.has(st.c)) st.c = codes[0][0];
  const label = k => (/^\d+$/.test(k) ? k + ' ' : k === '?' ? '' : k + ' ') + [...byReason.get(k).names.keys()].join(' → ');
  const pc = perCode.get(st.c), tot = byReason.get(st.c).n;
  const teams = [...pc.tm].map(([n, v]) => { const o = tt.get(n) || {}; const all = o.pen || 0;
    return { n, v, sh: v / tot, per10: o.evm ? v / o.evm * 10 : null, evm: o.evm || 0, own: all ? v / all : null, idx: all ? (v / all) / (tot / PT.n) : null }; });
  const pls = [...pc.pl.values()].map(x => ({ ...x, name: playerName(x.id), team: [...x.teams].sort((a, b) => b[1] - a[1]).map(t => t[0]).join(', '), sh: x.n / tot }));
  const noTeam = tot - teams.reduce((a, t) => a + t.v, 0), noPlayer = tot - pls.reduce((a, p) => a + p.n, 0);
  const tp = table('codeP', [
    { k: 'name', h: 'Speler', l: true, asc: true, f: r => `<b>${esc(r.name)}</b>` }, { k: 'team', h: 'Ploeg', l: true, asc: true, m: false },
    { k: 'n', h: 'Aantal', b: true }, { k: 'sh', h: 'Aandeel', title: 'Aandeel van de speler in alle straffen met deze code in de selectie', f: r => nl(r.n / tot * 100, 1) + '%' },
    { k: 'pim', h: 'Strafmin.', m: false }], pls, { key: 'n', click: r => openProfile(r.id), limit: 15 });
  const tq = table('codeT', [
    { k: 'n', h: 'Ploeg', l: true, asc: true, f: r => `<b>${esc(r.n)}</b>` }, { k: 'v', h: 'Aantal', b: true },
    { k: 'sh', h: 'Aandeel', title: 'Aandeel van de ploeg in alle straffen met deze code in de selectie', f: r => pct(r.v, tot) },
    { k: 'per10', h: 'Per 10 M', title: 'Straffen met deze code per 10 matchen met strafregistratie van de ploeg (eerlijker bij ongelijke aantallen matchen)', v: r => r.per10, f: r => r.per10 == null ? '–' : nl(r.per10, 1) },
    { k: 'own', h: 'Van eigen straffen', title: 'Welk deel van alle straffen van de ploeg deze code heeft', m: false, v: r => r.own, f: r => r.own == null ? '–' : nl(r.own * 100, 0) + '%' },
    { k: 'idx', h: 'Relatief', title: 'Deel van de eigen straffen met deze code, gedeeld door hetzelfde deel over alle ploegen. Boven 1,0: deze fout komt bij de ploeg verhoudingsgewijs vaker voor dan gemiddeld. Bij weinig straffen weinig betekenisvol.', m: false, v: r => r.idx, f: r => r.idx == null ? '–' : nl(r.idx, 2) }],
    teams, { key: 'v', limit: 15 });
  const opts = codes.map(([k, r]) => `<option value="${esc(k)}">${esc(label(k))} (${fmtInt(r.n)})</option>`).join('');
  return {
    html: `<div class="card full"><h3>Per soort fout: wie en welke ploeg</h3>${cap('Kies een strafcode: wie kreeg die straf het vaakst en welke ploegen hebben het grootste aandeel. "Per 10 M" en "Relatief" corrigeren voor het aantal matchen en straffen van een ploeg.')}
      <div class="tools"><label class="muted" for="pcode">Strafcode</label><select id="pcode">${opts}</select><span class="muted">${fmtInt(tot)} straffen (${pct(tot, PT.n)} van alle straffen in de selectie)</span></div>
      <div class="grid2" style="margin:0"><div><h4>Spelers</h4>${tp.html}</div><div><h4>Ploegen</h4>${tq.html}</div></div>
      ${noTeam || noPlayer ? `<p class="note">${noPlayer ? `${noPlayer} straf(fen) zonder speler (bv. bankstraf of niet ingevuld). ` : ''}${noTeam ? `${noTeam} zonder ploeg.` : ''}</p>` : ''}
      <p class="note">Beschrijvend: aantallen uit de matchverslagen, geen oordeel over spelers of ploegen. Een code kan per spelregeleditie een andere betekenis hebben (zie onderaan).</p></div>`,
    bind: el => { tp.bind(el); tq.bind(el); const sel = $('#pcode', el); if (sel) { sel.value = st.c; sel.onchange = e => { st.c = e.target.value; render(); }; } },
  };
}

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
  ${clubEvolution(cid, cm)}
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
  const ms = all.filter(m => D.penSeason.has(m.s) && (D.ev.get(m.id) || []).length);  // same base as penTotals (all penalties of both teams)
  if (!ms.length) { el.innerHTML = covNote(all, ['pen']) + '<div class="empty">Geen matchen met strafregistratie in deze selectie (straffen staan in de verslagen vanaf 2013-14).</div>'; return; }
  let n = 0, home = 0, zero = 0, heavy = 0, ppg = 0, bench = 0;
  const S = new Map(), RF = new Map(), code = new Map(), codeS = new Map(), top = [];
  for (const m of ms) {
    const ev = D.ev.get(m.id), pens = ev.filter(e => e[1] === 'P');
    const h = pens.filter(e => e[4] === m.h).length, a = pens.filter(e => e[4] === m.a).length;
    const pp = ev.filter(e => e[1] === 'G' && hasCode(e[9], 'PP')).length, b = pens.filter(e => isBench(e[8])).length;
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
    <div class="kpi"><div class="num">${nl(n / ms.length, 2)}</div><div class="l">straffen per match (${fmtInt(ms.length)} matchen met strafregistratie)</div></div>
    <div class="kpi"><div class="num">${pct(zero, ms.length)}</div><div class="l">matchen zonder straf</div></div>
    <div class="kpi"><div class="num">${pct(home, n)}</div><div class="l">van de straffen voor de thuisploeg</div></div>
    <div class="kpi"><div class="num">${pct(heavy, n)}</div><div class="l">zwaarder dan 2 minuten</div></div>
    <div class="kpi"><div class="num">${bench ? nl(ppg / bench, 2) : '–'}</div><div class="l">powerplaygoals per bankstraf</div></div>
  </div>
  <div class="grid2">
    <div class="card"><h3>Straffen per match, per seizoen</h3>${cap('Gemiddeld aantal straffen per match: donker voor de thuisploeg, licht voor de uitploeg. Onder het seizoen: aantal matchen en de IFF-spelregeleditie.')}${bars(seasonsAsc.map(s => { const o = S.get(s); return { n: seasonName(s), v: o.h / o.m, v2: o.a / o.m, o, sub: `${o.m} M · editie ${editionFor(o.d)?.editie || '?'}` }; }), { fmt: (v, i) => `${nl(i.o.n / i.o.m, 2)} · ${pct(i.o.h, i.o.n)} thuis`, top: 99 })}</div>
    <div class="card"><h3>Straffen naar stand</h3>${cap(`Straffen per 60 minuten speeltijd, naargelang de ploeg voor of achter stond op het moment van de straf${F.teams.size ? ' (enkel straffen van de gekozen ploeg)' : ''}.`)}${st.n ? bars(STATES.map((l, i) => ({ n: l, v: st.time[i] ? st.pen[i] / (st.time[i] / 3600) : 0, sub: `${st.pen[i]} straffen · ${nl(st.time[i] / 3600, 0)} u` })), { fmt: v => nl(v, 2) + '/60′' }) + `<p class="note">Enkel reguliere speeltijd, in ${st.n} matchen waarvan de goals met tijdstip volledig zijn. Speeltijd per stand berekend uit de tijdstippen van de goals; de periodeduur per reeks is afgeleid uit de verslagen.</p>` : '<p class="muted">Geen matchen met volledige tijdstippen.</p>'}</div>
    <div class="card"><h3>Aangeduide scheidsrechtersclub</h3>${cap('Straffen per match volgens de club die de federatie aanduidde om te fluiten (gegevens sinds 2022-23, clubs met minstens 10 matchen). Donker = straffen thuisploeg, licht = uitploeg.')}${refs.length ? bars(refs.map(r => ({ n: r.n, v: r.h / r.m, v2: (r.p - r.h) / r.m, r, sub: `${r.m} M · ${pct(r.h, r.p)} thuis` })), { fmt: (v, i) => nl(i.r.p / i.r.m, 2) }) + `<p class="note">${refMatches} van de ${ms.length} matchen hebben een aangeduide club. Verschillen hangen sterk af van welke reeksen en ploegen een club fluit: vergelijk best binnen één reeks. RDG = de scheidsrechtersgroep van de federatie. De aangeduide club is niet noodzakelijk de club van wie effectief floot; de scheidsrechters zelf staan per match en in het tabblad Scheidsrechters.</p>` : '<p class="muted">Geen aangeduide scheidsrechtersclubs in deze selectie (dat veld bestaat sinds 2022-23).</p>'}</div>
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
  const log = [...mine].sort((a, b) => b.d - a.d).map(m => { const lu = (D.lu.get(m.id) || []).find(l => l[2] === pid); const ev = D.ev.get(m.id) || []; const evGoals = ev.some(e => e[1] === 'G'); const team = (lu && lu[1]) || (ev.find(e => (e[5] === pid || e[6] === pid) && e[4]) || [])[4] || 0; const g = evGoals ? ev.filter(e => e[1] === 'G' && e[5] === pid).length : (lu ? lu[4] : 0); const a = evGoals ? ev.filter(e => (e[1] === 'G' && e[6] === pid) || (e[1] === 'A' && e[5] === pid)).length : (lu ? lu[5] : 0); const pens = ev.filter(e => e[1] === 'P' && e[5] === pid); const my = team === m.h ? m.hs : m.as, op = team === m.h ? m.as : m.hs; return { m, team, opp: !team ? null : team === m.h ? m.a : m.h, res: !team ? '' : my > op ? 'W' : my < op ? 'L' : 'D', score: team ? `${my}-${op}` : `${m.hs}-${m.as}`, g, a, pim: D.penSeason.has(m.s) && ev.length ? pens.reduce((s, e) => s + penMin(e[8]), 0) : null, sv: lu && lu[6] && hasSv(m.id) ? lu[7] : null, ga: lu && lu[6] ? lu[8] : null, mvp: lu && lu[9] }; });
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
    ...(isGk ? [{ k: 'sv', h: 'Redd.', f: r => r.sv == null ? NA : r.sv }, { k: 'ga', h: 'Tegen', f: r => r.ga == null ? NA : r.ga }] : [{ k: 'g', h: 'G' }, { k: 'a', h: 'A' }]), { k: 'pim', h: 'PIM', f: r => r.pim == null ? NA : r.pim },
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
    cq.oninput = () => { const t = fold(cq.value.trim()); if (t.length < 2) { cres.innerHTML = ''; return; } const hits = idx.filter(([, v]) => fold(v[0]).includes(t)).slice(0, 10);
      cres.innerHTML = hits.map(([id, v]) => `<button class="btn" style="margin:3px" data-c="${esc(id)}">${esc(v[0])}</button>`).join('') || '<p class="muted">Geen speler gevonden.</p>';
      $$('[data-c]', cres).forEach(b => b.onclick = () => { st.cmp = [...new Set([...(st.cmp || []), +b.dataset.c])].slice(0, 4); render(); }); };
    $$('[data-rm]', el).forEach(b => b.onclick = () => { st.cmp = (st.cmp || []).filter(x => x !== +b.dataset.rm); render(); }); }
};
function bindProfileSearch(el, st) {
  const q = $('#pq', el), res = $('#pres', el);
  const idx = Object.entries(D.players);
  const run = () => { st.q = q.value; const t = fold(q.value.trim()); if (t.length < 2) { res.innerHTML = ''; return; }
    const hits = idx.filter(([, v]) => fold(v[0]).includes(t)).slice(0, 12);
    res.innerHTML = hits.length ? `<div class="card" style="padding:6px">${hits.map(([id, v]) => `<button class="btn" style="margin:3px" data-p="${esc(id)}">${esc(v[0])}</button>`).join('')}</div>` : '<p class="muted">Geen speler gevonden.</p>';
    $$('[data-p]', res).forEach(b => b.onclick = () => { st.q = ''; openProfile(+b.dataset.p); }); };
  q.oninput = run; run();
  $('#pall', el).onchange = e => { st.all = e.target.checked; render(); };
}
// ---------- one search box for the whole site: players, referees, teams, clubs (accents and case ignored)
function globalSearch() {
  const q = $('#gq'), res = $('#gres'); if (!q) return;
  let idx = null, items = [], sel = -1;
  const build = () => {
    const last = new Map();  // player -> most recent team in the loaded seasons (context in the results)
    for (const m of [...D.matches].sort((a, b) => a.d - b.d)) for (const l of D.lu.get(m.id) || []) last.set(l[2], { t: teamName(l[1]), s: m.s });
    const refs = new Set(); for (const ids of D.rf.values()) for (const i of ids) refs.add(i);
    const teams = new Map(); for (const m of D.matches) for (const t of [m.h, m.a]) { const n = teamName(t); const o = teams.get(n); if (!o || m.d > o.d) teams.set(n, { d: m.d, ser: serMap.get(m.t)?.norm || '', s: m.s }); }
    idx = [];
    for (const [k, v] of Object.entries(D.players)) { const id = +k; if (id <= 0) continue; const L = last.get(id);
      idx.push({ k: 'Spelers', n: v[0], sub: L ? `${L.t} · ${seasonName(L.s)}` : '', go: () => openProfile(id) });
      if (refs.has(id)) idx.push({ k: 'Scheidsrechters', n: v[0], sub: 'scheidsrechtersprofiel', go: () => { refId = id; duoId = null; if (location.hash.split('?')[0] !== '#scheidsrechters') location.hash = 'scheidsrechters'; else render(); } }); }
    for (const [n, o] of teams) idx.push({ k: 'Ploegen', n, sub: `${o.ser} · ${seasonName(o.s)}`, go: () => { F.teams.clear(); F.teams.add(n); W.team.summary(); if (location.hash.split('?')[0] !== '#ploegen') { location.hash = 'ploegen'; onFilter(); } else onFilter(); } });
    for (const [cid, n] of Object.entries(D.meta.clubs || {})) idx.push({ k: 'Clubs', n, sub: '', go: () => { (sortState.club || (sortState.club = {})).id = +cid; store.set('club', +cid); if (F.teams.size) { F.teams.clear(); W.team.summary(); } if (location.hash.split('?')[0] !== '#clubs') location.hash = 'clubs'; else render(); } });
    for (const o of idx) o.f = fold(o.n);
  };
  const close = () => { res.classList.remove('open'); q.setAttribute('aria-expanded', 'false'); sel = -1; };
  const draw = () => {
    const t = fold(q.value.trim()); if (t.length < 2) { close(); return; }
    if (!idx) build();
    const order = ['Ploegen', 'Clubs', 'Spelers', 'Scheidsrechters'];
    const hits = idx.filter(o => o.f.includes(t)).sort((a, b) => order.indexOf(a.k) - order.indexOf(b.k) || (b.f.startsWith(t) - a.f.startsWith(t)) || a.n.localeCompare(b.n, 'nl'));
    const per = new Map(); items = hits.filter(o => { const c = per.get(o.k) || 0; per.set(o.k, c + 1); return c < 6; });
    let last = null;
    res.innerHTML = items.length ? items.map((o, i) => { const g = o.k !== last ? `<div class="g">${esc(o.k)}</div>` : ''; last = o.k; return `${g}<button type="button" role="option" data-i="${i}" aria-selected="${i === sel}">${esc(o.n)}${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</button>`; }).join('') : '<p class="muted" style="padding:8px 12px;margin:0">Niets gevonden.</p>';
    $$('button', res).forEach(b => b.onclick = () => go(+b.dataset.i));
    res.classList.add('open'); q.setAttribute('aria-expanded', 'true');
  };
  const go = i => { const o = items[i]; if (!o) return; close(); q.value = ''; q.blur(); o.go(); };
  q.oninput = () => { sel = -1; draw(); };
  q.onfocus = () => { if (q.value.trim().length >= 2) draw(); };
  q.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!items.length) return; sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; $$('button', res).forEach((b, i) => b.setAttribute('aria-selected', String(i === sel))); $$('button', res)[sel]?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); go(sel >= 0 ? sel : 0); }
    else if (e.key === 'Escape') close();
  };
  document.addEventListener('click', e => { if (!e.target.closest('.gs')) close(); });
  addEventListener('fb:seasonloaded', () => { idx = null; });  // more seasons loaded: better context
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
  const lineup = side => { const rows = lu.filter(l => side == null ? l[1] !== m.h && l[1] !== m.a : l[1] === side).sort((x, y) => y[6] - x[6] || (y[4] + y[5]) - (x[4] + x[5]) || x[3] - y[3]); const gk = rows.some(l => l[6] && (l[7] || l[8])); return rows.length ? `<table><thead><tr><th class="l">#</th><th class="l">Speler</th><th>G</th><th>A</th>${gk ? '<th title="Reddingen (keepers)">Redd.</th><th title="Tegengoals (keepers)">Tegen</th>' : ''}</tr></thead><tbody>${rows.map(l => `<tr class="click" data-p="${esc(l[2])}"><td class="l">${esc(l[3] || '')}</td><td class="l">${esc(playerName(l[2]))}${l[6] ? ' <span class="tag">keeper</span>' : ''}${l[9] ? ' ★' : ''}</td><td>${l[4] || ''}</td><td>${l[5] || ''}</td>${gk ? `<td>${l[6] ? l[7] : ''}</td><td>${l[6] ? l[8] : ''}</td>` : ''}</tr>`).join('')}</tbody></table>` : '<p class="muted">Geen opstelling.</p>'; };
  $('#dlg-c').innerHTML = `<p class="muted" style="margin:0 40px 6px 0">${esc(s?.norm || '')} · ${esc(seasonName(m.s))}${m.day ? ` · speeldag ${m.day}` : ''} · ${dstr(m.d)} ${esc(m.tm)}${D.meta.halls[m.hall] ? ` · ${esc(D.meta.halls[m.hall])}` : ''} · <span class="tag"${matchStatus(m).tip ? ` title="${esc(matchStatus(m).tip)}"` : ''}>${esc(matchStatus(m).t)}</span></p>${refLine(m)}
  <h2 id="dlg-t" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">${esc(teamName(m.h))} <span class="num" style="font-size:40px">${m.pl && m.hs != null ? `${m.hs} – ${m.as}` : 'vs'}</span> ${esc(teamName(m.a))}</h2>
  ${perTxt ? `<p class="muted">Per periode: ${perTxt}</p>` : ''}
  ${matchExtras(m)}
  ${ffKind(m) === 'odd' ? `<div class="ffnote">⚠ <b>Onduidelijk forfait.</b> De federatie heeft deze match als forfait gemarkeerd (${esc(ffWho(m))}) en telt ze in haar klassement als ${m.ff === 3 ? 'verlies voor beide ploegen' : m.ff === 1 ? '0-5' : '5-0'}, maar de matchpagina toont de gespeelde score ${m.hs}-${m.as}. Mogelijk wordt dit nog aangepast. Persoonlijke statistieken tellen de gespeelde match mee.<br><span class="muted">Technisch: in de wedstrijddata van de federatie (de API achter floorballbelgium.be) staat bij match ${m.id} <code>${ffField(m)} = true</code> naast score ${m.hs}-${m.as}. Hun klassement past dat veld toe; de matchpagina toont het niet. Een reden staat er niet bij (het opmerkingenveld is leeg).</span></div>` : m.ff ? `<p class="muted">Forfait ${esc(ffWho(m))}${m.hs === 0 && m.as === 0 && m.ff !== 3 ? ` (telt als ${m.ff === 1 ? '0-5' : '5-0'})` : ''}.</p>` : ''}
  ${items && !timed ? legacySummary() : items ? `<h3>Verloop</h3><ul class="tl">${items}</ul>` : `<p class="muted">${m.pl ? 'Geen matchverslag beschikbaar.' : 'Deze match moet nog gespeeld worden.'}</p>`}
  ${lu.length ? `<div class="grid2" style="margin-top:16px"><div><h3>${esc(teamName(m.h))}</h3><div class="scroll">${lineup(m.h)}</div></div><div><h3>${esc(teamName(m.a))}</h3><div class="scroll">${lineup(m.a)}</div></div>${lu.some(l => l[1] !== m.h && l[1] !== m.a) ? `<div><h3>Ploeg onbekend</h3><div class="scroll">${lineup(null)}</div></div>` : ''}</div>` : ''}`;
  $$('#dlg-c tr[data-p]').forEach(tr => tr.onclick = () => { closeDlg(); openProfile(+tr.dataset.p); });
  bindMatchRows($('#dlg-c'));
  $$('#dlg-c [data-t]').forEach(x => { const show = () => { const t = $('#mtip'); if (t) t.textContent = x.dataset.t; }; x.addEventListener('click', show); x.addEventListener('focus', show); x.addEventListener('mouseenter', show); });
  $('#dlg').classList.add('open'); $('#dlg-x').focus(); matchId = id; shownMatch = id; syncUrl();
  $('#dlg-c').insertAdjacentHTML('beforeend', `<p style="margin:12px 0 0;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" type="button" id="dlg-link">Kopieer link naar deze match</button><button class="btn" type="button" id="dlg-print">${m.pl ? 'Evaluatierapport' : 'Voorbereidingsrapport'} afdrukken of als PDF</button></p>`);
  $('#dlg-print').onclick = () => printView('dlg');
  $('#dlg-link').onclick = () => { syncUrl(); const b = $('#dlg-link'); navigator.clipboard.writeText(location.href).then(() => { b.textContent = 'Link gekopieerd'; }, () => { b.textContent = 'Kopiëren mislukt'; }); };
}
function matchExtras(m) {
  const out = [];
  const tl = m.pl ? timeline(m) : null;
  if (tl) {
    const L = periodLen(m.t), ot = tl.some(x => x.e[2] === 4), end = 3 * L + (ot ? 600 : 0);
    const W = 640, H = 150, LM = 46, RM = 10, TP = 14, BT = 30, X = sec => LM + sec / end * (W - LM - RM), pts = [[0, 0]];
    let maxH = 0, maxA = 0, d = 0; const tin = { h: 0, d: 0, a: 0 }; let last = 0;
    const add = (at, nd) => { const dt = Math.max(0, Math.min(at, 3 * L) - last); tin[d > 0 ? 'h' : d < 0 ? 'a' : 'd'] += dt; last = Math.max(last, Math.min(at, 3 * L)); pts.push([at, d]); d = nd; pts.push([at, d]); maxH = Math.max(maxH, d); maxA = Math.max(maxA, -d); };
    const pens = [], goals = [];
    const clock = (e) => `${e[2] === 4 ? 'verl.' : e[2] + 'e'} ${String(Math.floor(e[3] / 60)).padStart(2, '0')}:${String(e[3] % 60).padStart(2, '0')}`;
    for (const { e, h, a } of tl) {
      const at = (e[2] - 1) * L + Math.min(e[3], L);
      if (e[1] === 'G' || e[1] === 'O') { const home = (e[4] === m.h) !== (e[1] === 'O'); const nh = h + (home ? 1 : 0), na = a + (home ? 0 : 1); add(at, nh - na); goals.push({ at, d: nh - na, t: `${clock(e)} · ${nh}-${na}${e[1] === 'O' ? ' (eigen goal)' : e[5] ? ' · ' + playerName(e[5]) : ''}` }); }
      if (e[1] === 'P') pens.push({ at, home: e[4] === m.h, t: `${clock(e)} · straf ${teamName(e[4])}${e[5] ? ' · ' + playerName(e[5]) : ''} (${penTypeName(e[8], m.d)}${e[9] ? ', ' + offence(e[9], m.d) : ''})` });
    }
    { const dt = Math.max(0, 3 * L - last); tin[d > 0 ? 'h' : d < 0 ? 'a' : 'd'] += dt; } pts.push([end, d]);
    const mx = Math.max(2, maxH, maxA), Y = v => TP + (1 - (v + mx) / (2 * mx)) * (H - TP - BT);
    const path = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join('');
    const per = [0, 1, 2].map(i => `<text x="${X(i * L + L / 2)}" y="${H - 18}" text-anchor="middle">${i + 1}e periode</text>`).join('') + (ot ? `<rect x="${X(3 * L)}" y="${TP}" width="${X(end) - X(3 * L)}" height="${H - TP - BT}" fill="var(--line)" opacity=".35"/><text x="${(X(3 * L) + X(end)) / 2}" y="${H - 18}" text-anchor="middle">verl.</text>` : '');
    const ticks = [0, 1, 2, 3].map(i => `<line x1="${X(i * L)}" x2="${X(i * L)}" y1="${TP}" y2="${H - BT}" stroke="var(--line)"/><text x="${X(i * L)}" y="${H - 4}" text-anchor="middle">${Math.round(i * L / 60)}′</text>`).join('');
    const yax = [mx, 0, -mx].map(v => `<line x1="${LM}" x2="${W - RM}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"${v ? ' stroke-dasharray="2 4"' : ''}/><text x="${LM - 4}" y="${Y(v) + 4}" text-anchor="end">${v > 0 ? '+' + v : v}</text>`).join('');
    const gm = goals.map(g => `<circle cx="${X(g.at).toFixed(1)}" cy="${Y(g.d).toFixed(1)}" r="3.5" fill="var(--brand2)"/><circle cx="${X(g.at).toFixed(1)}" cy="${Y(g.d).toFixed(1)}" r="10" fill="transparent" tabindex="0" data-t="${esc(g.t)}"><title>${esc(g.t)}</title></circle>`).join('');
    const pm = pens.map(p2 => `<rect x="${X(p2.at) - 2}" y="${p2.home ? TP - 10 : H - BT + 2}" width="4" height="8" fill="var(--gold)"/><rect x="${X(p2.at) - 7}" y="${p2.home ? TP - 12 : H - BT}" width="14" height="12" fill="transparent" tabindex="0" data-t="${esc(p2.t)}"><title>${esc(p2.t)}</title></rect>`).join('');
    const mins = s2 => Math.round(s2 / 60);
    out.push(`<h3>Scoreverloop</h3><svg class="spark mchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Scoreverloop: doelpuntenverschil in de tijd, boven de nullijn ${esc(teamName(m.h))} voor, onder ${esc(teamName(m.a))} voor. ${goals.map(g => esc(g.t)).join('; ')}">${per}${ticks}${yax}<path d="${path}" fill="none" stroke="var(--brand2)" stroke-width="2"/>${gm}${pm}<text x="${LM + 4}" y="${TP + 10}">${esc(teamName(m.h)).slice(0, 30)} voor ↑</text><text x="${LM + 4}" y="${H - BT - 4}">${esc(teamName(m.a)).slice(0, 30)} voor ↓</text></svg>
    <p class="mtip" id="mtip" aria-live="polite"></p><p class="legend"><span><i style="background:var(--brand2)"></i>doelpuntenverschil, bolletje = goal</span><span><i style="background:var(--gold)"></i>straf (boven: ${esc(teamName(m.h))}, onder: ${esc(teamName(m.a))})</span></p>
    <p class="muted" style="margin:2px 0 10px">Wijs een bolletje of straf aan (of tik erop) voor tijdstip, stand en speler. Grootste voorsprong: ${esc(teamName(m.h))} +${maxH}, ${esc(teamName(m.a))} +${maxA}. Tijd op voorsprong in de reguliere speeltijd (${mins(3 * L)} min): ${esc(teamName(m.h))} ${mins(tin.h)} min, gelijk ${mins(tin.d)} min, ${esc(teamName(m.a))} ${mins(tin.a)} min.</p>`);
  }
  if (!m.pl && !m.ff) out.push(preview(m)); else out.push(matchSheet(m));
  // head-to-head (all seasons in the data)
  const hn = teamName(m.h), an = teamName(m.a);
  const prev = played(D.matches).filter(x => x.id !== m.id && x.d <= m.d && ((teamName(x.h) === hn && teamName(x.a) === an) || (teamName(x.h) === an && teamName(x.a) === hn))).sort((a, b) => b.d - a.d);
  if (prev.length) {
    let w = 0, dr = 0, l = 0;
    for (const x of prev) { const r = resFor(x, teamName(x.h) === hn ? 0 : 1); r === 'W' ? w++ : r === 'D' ? dr++ : l++; }
    out.push(`<h3>Onderlinge duels</h3><p class="muted" style="margin:0 0 4px">${esc(hn)} tegen ${esc(an)}: ${prev.length} eerdere matchen (vóór deze match), ${w}-${dr}-${l} (W-G-V).</p>${prev.slice(0, 5).map(x => matchRow(x)).join('')}`);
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
// print one part of the page (the match dialog or the main view) through the browser; "save as PDF" works the same way
function printView(part) { document.body.classList.add(part === 'dlg' ? 'print-dlg' : 'print-main'); const done = () => { document.body.classList.remove('print-dlg', 'print-main'); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); window.print(); setTimeout(done, 1500); }
function closeDlg() { const was = $('#dlg').classList.contains('open'); $('#dlg').classList.remove('open'); shownMatch = null; if (was && matchId) { matchId = null; syncUrl(); } }
$('#dlg-x').onclick = closeDlg; $('#dlg').onclick = e => { if (e.target.id === 'dlg') closeDlg(); };

// ---------- referees: who refereed which matches (registered by the federation from 2013-14, not for every match)
function refStats(ms) {
  // expected penalties per match in the same season and series, to compare like with like
  const base = new Map();
  for (const m of played(D.matches)) { if (!D.penSeason.has(m.s)) continue; const ev = D.ev.get(m.id); if (!ev || !ev.length) continue; /* same base as penTotals: a forfeit with a report counts */ const k = m.s + '|' + m.t; const b = base.get(k) || (base.set(k, { m: 0, p: 0 }), base.get(k)); b.m++; b.p += ev.filter(e => e[1] === 'P').length; }
  const R = new Map(), P = new Map(); let withRef = 0, n = 0;
  const mk = (map, k, init) => map.get(k) || (map.set(k, init()), map.get(k));
  for (const m of played(ms)) {
    if (m.ff && !(D.ev.get(m.id) || []).length) continue; n++;  // a forfeit without a report was not refereed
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
  const fin = o => { o.pm = o.em ? o.p / o.em : null; o.rel = o.em && o.exp ? (o.p - o.exp) / o.exp : null; o.expm = o.em ? o.exp / o.em : null; o.diff = o.pm != null && o.expm != null ? o.pm - o.expm : null; o.small = o.em < SMALL_N; o.nseas = o.seas.size; o.levels = [...o.ser].sort((x, y) => y[1] - x[1]).map(x => x[0]); return o; };
  return { refs: [...R.values()].map(fin), duos: [...P.values()].map(fin), withRef, n };
}
const relTxt = r => r == null ? '–' : (r > 0 ? '+' : '') + nl(r * 100, 0) + '%';
const SMALL_N = 20;  // fewer matches with penalty registration: small sample (methodologie)
const sgn = (v, d = 2) => v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + nl(Math.abs(v), d);
const smallTag = o => o.em < SMALL_N ? ` <span class="tag warn" title="Minder dan ${SMALL_N} matchen met strafregistratie: kleine steekproef, verschillen zijn vaak toeval">klein</span>` : '';
// aggregated export for the referee committee: one row per referee or duo, a match counts once per row
function downloadCsv(name, cols, rows) {
  const cell = v => typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000).replace('.', ',') : '') : `"${csvSafe(v).replace(/"/g, '""')}"`;
  const lines = [cols.map(c => cell(c[0])).join(';')].concat(rows.map(r => cols.map(c => { const v = c[1](r); return v == null ? '' : cell(v); }).join(';')));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const REF_CSV = [['Naam', r => r.name], ['Gefloten matchen', r => r.m], ['Seizoenen', r => r.nseas], ['Reeksen', r => r.levels.join(', ')],
  ['Matchen met strafregistratie', r => r.em], ['Straffen', r => r.em ? r.p : null], ['Straffen per match', r => r.pm], ['Verwacht per match (zelfde seizoen en reeks)', r => r.expm],
  ['Verschil per match', r => r.diff], ['T.o.v. reeks (%)', r => r.rel == null ? null : r.rel * 100], ['Strafminuten per match', r => r.em ? r.pim / r.em : null],
  ['Matchen zonder straf (%)', r => r.em ? r.zero / r.em * 100 : null], ['Straffen voor de thuisploeg (%)', r => r.p ? r.home / r.p * 100 : null], ['Kleine steekproef (<20)', r => r.em < SMALL_N ? 'ja' : 'nee']];
function selLabel() { const ss = [...F.seasons].sort(bySeason); return (ss.length === 1 ? seasonName(ss[0]) : ss.length ? `${seasonName(ss[0])}_tot_${seasonName(ss[ss.length - 1])}` : 'alle-seizoenen').replace(/[^0-9A-Za-z_-]+/g, '-'); }
const NUANCE = `<div class="nuance"><b>Zo lees je deze cijfers.</b> Het zijn statistieken van de matchen die een scheidsrechter of duo floot, geen beoordeling. Een straf wordt niet aan één van beide scheidsrechters toegeschreven. Veel of weinig straffen zegt niets over goed of slecht fluiten: reeks, ploegen, wedstrijdverloop en spelregeleditie spelen mee. Vergelijk daarom met <b>“t.o.v. reeks”</b>: het verschil met het gemiddelde aantal straffen in dezelfde reeksen en seizoenen. Kijk altijd naar het aantal matchen; er is bewust geen rangschikking van beste of slechtste scheidsrechters.</div>`;

// referee data still being filled in: which seasons of the selection are incomplete (counts would be too low)
const FIRST_REF_Y = 2013;  // the federation registers referees from 2013-14 on
const rfFetched = id => !!((D.cov.get(id) || 0) & 8);
function refGap(ms) {
  const per = new Map(); let old = 0;
  for (const m of played(ms)) { if (m.ff && !(D.ev.get(m.id) || []).length) continue; if (seasonYear(m.s) < FIRST_REF_Y) { old++; continue; } const o = per.get(m.s) || (per.set(m.s, { n: 0, f: 0 }), per.get(m.s)); o.n++; if (rfFetched(m.id)) o.f++; }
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
  if (duoId) return refProfile(el, duoId, RS, ms);
  const st = sortState.refFilter || (sortState.refFilter = { min: 5, q: '' });  // not "refs": that is the state of the table with id "refs"
  const q = fold(st.q.trim());
  const refs = RS.refs.filter(r => r.m >= st.min && (!q || fold(r.name).includes(q)));
  const duos = RS.duos.filter(r => r.m >= Math.max(3, Math.min(st.min, 10)) && (!q || fold(r.name).includes(q)));
  const cols = [
    { k: 'name', h: 'Scheidsrechter', l: true, asc: true, f: r => esc(r.name) + smallTag(r) }, { k: 'm', h: 'M', title: 'Gefloten matchen in de selectie' }, { k: 'nseas', h: 'Seiz.' },
    { k: 'levels', h: 'Reeksen', l: true, v: r => r.levels.join(', '), f: r => esc(r.levels.slice(0, 3).join(', ') + (r.levels.length > 3 ? ' …' : '')) },
    { k: 'pn', h: 'Partners', title: 'Aantal verschillende scheidsrechterspartners', v: r => r.partners ? r.partners.size : 0, f: r => r.partners ? r.partners.size : '' },
    { k: 'pm', h: 'Straffen/M', title: 'Gemiddeld aantal straffen per match (matchen met strafregistratie)', f: r => nl(r.pm, 2) },
    { k: 'expm', h: 'Verwacht/M', title: 'Gemiddeld aantal straffen per match in hetzelfde seizoen en dezelfde reeks, gewogen naar waar gefloten werd', f: r => nl(r.expm, 2) },
    { k: 'diff', h: 'Verschil/M', title: 'Straffen per match min verwacht per match', f: r => sgn(r.diff) },
    { k: 'rel', h: 't.o.v. reeks', title: 'Verschil met het gemiddelde aantal straffen per match in dezelfde reeksen en seizoenen', f: r => relTxt(r.rel) },
    { k: 'pimm', h: 'Strafmin/M', v: r => r.em ? r.pim / r.em : null, f: r => r.em ? nl(r.pim / r.em, 1) : '–' },
    { k: 'zero', h: 'Zonder straf', v: r => r.em ? r.zero / r.em : null, f: r => pct(r.zero, r.em) },
    { k: 'home', h: 'Thuis', title: 'Aandeel van de straffen voor de thuisploeg', v: r => r.p ? r.home / r.p : null, f: r => pct(r.home, r.p) },
  ];
  const t = table('refs', cols, refs, { key: 'm', limit: 50, click: r => { refId = r.id; render(); } });
  const td = table('duos', cols.filter(c => c.k !== 'pn').map(c => c.k === 'name' ? { ...c, h: 'Duo' } : c), duos, { key: 'm', limit: 30, click: r => { duoId = r.a + '-' + r.b; render(); } });
  const perSeason = new Map(); for (const m of played(ms)) { if (m.ff) continue; const ids = (D.rf.get(m.id) || []).filter(i => i > 0); if (!ids.length) continue; const x = perSeason.get(m.s) || (perSeason.set(m.s, new Set()), perSeason.get(m.s)); ids.forEach(i => x.add(i)); }
  el.innerHTML = covNote(ms, ['pen']) + NUANCE + `<div class="kpis">
    <div class="kpi"><div class="num">${RS.refs.length}</div><div class="l">scheidsrechters in de selectie</div></div>
    <div class="kpi"><div class="num">${RS.withRef}/${RS.n}</div><div class="l">matchen met geregistreerde scheidsrechters</div></div>
    <div class="kpi"><div class="num">${RS.duos.length}</div><div class="l">verschillende duo's</div></div></div>
    ${refGap(ms)}
    <div class="tools"><input type="search" id="rq" placeholder="Zoek scheidsrechter…" value="${esc(st.q)}" aria-label="Zoek scheidsrechter"><label class="muted" for="rmin">Minimum matchen</label><select id="rmin">${[1, 5, 10, 25, 50].map(v => `<option ${v === st.min ? 'selected' : ''}>${v}</option>`).join('')}</select><span class="muted">Klik op een naam voor het profiel.</span></div>
    <div class="card"><h3>Scheidsrechters</h3>${cap('Alle scheidsrechters met minstens het gekozen aantal matchen in de selectie. Klik voor het profiel. "Verwacht" is het gemiddelde van dezelfde seizoenen en reeksen, gewogen naar waar de scheidsrechter floot.')}${t.html}
      <p class="tools"><button class="btn" id="rcsv" type="button">Exporteer scheidsrechters (CSV)</button><button class="btn" id="dcsv" type="button">Exporteer duo's (CSV)</button><span class="muted">Samengevatte cijfers van de lijsten hierboven (zoekterm en minimum gelden). Eén match telt één keer per scheidsrechter of duo; straffen worden aan geen van beide scheidsrechters apart toegeschreven.</span></p></div>
    <div class="grid2"><div class="card"><h3>Duo's</h3>${cap('Scheidsrechters die samen floten, met minstens 3 (of het gekozen minimum, max. 10) matchen.')}${td.html}</div>
    <div class="card"><h3>Actieve scheidsrechters per seizoen</h3>${cap('Aantal verschillende scheidsrechters per seizoen in de selectie.')}${bars([...perSeason].sort((a, b) => bySeason(a[0], b[0])).map(([s2, x]) => ({ n: seasonName(s2), v: x.size })), { top: 99 })}</div></div>`;
  { const wl = refWorkload(refs); el.insertAdjacentHTML('beforeend', wl.html); wl.bind(el); }
  t.bind(el); td.bind(el); bindMatchRows(el);
  $('#rcsv').onclick = () => downloadCsv(`scheidsrechters_${selLabel()}.csv`, REF_CSV, [...refs].sort((a, b) => b.m - a.m));
  $('#dcsv').onclick = () => downloadCsv(`scheidsrechtersduos_${selLabel()}.csv`, REF_CSV.filter(c => c[0] !== 'Seizoenen'), [...duos].sort((a, b) => b.m - a.m));
  $('#rmin').onchange = e => { st.min = +e.target.value; render(); };
  $('#rq').oninput = e => { st.q = e.target.value; clearTimeout(st.t); st.t = setTimeout(() => { render(); requestAnimationFrame(() => { const i = $('#rq'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 250); };
};
// profile of one referee (id) or of a duo (id 'a-b')
function refProfile(el, id, RS, ms) {
  const duo = typeof id === 'string';
  const find = R => duo ? R.duos.find(r => r.a + '-' + r.b === id) : R.refs.find(r => r.id === id);
  const o = find(RS);
  const back = '<p><a href="#scheidsrechters" id="rback">← alle scheidsrechters</a></p>';
  const goBack = e => { e.preventDefault(); refId = null; duoId = null; render(); };
  if (!o) { el.innerHTML = back + `<div class="empty">${duo ? 'Dit duo' : 'Deze scheidsrechter'} floot geen matchen in de huidige selectie. Verruim de filters (bv. alle seizoenen).</div>`; $('#rback').onclick = goBack; return; }
  const mine = o.ms;
  const reg = mine.filter(m => D.penSeason.has(m.s) && (D.ev.get(m.id) || []).length);
  // per season vs. the average of the same season and series
  const RSs = new Map(); for (const m of mine) { const x = RSs.get(m.s) || (RSs.set(m.s, []), RSs.get(m.s)); x.push(m); }
  const rows = [...RSs].map(([s2, arr]) => { const r = find(refStats(arr)); return { s: s2, season: seasonName(s2), m: arr.length, em: r.em, levels: r.levels.join(', '), pm: r.pm, expm: r.expm, diff: r.diff, rel: r.rel, zero: r.em ? r.zero / r.em : null }; });
  const asc = [...rows].filter(r => r.em).sort((a, b) => bySeason(a.s, b.s));
  const vsChart = asc.length >= 2 ? multiLine(asc.map(r => String(r.season).replace(/^20(\d\d)-(\d\d)$/, '$1-$2')), [{ name: duo ? 'Dit duo' : 'Deze scheidsrechter', color: 'var(--c1)', pts: asc.map(r => r.pm) }, { name: 'Verwacht', color: 'var(--c2)', dash: true, pts: asc.map(r => r.expm) }], { fmt: v => nl(v, 2), cur: seasonIdOpen(asc[asc.length - 1].s) ? asc.length - 1 : -1 })
    + `<p class="note">Verwacht = het gemiddelde aantal straffen per match in dezelfde reeksen dat seizoen, gewogen naar het aantal gefloten matchen per reeks. ${asc.some(r => r.em < SMALL_N) ? `Seizoenen met minder dan ${SMALL_N} matchen met strafregistratie zijn kleine steekproeven: grote uitschieters daar zijn meestal toeval.` : ''}</p>` : '<p class="muted">Minstens twee seizoenen met strafregistratie nodig voor deze grafiek.</p>';
  const t = table('refseas', [{ k: 'season', h: 'Seizoen', l: true, v: r => seasonYear(r.s) }, { k: 'm', h: 'M' }, { k: 'levels', h: 'Reeksen', l: true }, { k: 'em', h: 'Met registratie', title: 'Matchen met strafregistratie', f: r => r.em + (r.em && r.em < SMALL_N ? ' <span class="tag warn" title="Kleine steekproef">klein</span>' : '') }, { k: 'pm', h: 'Straffen/M', f: r => nl(r.pm, 2) }, { k: 'expm', h: 'Verwacht/M', f: r => nl(r.expm, 2) }, { k: 'diff', h: 'Verschil/M', f: r => sgn(r.diff) }, { k: 'rel', h: 't.o.v. reeks', f: r => relTxt(r.rel), title: 'Verschil met het gemiddelde in dezelfde reeksen en dat seizoen' }, { k: 'zero', h: 'Zonder straf', f: r => r.zero == null ? '–' : nl(r.zero * 100, 0) + '%' }], rows, { key: 'season', limit: 40, stack: false });
  const codes = new Map(), buck = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let lastD = 0;
  for (const m of reg) { lastD = Math.max(lastD, m.d); for (const e of D.ev.get(m.id)) if (e[1] === 'P') { const c = offence(e[9], m.d); codes.set(c, (codes.get(c) || 0) + 1); if (e[2] >= 1 && e[2] <= 3) buck[e[2] - 1][Math.min(3, Math.floor(e[3] / 300))]++; } }
  const stt = stateStats(reg, null);
  el.innerHTML = back + refGap(ms) + NUANCE + `<div class="card"><h2>${esc(o.name)}</h2><p class="muted" style="margin:-6px 0 12px">${duo ? `Duo · samen gefloten in ${o.nseas} seizoen(en) van de selectie` : `Scheidsrechter · ${o.nseas} seizoen(en) in de selectie`} · ${esc(o.levels.join(', '))}</p>
  ${duo ? `<p>Profielen: ${[o.a, o.b].map(x => `<a href="#scheidsrechters" data-ref="${x}">${esc(playerName(x))}</a>`).join(' · ')}</p>` : ''}
  ${o.small ? `<div class="ffnote">⚠ <b>Kleine steekproef:</b> ${o.em} matchen met strafregistratie (minder dan ${SMALL_N}). Verschillen met het gemiddelde zijn bij zo weinig matchen meestal toeval.</div>` : ''}
  <div class="kpis"><div class="kpi"><div class="num">${o.m}</div><div class="l">${duo ? 'samen gefloten matchen' : 'gefloten matchen'}</div></div>${duo ? '' : `<div class="kpi"><div class="num">${o.partners.size}</div><div class="l">verschillende partners</div></div>`}
  <div class="kpi"><div class="num">${nl(o.pm, 2)}</div><div class="l">straffen per match (${o.em} matchen met registratie)</div></div><div class="kpi"><div class="num">${relTxt(o.rel)}</div><div class="l">t.o.v. het gemiddelde in dezelfde reeksen (verwacht ${nl(o.expm, 2)}, verschil ${sgn(o.diff)} per match)</div></div>
  <div class="kpi"><div class="num">${pct(o.zero, o.em)}</div><div class="l">matchen zonder straf</div></div><div class="kpi"><div class="num">${pct(o.home, o.p)}</div><div class="l">van de straffen voor de thuisploeg</div></div></div></div>
  <div class="card"><h3>Per seizoen</h3>${cap('Straffen per match per seizoen, vergeleken met wat in dezelfde reeksen dat seizoen gemiddeld gegeven werd.')}${vsChart}${t.html}</div>
  <div class="grid2">
    <div class="card"><h3>Reeksen</h3>${cap('Aantal gefloten matchen per reeks.')}${bars(o.levels.map(l => ({ n: l, v: o.ser.get(l) })))}</div>
    ${duo ? '' : `<div class="card"><h3>Partners</h3>${cap('Met wie deze scheidsrechter het vaakst floot.')}${bars([...o.partners].sort((a, b) => b[1] - a[1]).map(([p2, v]) => ({ n: playerName(p2), v })), { top: 10 })}</div>`}
    <div class="card"><h3>Strafcodes</h3>${cap('Straffen in de matchen die deze scheidsrechter floot, per strafcode.')}${codes.size ? bars([...codes].sort((a, b) => b[1] - a[1]).map(([n2, v]) => ({ n: n2, v })), { top: 10 }) : '<p class="muted">Geen straffen geregistreerd.</p>'}</div>
    <div class="card"><h3>Straffen per periode</h3>${cap('Straffen per blok van 5 minuten in elke periode.')}${hist([0, 1, 2].map(pi => ({ label: `${pi + 1}e periode`, cells: buck[pi].map((v, i) => ({ l: i < 3 ? `${pi + 1}.${i * 5}` : `${pi + 1}.15+`, v })) })))}</div>
    <div class="card"><h3>Straffen naar stand</h3>${cap('Straffen per 60 minuten speeltijd, naargelang de bestrafte ploeg voor of achter stond.')}${stt.n ? bars(STATES.map((l, i) => ({ n: l, v: stt.time[i] ? stt.pen[i] / (stt.time[i] / 3600) : 0, sub: `${stt.pen[i]} straffen` })), { fmt: v => nl(v, 2) + '/60′' }) : '<p class="muted">Geen matchen met volledige tijdstippen.</p>'}</div>
    <div class="card"><h3>Gefloten matchen</h3>${cap('De meest recente matchen. Klik voor het verslag.')}${[...mine].sort((a, b) => b.d - a.d).slice(0, 15).map(m => matchRow(m)).join('')}${mine.length > 15 ? `<details class="more"><summary>Toon alle ${mine.length}</summary>${[...mine].sort((a, b) => b.d - a.d).slice(15).map(m => matchRow(m)).join('')}</details>` : ''}</div>
  </div>`;
  t.bind(el); bindMatchRows(el);
  $('#rback').onclick = goBack;
  $$('[data-ref]', el).forEach(a => a.onclick = e => { e.preventDefault(); duoId = null; refId = +a.dataset.ref; render(); });
}

// ---------- history: long-term trends, champions and records (all seasons; level/series/phase filters apply)
// trend per season. p.cur: the running season (hollow point, dashed last segment, "lopend" in the tooltip);
// p.n: number of matches behind the point (tooltip); totals of a running season are not comparable (cnt: true)
function lineChart(pts, { fmt = v => nl(v, 1), note = '', marks = [], cnt = false } = {}) {
  const ok = pts.filter(p => p.y != null && isFinite(p.y)); if (ok.length < 2) return '<p class="muted">Te weinig seizoenen met gegevens.</p>';
  const W = 320, H = 140, L = 36, Rm = 8, T = 10, B = 26;
  const ys = ok.map(p => p.y), lo = Math.min(0, ...ys), hi = Math.max(...ys) || 1, mid = (lo + hi) / 2;
  const X = i => L + i / (pts.length - 1) * (W - L - Rm), Y = v => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const segs = []; let cur = [];
  const fin = p => p.y != null && isFinite(p.y);
  pts.forEach((p, i) => { if (!fin(p) || p.cur) { if (cur.length) segs.push(cur); cur = []; } else cur.push([X(i), Y(p.y)]); }); if (cur.length) segs.push(cur);
  const ci = pts.findIndex(p => p.cur && fin(p)), pi = ci > 0 && fin(pts[ci - 1]) ? ci - 1 : -1;
  const mk = marks.map(m2 => { const i = pts.findIndex(p => p.x === m2.x); return i < 0 ? '' : `<line x1="${X(i)}" x2="${X(i)}" y1="${T}" y2="${H - B}" stroke="var(--gold)" stroke-dasharray="3 3"><title>${esc(m2.t)}</title></line>`; }).join('');
  const step = Math.max(1, Math.ceil(pts.length / 5));  // about five year labels
  const xl = pts.map((p, i) => (i % step === 0 || i === pts.length - 1) && !(i !== pts.length - 1 && pts.length - 1 - i < step) ? `<text x="${X(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle'}">${esc(String(p.x).slice(0, 4) === String(p.x) ? p.x : String(p.x).replace(/^20(\d\d)-(\d\d)$/, '$1-$2'))}</text>` : '').join('');
  const tip = p => `${p.x}${p.cur ? ' (lopend seizoen' + (cnt ? ', nog niet vergelijkbaar' : '') + ')' : ''}: ${fmt(p.y)}${p.n != null ? ` · ${fmtInt(p.n)} matchen` : ''}`;
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(pts.map(p => fin(p) ? tip(p) : p.x + ': geen gegevens').join('; '))}">
    <line x1="${L}" x2="${W - Rm}" y1="${Y(lo)}" y2="${Y(lo)}" stroke="var(--line)"/><line x1="${L}" x2="${W - Rm}" y1="${Y(mid)}" y2="${Y(mid)}" stroke="var(--line)" stroke-dasharray="2 4"/>${mk}
    ${segs.map(sg => sg.length > 1 ? `<polyline points="${sg.map(q => q.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="var(--brand2)" stroke-width="2"/>` : '').join('')}
    ${ci >= 0 && pi >= 0 ? `<line x1="${X(pi)}" y1="${Y(pts[pi].y)}" x2="${X(ci)}" y2="${Y(pts[ci].y)}" stroke="var(--brand2)" stroke-width="2" stroke-dasharray="3 3"/>` : ''}
    ${pts.map((p, i) => !fin(p) ? '' : `<circle cx="${X(i)}" cy="${Y(p.y)}" r="${p.cur ? 4 : 3}" fill="${p.cur ? 'var(--panel)' : 'var(--brand2)'}" stroke="var(--brand2)" stroke-width="${p.cur ? 2 : 0}"><title>${esc(tip(p))}</title></circle><circle cx="${X(i)}" cy="${Y(p.y)}" r="9" fill="transparent"><title>${esc(tip(p))}</title></circle>`).join('')}
    <text x="${L - 4}" y="${Y(hi) + 4}" text-anchor="end">${esc(fmt(hi))}</text><text x="${L - 4}" y="${Y(mid) + 4}" text-anchor="end">${esc(fmt(mid))}</text><text x="${L - 4}" y="${Y(lo) + 4}" text-anchor="end">${esc(fmt(lo))}</text>
    ${xl}</svg>${note ? `<p class="muted" style="margin:2px 0 0;font-size:12px">${note}</p>` : ''}`;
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
function multiLine(xs, lines, { fmt = v => nl(v, 1), cur = -1, marks = [] } = {}) {  // marks: [{i, t}] vertical reference lines (e.g. a new rule edition)
  const ok = lines.flatMap(l => l.pts.filter(v => v != null && isFinite(v))); if (ok.length < 2) return '<p class="muted">Te weinig gegevens.</p>';
  const W = 640, H = 220, L = 40, Rm = 52, T = 10, B = 24, lo = Math.min(0, ...ok), hi = Math.max(...ok) || 1;
  const X = i => L + (xs.length > 1 ? i / (xs.length - 1) : 0.5) * (W - L - Rm), Y = v => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi];
  let out = `<svg class="spark multi" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(lines.map(l => l.name).join(', '))} per seizoen">`;
  out += ticks.map(v => `<line x1="${L}" x2="${W - Rm}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${Y(v) + 4}" text-anchor="end">${esc(fmt(v))}</text>`).join('');
  out += `<text x="${L}" y="${H - 6}">${esc(xs[0])}</text><text x="${W - Rm}" y="${H - 6}" text-anchor="end">${esc(xs[xs.length - 1])}</text>`;
  out += marks.map(mk => `<line x1="${X(mk.i)}" x2="${X(mk.i)}" y1="${T}" y2="${H - B}" stroke="var(--mute)" stroke-dasharray="3 3"/><text x="${X(mk.i) + 3}" y="${T + 9}" class="mk">${esc(mk.t)}</text>`).join('');
  const ends = [];  // end labels use l.short when given (the legend has the full name)
  for (const l of lines) {
    const segs = [];
    let seg = []; l.pts.forEach((v, i) => { if (v == null || !isFinite(v) || i === cur) { if (seg.length) segs.push(seg); seg = []; } else seg.push([X(i), Y(v)]); }); if (seg.length) segs.push(seg);
    if (cur > 0 && isFinite(l.pts[cur]) && l.pts[cur] != null && isFinite(l.pts[cur - 1]) && l.pts[cur - 1] != null) out += `<line x1="${X(cur - 1)}" y1="${Y(l.pts[cur - 1])}" x2="${X(cur)}" y2="${Y(l.pts[cur])}" stroke="${l.color}" stroke-width="2" stroke-dasharray="3 3"/>`;
    out += segs.map(sg => sg.length > 1 ? `<polyline points="${sg.map(p => p.map(q => q.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${l.color}" stroke-width="2"${l.dash ? ' stroke-dasharray="6 4"' : ''}/>` : '').join('');
    out += l.flat ? '' : l.pts.map((v, i) => v == null || !isFinite(v) ? '' : `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3.5" fill="${i === cur ? 'var(--panel)' : l.color}" stroke="${i === cur ? l.color : 'var(--panel)'}" stroke-width="${i === cur ? 2 : 1.5}"><title>${esc(l.name)} ${esc(xs[i])}${i === cur ? ' (lopend seizoen)' : ''}: ${esc(fmt(v))}</title></circle>`).join('');
    const li = l.pts.map((v, i) => v == null || !isFinite(v) ? -1 : i).filter(i => i >= 0).pop();
    if (li != null) ends.push({ y: Y(l.pts[li]), x: X(li), name: l.short || l.name });
  }
  ends.sort((a, b) => a.y - b.y); for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 12) ends[i].y = ends[i - 1].y + 12;  // labels never overlap
  out += ends.map(e => `<text x="${e.x + 6}" y="${e.y + 4}" class="lbl">${esc(e.name)}</text>`).join('');
  return out + '</svg>' + `<p class="legend">${lines.map(l => `<span><i style="background:${l.color}${l.dash ? ';opacity:.6' : ''}"></i>${esc(l.name)}${l.dash ? ' (stippellijn)' : ''}</span>`).join('')}</p>`;
}
V.historiek = async (el) => {
  const hm = D.matches.filter(m => matchOk(m, { team: false, season: false }));
  const pm = played(hm);
  const seasons = [...new Set(hm.map(m => m.s))].sort(bySeason);
  const S = seasonAgg(pm).get('') || new Map();
  const curS = (D.meta.seasons.find(x => x.cur) || {}).id, inPlay = seasons.includes(curS) && D.matches.some(m => m.s === curS && !m.pl && m.d >= today());
  const P = f => seasons.map(s2 => ({ x: seasonName(s2), y: S.get(s2) ? f(S.get(s2), s2) : null, n: S.get(s2)?.n, cur: inPlay && s2 === curS }));
  const refMarks = [{ x: '2013-14', t: 'Straffen worden geregistreerd vanaf 2013-14' }];
  const charts = [
    ['Clubs', P(o => o.clubs.size), { fmt: v => nl(v, 0), cnt: true }],
    ['Spelers in opstellingen', P(o => o.pl.size || null), { fmt: v => nl(v, 0), cnt: true, note: 'Enkel spelers in een opstelling; oude seizoenen hebben minder opstellingen.' }],
    ['Scheidsrechters', P(o => o.refs.size || null), { fmt: v => nl(v, 0), cnt: true, note: 'Geregistreerd vanaf 2013-14; seizoenen zonder waarde: (nog) niet in de data.' }],
    ['Forfaits', P(o => o.ff), { fmt: v => nl(v, 0), cnt: true }],
    ...TREND.map(([id, t2, f, o]) => [t2, P(f), id === 'straf' ? { ...o, marks: refMarks } : id === 'ploegen' ? { ...o, cnt: true } : o]),
  ];
  // series compared: same key figure, one line per division (all seasons; the phase filter applies, the series filter not)
  const cm = played(D.matches.filter(m => m.fase !== 'beker' && (!F.fases.size || F.fases.has(m.fase))));
  const CG = seasonAgg(cm, cmpKey), cSeasons = [...new Set(cm.map(m => m.s))].sort(bySeason);
  const metric = TREND.find(x => x[0] === sortState.cmpm) || TREND[0];
  const cmpLines = CMP.filter(([k]) => CG.has(k)).map(([k, color]) => ({ name: k, color, pts: cSeasons.map(s2 => { const o = CG.get(k).get(s2); return o ? metric[2](o) : null; }) }));
  const cmpTbl = `<details class="cov info"><summary>Toon als tabel</summary><div class="scroll"><table><thead><tr><th class="l">Seizoen</th>${cmpLines.map(l => `<th>${esc(l.name)}</th>`).join('')}</tr></thead><tbody>${cSeasons.map((s2, i) => `<tr><td class="l">${esc(seasonName(s2))}</td>${cmpLines.map(l => `<td>${l.pts[i] == null ? '–' : esc((metric[3].fmt || (v => nl(v, 1)))(l.pts[i]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
  const cmpCard = `<div class="card"><h3>Reeksen vergelijken</h3>${cap('Eén kerncijfer per seizoen, met een lijn per reeks (D1 tot D4 en dames). Zo zie je of een evolutie in heel het Belgische floorball speelt of in één reeks. Reeksen met weinig matchen (bv. de eerste damesseizoenen) schommelen sterker. De reeksfilter geldt hier niet, de fasefilter wel.')}
    <div class="tools"><label class="muted" for="cmpm">Kerncijfer</label><select id="cmpm">${TREND.map(([id, t2]) => `<option value="${id}">${esc(t2)}</option>`).join('')}</select></div>
    ${multiLine(cSeasons.map(seasonName), cmpLines, { fmt: metric[3].fmt || (v => nl(v, 1)), cur: inPlay ? cSeasons.indexOf(curS) : -1 })}${metric[3].note ? `<p class="muted" style="margin:2px 0 0;font-size:12px">${metric[3].note}</p>` : ''}${cmpTbl}</div>`;
  // champions: per season and series (senior and women series): winner of the last title play-off match, otherwise 1st of the official standings
  const champ = [];
  const serSel = F.series.size ? [...F.series] : ['Adults D1', 'Adults', 'Women'];
  for (const s2 of seasons) for (const sn of serSel) {
    const sm = pm.filter(m => m.s === s2 && serMap.get(m.t)?.norm === sn); if (!sm.length) continue;
    const e = [...new Set(sm.map(m => m.t))].map(endOfSeason).find(x => x && x.P && x.podium[0]);
    if (e && e.podSrc[0] !== 'officieel') { champ.push({ s: s2, season: seasonName(s2), ser: sn, who: e.podium[0], r2: e.podium[1] || '', r3: e.podium[2] || '', sc: e.P.S.map(playerName).join(', '), how: 'deels officieel: kampioen afgeleid uit de uitslagen (ontbreekt in de prijzenlijst)' }); continue; }
    const P = e ? e.P : null;
    if (P) { champ.push({ s: s2, season: seasonName(s2), ser: sn, who: teamName(P[1]), r2: P[2] != null ? teamName(P[2]) : '', r3: P[3] != null ? teamName(P[3]) : '', sc: P.S.map(playerName).join(', '), how: 'officieel (federatie)' }); continue; }
    const po = sm.filter(m => m.fase === 'playoffs' && !m.ff);
    let who = '', how = '';
    if (po.length) {
      const lastDay = Math.max(...po.map(m => m.d)); const wins = new Map(); po.forEach(m => { const r = resFor(m, 0); const w = r === 'W' ? m.h : r === 'L' ? m.a : null; if (w) wins.set(teamName(w), (wins.get(teamName(w)) || 0) + 1); });
      const fin = po.filter(m => m.d === lastDay).sort((a, b) => ((wins.get(teamName(b.h)) || 0) + (wins.get(teamName(b.a)) || 0)) - ((wins.get(teamName(a.h)) || 0) + (wins.get(teamName(a.a)) || 0)))[0];
      const r = resFor(fin, 0); if (r !== 'D') { who = teamName(r === 'W' ? fin.h : fin.a); how = `play-offs: ${teamName(fin.h)} – ${teamName(fin.a)} ${fin.hs}-${fin.as} (${dstr(fin.d)})`; }
    }
    if (!who) { const reg = sm.filter(m => m.fase === 'regulier'); const pool = reg.length ? reg : sm.filter(m => m.fase !== 'beker' && m.fase !== 'promdeg'); const byR = new Map(); pool.forEach(m => byR.set(m.r, (byR.get(m.r) || 0) + 1)); const rid = [...byR].sort((a, b) => b[1] - a[1])[0]?.[0]; if (rid != null) { const rm = D.matches.filter(m => m.r === rid); const tab = officialSort(teamTable(rm, false), rm); if (tab.length) { who = tab[0].name; const open = rm.some(m => !m.pl), curS = D.meta.seasons.find(x => x.cur)?.id === s2; how = `1e in het klassement (${tab[0].pts} pnt)${open ? (curS ? ' – seizoen nog bezig' : ' – seizoen niet volledig afgewerkt') : ''}${!po.length && sm.some(m => m.fase === 'playoffs') ? '' : ''}`; } } }
    const unpl = D.matches.filter(m => m.s === s2 && serMap.get(m.t)?.norm === sn && m.fase === 'regulier' && !m.pl && !m.ff && m.d < today()).length;
    if (who) champ.push({ s: s2, season: seasonName(s2), ser: sn, who, r2: '', r3: '', sc: '', how: 'afgeleid: ' + how + (unpl ? ` – let op: ${unpl} match${unpl === 1 ? '' : 'en'} zonder uitslag, geen officiële titel` : '') });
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
  <div class="card"><h3>Trends per seizoen</h3>${cap(`${inPlay ? `Het lopende seizoen (${esc(seasonName(curS))}) is een open bolletje met een stippellijn: totalen zoals clubs, spelers en forfaits zijn pas vergelijkbaar als het seizoen af is. ` : ''}Elke lijn is één kerncijfer per seizoen over ${F.series.size ? esc([...F.series].join(', ')) : 'alle gekozen reeksen samen'}. Ga met de muis over een punt voor de waarde. Kies een reeks bovenaan om één competitie te volgen.`)}<div class="lc">${charts.map(([t2, pts, o]) => `<div><h4>${esc(t2)}</h4>${lineChart(pts, o)}</div>`).join('')}</div></div>
  ${cmpCard}
  <div class="card"><h3>Kampioenen</h3>${cap(`Per seizoen het podium van ${esc(serSel.join(', '))} (kies een reeks om een andere reeks te zien).`)}${ct.html}
  ${titles.size ? `<h3 style="margin-top:14px">Titels per ploeg</h3>${bars([...titles].sort((a, b) => b[1] - a[1]).map(([n, v]) => ({ n, v })), { fmt: v => v + (v === 1 ? ' titel' : ' titels'), top: 12 })}` : ''}
  <p class="note">Bron “officieel”: de prijzenlijst van de federatie (kampioen, tweede, derde, topschutter). Waar die ontbreekt, is de kampioen afgeleid uit de uitslagen: de winnaar van de laatste play-offmatch, anders de eerste in het klassement.</p></div>
  <div class="card"><h3>Records</h3>${cap('Uitschieters over alle seizoenen in de selectie.')}<div class="rec">${bigW ? rec('Grootste overwinning', `${bigW.hs}-${bigW.as}`, bigW) : ''}${most ? rec('Meeste goals in één match', most.hs + most.as, most) : ''}${pg ? rec(`Meeste goals van een speler in één match: ${esc(playerName(pg.id))}`, pg.g, pg.m) : ''}</div>
  <h3 style="margin-top:14px">Topschutters aller tijden</h3>${bars(allTime.map(p => ({ n: p.name, v: p.g, v2: p.a, p, sub: `${p.gp} M · ${p.nseas} seiz.` })), { fmt: (v, i) => `${i.p.g}+${i.p.a}=${i.p.pts}`, top: 15 })}
  <h3 style="margin-top:14px">Langst actieve clubs</h3>${bars([...clubSeasons].sort((a, b) => b[1] - a[1]).map(([c, v]) => ({ n: clubName(c), v })), { fmt: v => `${v} seizoenen`, top: 10 })}</div>`;
  el.insertAdjacentHTML('beforeend', extraRecords(pm));
  ct.bind(el); bindMatchRows(el);
  $('#cmpm').value = metric[0]; $('#cmpm').onchange = e => { sortState.cmpm = e.target.value; render(); };
};

// ---------- routing & render
let exportRows = null;
let renderSeq = 0;
async function render() {
  const seq = ++renderSeq, startHash = location.hash;
  const h = (location.hash || '#overzicht').slice(1).split('?')[0];
  view = V[h] ? h : 'overzicht';
  $$('#tabs a').forEach(a => a.toggleAttribute('aria-current', false) || (a.getAttribute('href') === '#' + view && a.setAttribute('aria-current', 'page')));
  const el = $('#main');
  const seasons = F.seasons.size && view !== 'historiek' ? F.seasons : new Set(D.meta.evseasons);
  if ([...seasons].some(s => !D.loaded.has(s) && D.meta.evseasons.includes(s))) { el.innerHTML = '<p class="load" id="loadmsg">Matchdetails laden…</p>'; await ensureSeasons(seasons); }
  if (seq !== renderSeq) return;
  exportRows = null;
  try { await V[view](el); } catch (err) { console.error(err); el.innerHTML = `<div class="empty">Er ging iets mis bij het tekenen van deze weergave: ${esc(err.message)}</div>`; }
  // chart points with details: shown below the chart on hover, focus or tap (a tooltip alone does not work on touch)
  $$('#main [data-t]').forEach(x => { const show = () => { const t = x.closest('.card')?.querySelector('.mtip'); if (t) t.textContent = x.dataset.t; }; x.addEventListener('click', show); x.addEventListener('focus', show); x.addEventListener('mouseenter', show); });
  // a link opened or a tab clicked while this view was being drawn wins: do not write the old state over it
  if (seq !== renderSeq || location.hash !== startHash) return;
  // a link to a match (…?m=id) opens its report, with the details of its season
  if (matchId && (!$('#dlg').classList.contains('open') || shownMatch !== matchId)) { const mm = D.matches.find(x => x.id === matchId); if (mm) { await ensureSeasons([mm.s]); if (seq === renderSeq) openMatch(matchId); } else matchId = null; }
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
  if (view === 'scheidsrechters' && duoId) p.set('duo', duoId);
  if (matchId) p.set('m', matchId);
  const L = LOCAL[view] && LOCAL[view]();
  if (L) { if (L.st.q) p.set('q', L.st.q); if (L.st.min != null && L.st.min !== L.def) p.set('min', L.st.min); }
  if (view === 'straffen' && sortState.penCode?.c) p.set('code', sortState.penCode.c);
  if (view === 'clubs' && sortState.club?.id) p.set('club', sortState.club.id);
  if (view === 'ploegen' && F.teams.size === 1 && sortState.dash && sortState.dash.tab !== 'overzicht') p.set('pt', sortState.dash.tab);
  if (view === 'ploegen' && F.teams.size !== 1 && sortState.cmp) { if (sortState.cmp.teams.length) p.set('cmp', sortState.cmp.teams.join('|')); if (sortState.cmp.ref.join() !== 'avg') p.set('ref', sortState.cmp.ref.join(',') || '-'); }
  const T = MAIN_TABLE[view] && sortState[MAIN_TABLE[view]()];
  if (T && T.key && T.key !== T.def) p.set('o', (T.dir > 0 ? '' : '-') + T.key);
  return p.toString();
}
// per view: the local search and minimum, and the main table (its sort order is part of the link)
const LOCAL = { matchen: () => sortState.matchen && { st: sortState.matchen }, spelers: () => sortState.sp && { st: sortState.sp, def: F.rel ? 5 : 1 },
  keepers: () => sortState.kp && { st: sortState.kp, def: 30 }, scheidsrechters: () => sortState.refFilter && { st: sortState.refFilter, def: 5 } };
const MAIN_TABLE = { spelers: () => 'spelers' + (F.rel ? 'R' : ''), keepers: () => 'keepers' + (F.rel ? 'R' : ''), ploegen: () => 'ploegen' + (F.rel ? 'R' : ''), scheidsrechters: () => 'refs' };
// link to another tab with the same filters (no local search, sort or open match)
function filterHash(v) { const p = new URLSearchParams(stateQuery()); for (const k of ['p', 'sr', 'duo', 'm', 'q', 'min', 'code', 'club', 'o', 'pt', 'cmp', 'ref']) p.delete(k); const q = p.toString(); return '#' + v + (q ? '?' + q : ''); }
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
  duoId = /^\d+-\d+$/.test(p.get('duo') || '') ? p.get('duo') : null;
  matchId = +p.get('m') || null;
  const v = (h.slice(0, i) || 'overzicht'), q = p.get('q') || '', mn = p.get('min');
  const init = { matchen: () => sortState.matchen || (sortState.matchen = { page: 0, q: '', only: 'all' }), spelers: () => sortState.sp || (sortState.sp = { q: '', min: F.rel ? 5 : 1 }),
    keepers: () => sortState.kp || (sortState.kp = { min: 30 }), scheidsrechters: () => sortState.refFilter || (sortState.refFilter = { min: 5, q: '' }) }[v];
  if (init) { const st = init(); if ('q' in st || q) st.q = q.slice(0, 80); if (mn != null && isFinite(+mn)) st.min = Math.max(0, Math.min(10000, +mn)); }
  if (v === 'straffen' && p.get('code')) (sortState.penCode || (sortState.penCode = {})).c = p.get('code').slice(0, 12);
  if (v === 'clubs' && +p.get('club')) (sortState.club || (sortState.club = {})).id = +p.get('club');
  if (v === 'ploegen') { const pt = p.get('pt'); dashState().tab = DTABS.some(x => x[0] === pt) ? pt : 'overzicht';
    const c = cmpState(); c.teams = list('cmp', '|').slice(0, 4).map(x => x.slice(0, 80)); const r = p.get('ref'); c.ref = r == null ? ['avg'] : r.split(',').filter(x => CMP_REF.some(y => y[0] === x)); }
  const o = p.get('o'), tid = MAIN_TABLE[v] && MAIN_TABLE[v]();
  if (o && tid && /^-?[a-z0-9]{1,12}$/i.test(o)) sortState[tid] = { ...(sortState[tid] || {}), key: o.replace(/^-/, ''), dir: o.startsWith('-') ? -1 : 1 };
}
addEventListener('claude:export', e => { const t = $('#main table'); if (exportRows && t) e.detail.setRows('#' + t.id, exportRows()); });

// =====================================================================================================
// ---------- 2.0 shared per-match layer. Every figure of the team dashboard and the comparison is a sum over
// these per-match facts, so the same number is computed the same way everywhere (see methodology).

// shots on goal = saves + goals against of the opponent's goalkeepers (registered from 2020-21). Kept per side
// only where those goals against add up to the goals scored (with or without empty-net goals): otherwise unknown.
const _sog = new Map();
function shotsOnGoal(m) {
  if (_sog.has(m.id)) return _sog.get(m.id);
  let res = null;
  if (m.pl && !m.ff && m.hs != null && hasSv(m.id)) {
    const lu = D.lu.get(m.id) || [], ev = D.ev.get(m.id) || [];
    const en = [0, 0]; for (const e of ev) if (e[1] === 'G' && (hasCode(e[9], 'EN') || hasCode(e[9], 'WG'))) en[e[4] === m.h ? 0 : 1]++;
    res = { sog: [null, null], sv: [null, null], ga: [null, null] };  // sog[s]: shots of side s; sv/ga[s]: keepers of side s
    for (const s of [0, 1]) {
      const ks = lu.filter(l => l[6] && l[1] === (s ? m.a : m.h));
      const sv = ks.reduce((a, l) => a + l[7], 0), ga = ks.reduce((a, l) => a + l[8], 0), scored = s ? m.hs : m.as;
      if (!ks.length || sv + ga === 0) continue;
      if (ga === scored || ga === scored - en[1 - s]) { res.sv[s] = sv; res.ga[s] = ga; res.sog[1 - s] = sv + ga; }
    }
  }
  if (D.loaded.has(m.s)) _sog.set(m.id, res);
  return res;
}

// numerical strength, rebuilt from the timed penalties (from 2013-14). Rules (IFF): at most two penalised players of
// a team serve at once (at least three court players stay), further penalties wait; a goal by the team with more
// players ends the oldest running 2-minute part of the other team (2+2: its first part ends and the second starts);
// 5 minutes and match penalties run in full; a 10-minute personal penalty does not reduce the team. A match penalty
// without its own bench penalty at the same moment counts as 5 minutes (technical match penalty 301 from 2022: 2).
// Not known from the source: a goalkeeper replaced by a court player, delayed penalties. Checked against the PP/SH
// labels the federation puts on goals (see methodology).
function penParts(e, ev) {
  const p = String(e[8] || '');
  if (p === 'B2') return [[120, 1]];
  if (p === 'B2+2') return [[120, 1], [120, 1]];
  if (p === 'B5') return [[300, 0]];
  if (p.startsWith('MP')) {
    const own = ev.some(x => x !== e && x[1] === 'P' && x[4] === e[4] && x[2] === e[2] && Math.abs(x[3] - e[3]) <= 5 && /^B/.test(String(x[8])));
    return own ? null : p === 'MP' && e[9] === '301' ? [[120, 1]] : [[300, 0]];
  }
  return null;
}
// players on the rink without the goalkeeper and the bench penalties served at once (BFF rules 7.1.3, 10.4):
// big field 5 + goalkeeper, at most 2 penalised; U8/U10 4 field players without goalkeeper and U13 girls 3 + goalkeeper,
// at most 1 penalised at the same time on the small field
function fieldRule(t) { const n = serMap.get(t)?.norm || ''; return /^U(8|10)\b/.test(n) ? { base: 4, cap: 1, gk: false } : /U13.*(girl|meisje|fille)/i.test(n) ? { base: 3, cap: 1, gk: true } : { base: 5, cap: 2, gk: true }; }
const _str = new Map();
function strength(m) {
  if (_str.has(m.id)) return _str.get(m.id);
  const tl = m.pl && !m.ff && D.penSeason.has(m.s) && (D.ev.get(m.id) || []).length ? timeline(m) : null;
  let res = null;
  if (tl) {
    const L = periodLen(m.t), at = e => (e[2] - 1) * L + (e[2] === 4 ? e[3] : Math.min(e[3], L));
    const ev = tl.map(x => x.e), ot = ev.filter(e => e[2] === 4);  // the order of the match report, also within one second
    const end = ot.length ? Math.max(3 * L, ...ot.map(at)) : 3 * L;
    const act = [[], []], q = [[], []], segs = [], goals = []; let now = 0, ok = true;
    const FR = fieldRule(m.t), n = s => FR.base - Math.min(FR.cap, act[s].length);  // court players without the goalkeeper
    const push = to => { if (to <= now) return; const last = segs[segs.length - 1]; if (last && last.h === n(0) && last.a === n(1)) last.to = to; else segs.push({ from: now, to, h: n(0), a: n(1) }); now = to; };
    const fill = (s, t) => { while (act[s].length < FR.cap && q[s].length) { const p = q[s].shift(); act[s].push({ p, k: 0, start: t, end: t + p.parts[0][0] }); } };
    const next = (s, a, t) => { if (a.k + 1 < a.p.parts.length) { a.k++; a.start = t; a.end = t + a.p.parts[a.k][0]; } else { act[s].splice(act[s].indexOf(a), 1); fill(s, t); } };
    const advance = to => { for (;;) { let b = null; for (const s of [0, 1]) for (const a of act[s]) if (!b || a.end < b.a.end) b = { s, a }; if (!b || b.a.end > to) break; push(b.a.end); next(b.s, b.a, b.a.end); } push(to); };
    for (const e of ev) {
      const t = Math.min(at(e), end);
      if (e[1] === 'P') {
        const s = e[4] === m.h ? 0 : e[4] === m.a ? 1 : -1; if (s < 0) { ok = false; break; }
        const parts = penParts(e, ev); if (!parts) continue;
        advance(t); q[s].push({ parts, t }); fill(s, t);
      } else if (e[1] === 'G' || e[1] === 'O') {
        advance(t);
        const s = (e[4] === m.h) !== (e[1] === 'O') ? 0 : 1, d = n(s) - n(1 - s);
        goals.push({ e, s, t, st: d > 0 ? 'PP' : d < 0 ? 'SH' : 'ES', on: [n(0), n(1)], since: d ? t - Math.min(...act[d > 0 ? 1 - s : s].map(a => a.start)) : null });
        if (d > 0) { const rel = act[1 - s].filter(a => a.p.parts[a.k][1]).sort((x, y) => x.start - y.start)[0]; if (rel) next(1 - s, rel, t); }
      }
    }
    if (ok) {
      advance(end);
      const o = { base: FR.base, cap: FR.cap, segs, goals, end, ppT: [0, 0], ppOpp: [0, 0], ppG: [0, 0], shG: [0, 0] };
      const prev = [false, false];
      for (const g of segs) for (const s of [0, 1]) { const adv = (s ? g.a - g.h : g.h - g.a) > 0; if (adv) { o.ppT[s] += g.to - g.from; if (!prev[s]) o.ppOpp[s]++; } prev[s] = adv; }
      for (const g of goals) { if (g.st === 'PP') o.ppG[g.s]++; else if (g.st === 'SH') o.shG[g.s]++; }
      // a goal in the same second as the penalty that gave the advantage: a powerplay of 0 seconds, still one chance
      for (const g of goals) if (g.st === 'PP' && !segs.some(x => x.from <= g.t && g.t <= x.to && (g.s ? x.a - x.h : x.h - x.a) > 0)) o.ppOpp[g.s]++;
      res = o;
    }
  }
  if (D.loaded.has(m.s)) _str.set(m.id, res);
  return res;
}
// agreement of the rebuilt strength with the federation's PP/SH labels (tests and methodology)
function strengthCheck(ms) {
  const c = { matches: 0, ppLab: 0, ppHit: 0, shLab: 0, shHit: 0, unl: 0, unlES: 0, recPP: 0, recPPlab: 0 };
  for (const m of played(ms)) {
    const st = strength(m); if (!st || !D.codeSeason.has(m.s)) continue;
    c.matches++;
    for (const g of st.goals) {
      if (g.e[1] !== 'G') continue;
      const pp = hasCode(g.e[9], 'PP'), sh = hasCode(g.e[9], 'SH');
      if (pp) { c.ppLab++; if (g.st === 'PP') c.ppHit++; } else if (sh) { c.shLab++; if (g.st === 'SH') c.shHit++; } else { c.unl++; if (g.st === 'ES') c.unlES++; }
      if (g.st === 'PP') { c.recPP++; if (pp) c.recPPlab++; }
    }
  }
  return c;
}

// one team in one match: everything the dashboard adds up. sport = false for a forfeit: it counts in the
// standings (W-D-L, points) but not in the sporting figures (goals, shots, penalties, timing).
function teamGame(m, side) {
  const team = side ? m.a : m.h, opp = side ? m.h : m.a, e = effScore(m), res = resFor(m, side);
  const p = m.per || [];
  const o = { m, side, team, opp, res, pts: res === 'W' ? 2 : res === 'D' ? 1 : 0, gf: side ? e.a : e.h, ga: side ? e.h : e.a, sport: !m.ff,
    per: [0, 1, 2, 3].map(i => side ? (p[5 + i] || 0) : (p[i] || 0)), pa: [0, 1, 2, 3].map(i => side ? (p[i] || 0) : (p[5 + i] || 0)), hasPer: !m.ff && p.some(Boolean) };
  if (!o.sport) return o;
  const ev = D.ev.get(m.id) || [], lu = D.lu.get(m.id) || [];
  const sh = shotsOnGoal(m);
  if (sh) { o.sogF = sh.sog[side]; o.sogA = sh.sog[1 - side]; if (o.sogA != null) { o.sv = sh.sv[side]; o.gaK = sh.ga[side]; } }
  // goal details: only when the report has every goal of this team
  const gl = ev.filter(x => (x[1] === 'G' && x[4] === team) || (x[1] === 'O' && x[4] === opp));
  if (gl.length === o.gf && D.codeSeason.has(m.s)) {
    const own = gl.filter(x => x[1] === 'G');
    o.gd = { assisted: own.filter(x => x[6]).length, pp: own.filter(x => hasCode(x[9], 'PP')).length, sh: own.filter(x => hasCode(x[9], 'SH')).length,
      ps: own.filter(x => hasCode(x[9], 'PS')).length, scorers: new Set(own.map(x => x[5]).filter(Boolean)), pointers: new Set(own.flatMap(x => [x[5], x[6]]).filter(Boolean)) };
  }
  if (D.penSeason.has(m.s) && ev.length) {
    o.pim = 0; o.taken = 0; o.drawn = 0;
    for (const x of ev) if (x[1] === 'P') { if (x[4] === team) { o.pim += penMin(x[8]); if (isBench(x[8])) o.taken++; } else if (x[4] === opp && isBench(x[8])) o.drawn++; }
    o.ppgL = ev.filter(x => x[1] === 'G' && x[4] === team && hasCode(x[9], 'PP')).length;  // labelled by the federation
    o.ppgaL = ev.filter(x => x[1] === 'G' && x[4] === opp && hasCode(x[9], 'PP')).length;
  }
  if (lu.length && seasonYear(m.s) >= 2013) { const r = lu.filter(l => l[1] === team); if (r.length >= 5) { o.roster = r.map(l => l[2]); o.players = r.length; } }
  const st = strength(m);
  if (st && stValid(m)) Object.assign(o, { ppOpp: st.ppOpp[side], ppG: st.ppG[side], ppT: st.ppT[side], pkOpp: st.ppOpp[1 - side], pkGA: st.ppG[1 - side], pkT: st.ppT[1 - side], shG: st.shG[side], shGA: st.shG[1 - side],
    stG: st.goals.map(g => ({ per: g.e[2], mine: g.s === side, st: g.st })) });
  else if (st) o.stOld = true;
  const tl = timeline(m);
  if (tl) {
    const L = periodLen(m.t), secs = [0, 0, 0], gIn = [0, 0, 0], aIn = [0, 0, 0], late = [0, 0], goalsT = [], evT = [], t5 = 3 * L - 300;
    let last = 0, d = 0, first = null, maxL = 0, maxD = 0, leader = 0, leadCh = 0, eq = 0, ahead = 0, at5 = null;
    const stAt = new Map((o.stG ? st.goals : []).map(g => [g.e, g.st]));
    for (const { e } of tl) {
      if (e[1] === 'P' && D.penSeason.has(m.s)) { if (e[2] >= 1 && e[2] <= 3) evT.push({ k: 'P', per: e[2], s: e[3], mine: e[4] === team, min: penMin(e[8]) }); continue; }
      if (e[1] !== 'G' && e[1] !== 'O') continue;
      const t = e[2] >= 4 ? 3 * L + e[3] : (e[2] - 1) * L + Math.min(e[3], L), tc = Math.min(t, 3 * L);
      if (at5 == null && t > t5) at5 = d;  // score 5 minutes before the end of regular time
      secs[st3(d)] += Math.max(0, tc - last); last = Math.max(last, tc);
      const mine = ((e[4] === m.h) !== (e[1] === 'O')) === !side;
      if (e[2] <= 3) { if (mine) gIn[st3(d)]++; else aIn[st3(d)]++; if (t > t5 && d === 0) late[mine ? 0 : 1]++; }
      const nd = d + (mine ? 1 : -1);
      if (mine && nd === 0) eq++; if (mine && d === 0) ahead++;
      const ldr = Math.sign(nd); if (ldr && leader && ldr !== leader) leadCh++; if (ldr) leader = ldr;
      d = nd; maxL = Math.max(maxL, d); maxD = Math.min(maxD, d); if (first == null) first = mine;
      goalsT.push({ t, mine, per: e[2] }); if (e[2] >= 1 && e[2] <= 3) evT.push({ k: 'G', per: e[2], s: e[3], mine, st: stAt.get(e) });
    }
    if (at5 == null) at5 = d;
    secs[st3(d)] += Math.max(0, 3 * L - last);
    Object.assign(o, { secs, first, gIn, aIn, late, goalsT, evT, L, at5, maxLead: maxL, maxDef: -maxD, leadCh, eq, ahead, eqAfterDef: eq > 0 });
  }
  return o;
}
function teamGames(name, ms) {
  const out = [];
  for (const m of played(ms)) for (const side of [0, 1]) if (teamName(side ? m.a : m.h) === name) out.push(teamGame(m, side));
  return out.sort((a, b) => a.m.d - b.m.d || a.m.id - b.m.id);
}
// totals with their own denominators: every figure knows over how many matches it was computed
function aggGames(gs) {
  const A = { gp: gs.length, w: 0, d: 0, l: 0, pts: 0, sp: 0, gf: 0, ga: 0, per: [0, 0, 0, 0], pa: [0, 0, 0, 0], perN: 0, sogF: 0, sogFn: 0, gfSog: 0, sogA: 0, sogAn: 0, sv: 0, gaK: 0,
    gdN: 0, ast: 0, ppL: 0, shL: 0, psL: 0, gdGoals: 0, scorersPer: 0, penN: 0, pim: 0, taken: 0, drawn: 0, ppgL: 0, ppgaL: 0, stN: 0, ppOpp: 0, ppG: 0, ppT: 0, pkOpp: 0, pkGA: 0, pkT: 0,
    shG: 0, shGA: 0, rosterN: 0, players: 0, tlN: 0, secs: [0, 0, 0], firstN: 0, ge3: 0, ge5: 0, ge7: 0, zero: 0, cs: 0, le1: 0, le2: 0, le3: 0, ge5a: 0, wins1: 0, close: 0 };
  for (const g of gs) {
    if (g.res === 'W') A.w++; else if (g.res === 'D') A.d++; else A.l++;
    A.pts += g.pts;
    if (!g.sport) continue;
    A.sp++; A.gf += g.gf; A.ga += g.ga;
    if (g.gf >= 3) A.ge3++; if (g.gf >= 5) A.ge5++; if (g.gf >= 7) A.ge7++; if (!g.gf) A.zero++;
    if (!g.ga) A.cs++; if (g.ga <= 1) A.le1++; if (g.ga <= 2) A.le2++; if (g.ga <= 3) A.le3++; if (g.ga >= 5) A.ge5a++;
    if (Math.abs(g.gf - g.ga) <= 1) { A.close++; if (g.res === 'W') A.wins1++; }
    if (g.hasPer) { A.perN++; for (let i = 0; i < 4; i++) { A.per[i] += g.per[i]; A.pa[i] += g.pa[i]; } }
    if (g.sogF != null) { A.sogF += g.sogF; A.sogFn++; A.gfSog += g.gf; }
    if (g.sogA != null) { A.sogA += g.sogA; A.sogAn++; A.sv += g.sv; A.gaK += g.gaK; }
    if (g.gd) { A.gdN++; A.gdGoals += g.gf; A.ast += g.gd.assisted; A.ppL += g.gd.pp; A.shL += g.gd.sh; A.psL += g.gd.ps; A.scorersPer += g.gd.scorers.size; }
    if (g.pim != null) { A.penN++; A.pim += g.pim; A.taken += g.taken; A.drawn += g.drawn; A.ppgL += g.ppgL; A.ppgaL += g.ppgaL; }
    if (g.ppOpp != null) { A.stN++; for (const k of ['ppOpp', 'ppG', 'ppT', 'pkOpp', 'pkGA', 'pkT', 'shG', 'shGA']) A[k] += g[k]; }
    if (g.roster) { A.rosterN++; A.players += g.players; }
    if (g.secs) { A.tlN++; for (let i = 0; i < 3; i++) A.secs[i] += g.secs[i]; if (g.first != null) A.firstN++; }
  }
  return A;
}
// the figures compared on the dashboard, in the comparison and as percentiles. hi: a higher value is better.
// n: matches (or shots) the figure rests on; N: matches it could have used. min: the minimum before a value is
// used in ranks and percentiles (set per figure in the dashboard, see DASH_MIN).
const ratio = (a, b) => b ? a / b : null;
const TM = [
  { k: 'ppm', n: 'Punten per match', v: A => ratio(A.pts, A.gp), cov: A => [A.gp, A.gp], f: v => nl(v, 2), hi: 1 },
  { k: 'win', n: 'Winstpercentage', v: A => ratio(A.w, A.gp), cov: A => [A.gp, A.gp], f: v => nl(v * 100, 0) + '%', hi: 1, pct: 1 },
  { k: 'gfm', n: 'Goals voor per match', v: A => ratio(A.gf, A.sp), cov: A => [A.sp, A.gp], f: v => nl(v, 2), hi: 1 },
  { k: 'gam', n: 'Goals tegen per match', v: A => ratio(A.ga, A.sp), cov: A => [A.sp, A.gp], f: v => nl(v, 2), hi: 0 },
  { k: 'gdm', n: 'Doelsaldo per match', v: A => ratio(A.gf - A.ga, A.sp), cov: A => [A.sp, A.gp], f: v => (v > 0 ? '+' : '') + nl(v, 2), hi: 1 },
  { k: 'sogf', n: 'Schoten op doel per match', v: A => ratio(A.sogF, A.sogFn), cov: A => [A.sogFn, A.sp], f: v => nl(v, 1), hi: 1, min: 'm' },
  { k: 'soga', n: 'Schoten op doel tegen per match', v: A => ratio(A.sogA, A.sogAn), cov: A => [A.sogAn, A.sp], f: v => nl(v, 1), hi: 0, min: 'm' },
  { k: 'sdif', n: 'Schotensaldo per match', v: A => A.sogFn && A.sogAn ? A.sogF / A.sogFn - A.sogA / A.sogAn : null, cov: A => [Math.min(A.sogFn, A.sogAn), A.sp], f: v => (v > 0 ? '+' : '') + nl(v, 1), hi: 1, min: 'm' },
  { k: 'fin', n: 'Afwerking (goals per schot op doel)', v: A => ratio(A.gfSog, A.sogF), cov: A => [A.sogFn, A.sp], f: v => nl(v * 100, 1) + '%', hi: 1, pct: 1, min: 's', shots: A => A.sogF },
  { k: 'svp', n: 'Reddingspercentage', v: A => ratio(A.sv, A.sv + A.gaK), cov: A => [A.sogAn, A.sp], f: v => nl(v * 100, 1) + '%', hi: 1, pct: 1, min: 's', shots: A => A.sv + A.gaK },
  { k: 'ppL', n: 'PP-goals per bankstraf van de tegenstander', v: A => ratio(A.ppgL, A.drawn), cov: A => [A.penN, A.sp], f: v => nl(v, 2), hi: 1 },
  { k: 'pkL', n: 'PP-tegengoals per eigen bankstraf', v: A => ratio(A.ppgaL, A.taken), cov: A => [A.penN, A.sp], f: v => nl(v, 2), hi: 0 },
  { k: 'pim', n: 'Strafminuten per match', v: A => ratio(A.pim, A.penN), cov: A => [A.penN, A.sp], f: v => nl(v, 1), hi: 0 },
  { k: 'ppp', n: 'Powerplaypercentage (vanaf 2021-22)', v: A => ratio(A.ppG, A.ppOpp), cov: A => [A.stN, A.sp], f: v => nl(v * 100, 1) + '%', hi: 1, pct: 1, min: 'pp', opp: A => A.ppOpp },
  { k: 'pkp', n: 'Boxplaypercentage (vanaf 2021-22)', v: A => A.pkOpp ? 1 - A.pkGA / A.pkOpp : null, cov: A => [A.stN, A.sp], f: v => nl(v * 100, 1) + '%', hi: 1, pct: 1, min: 'pp', opp: A => A.pkOpp },
  { k: 'stn', n: 'Netto special teams per match', v: A => A.stN ? (A.ppG + A.shG - A.pkGA - A.shGA) / A.stN : null, cov: A => [A.stN, A.sp], f: v => (v > 0 ? '+' : '') + nl(v, 2), hi: 1 },
];
const DASH_MIN = { m: 3, s: 50, pp: 10, ww: 5 };  // defaults: matches with shot data, shots; changeable per view (minimum list)
const TMk = Object.fromEntries(TM.map(x => [x.k, x]));
const covTxt = ([n, N]) => n === N ? `${n} M` : `${n}/${N} M`;
const pctOf = (a, b) => b ? `${nl(a / b * 100, 0)}% <span class="muted">(${a}/${b})</span>` : '–';
// a value may be ranked when it rests on enough data (minimum matches with shot data, or minimum shots)
function enough(t, A, min) { if (t.v(A) == null) return false; if (t.min === 'm') return t.cov(A)[0] >= min.m; if (t.min === 's') return t.shots(A) >= min.s; if (t.min === 'pp') return t.opp(A) >= (min.pp ?? DASH_MIN.pp); return A.gp >= 1; }

// competition of a team in the selection: the series it played (all teams, team filter ignored)
function compOf(name, ms) {
  const cnt = new Map(); for (const m of played(ms)) if (teamName(m.h) === name || teamName(m.a) === name) cnt.set(m.t, (cnt.get(m.t) || 0) + 1);
  // per season the series with the most matches of this team (its league; play-off and promotion rounds are short)
  const best = new Map(); for (const [t, n] of cnt) { const s = serMap.get(t)?.season, b = best.get(s); if (!b || n > b[1]) best.set(s, [t, n]); }
  const ts = new Set([...best.values()].map(x => x[0]));
  return filtered({ team: false }).filter(m => ts.has(m.t));
}
function compTeams(cms) {
  const by = new Map();
  for (const m of played(cms)) for (const side of [0, 1]) { const n = teamName(side ? m.a : m.h); if (!by.has(n)) by.set(n, []); by.get(n).push(teamGame(m, side)); }
  return [...by].map(([name, gs]) => ({ name, gs: gs.sort((a, b) => a.m.d - b.m.d), A: aggGames(gs) }));
}
// rank (1 = best) and percentile ("better than x% of the other teams") of a team for one figure
function rankOf(t, name, rows, min) {
  const ok = rows.filter(r => enough(t, r.A, min)); const me = ok.find(r => r.name === name); if (!me) return null;
  const v = t.v(me.A), better = ok.filter(r => r !== me && (t.hi ? t.v(r.A) > v : t.v(r.A) < v)).length, worse = ok.filter(r => r !== me && (t.hi ? t.v(r.A) < v : t.v(r.A) > v)).length;
  return { rank: better + 1, of: ok.length, pct: ok.length > 1 ? worse / (ok.length - 1) : null };
}
// competition average per team-match (all goals of all teams / all their matches), never an average of averages
function compAvg(rows) { const all = aggGames(rows.flatMap(r => r.gs)); return all; }

// =====================================================================================================
// ---------- 2.1 team dashboard (Ploegen with one team selected)
const DTABS = [['overzicht', 'Overzicht'], ['aanval', 'Aanval'], ['verdediging', 'Verdediging'], ['st', 'Special teams'], ['verloop', 'Wedstrijdverloop'], ['tijd', 'Tijd'], ['spelers', 'Spelers'], ['evolutie', 'Evolutie'], ['kalender', 'Kalender'], ['tegenstanders', 'Tegenstanders'], ['historiek', 'Historiek']];
function dashState() { return sortState.dash || (sortState.dash = { tab: 'overzicht', last: 0, minM: DASH_MIN.m, minS: DASH_MIN.s, ind: ['gf', 'ga', 'pts'], mode: 'r5', split: 0 }); }
async function teamDashboard(el, name) {
  const st = dashState(), ms = filtered();
  { const cur = [...new Set(played(ms).map(m => m.s))].sort(bySeason).pop(), prev = D.meta.seasons.map(x => x.id).filter(x => cur != null && bySeason(x, cur) < 0).sort(bySeason).pop(); if (prev != null) { const seq0 = renderSeq; await ensureSeasons([prev]); if (seq0 !== renderSeq) return; } }
  const cms = compOf(name, ms), rows = compTeams(cms), me = rows.find(r => r.name === name);
  const allG = teamGames(name, ms);
  const min = { m: st.minM, s: st.minS, pp: st.minPP ?? DASH_MIN.pp, ww: st.minWW ?? DASH_MIN.ww };
  const youth = allG.some(g => isYouth(g.m.t));
  const series = [...new Set(allG.map(g => serMap.get(g.m.t)?.norm).filter(Boolean))];
  const seasons = [...new Set(allG.map(g => g.m.s))].sort(bySeason);
  const head = `<div class="card dash-head"><p class="muted" style="margin:0"><a href="#ploegen" id="dall">← alle ploegen</a></p><h2 style="margin:4px 0">${esc(name)}</h2>
    <p style="float:right;margin:0;display:flex;gap:6px"><button type="button" class="btn ghost" id="dfav" aria-pressed="${favTeam() === name}" title="Favoriete ploeg (alleen in deze browser bewaard)">${favTeam() === name ? '★ Favoriet' : '☆ Favoriet'}</button><button type="button" class="btn ghost" id="dprint" title="Druk dit onderdeel af of bewaar het als PDF (via de browser)">Afdrukken</button></p>
    <p class="muted" style="margin:0 0 8px">${esc(series.join(', ') || 'geen matchen in de selectie')} · ${esc(seasons.map(seasonName).join(', '))}${allG.length ? ` · ${allG.length} matchen` : ''}</p>
    <nav class="subtabs" role="tablist" aria-label="Onderdelen van het ploegprofiel">${DTABS.map(([k, t]) => `<button type="button" role="tab" data-dt="${k}" aria-selected="${st.tab === k}" class="${st.tab === k ? 'on' : ''}">${t}</button>`).join('')}</nav></div>`;
  let body = '', bind = () => {};
  if (!allG.length && st.tab !== 'historiek') body = `<div class="empty">Deze ploeg speelde geen matchen in de huidige selectie. Kies een ander seizoen of open de Historiek.</div>`;
  else if (st.tab === 'overzicht') ({ body, bind } = dashOverview(name, allG, rows, me, min, st, ms));
  else if (st.tab === 'aanval') ({ body, bind } = dashAttack(name, allG, rows, min, youth));
  else if (st.tab === 'verdediging') ({ body, bind } = dashDefence(name, allG, rows, min, st));
  else if (st.tab === 'verloop') ({ body, bind } = dashFlow2(name, allG, rows, ms));
  else if (st.tab === 'st') ({ body, bind } = dashSpecial(name, allG, rows, min));
  else if (st.tab === 'tijd') ({ body, bind } = dashTime(name, allG));
  else if (st.tab === 'spelers') ({ body, bind } = dashPlayers(name, allG, min, st, youth));
  else if (st.tab === 'evolutie') ({ body, bind } = dashEvolution(name, allG, rows, st));
  else if (st.tab === 'kalender') ({ body, bind } = dashCalendar(name, ms));
  else if (st.tab === 'tegenstanders') { const hh = h2hBlock(ms); body = hh.html || '<div class="empty">Geen tegenstanders in de selectie.</div>'; bind = e => hh.bind(e); }
  else { body = teamProfile(name) || '<div class="empty">Geen matchen van deze ploeg in de databank.</div>'; }
  el.innerHTML = covNote(ms, ['pen', 'sv']) + head + body;
  $('#dall', el).onclick = e => { e.preventDefault(); F.teams.clear(); W.team.summary(); onFilter(); };
  $$('[data-dt]', el).forEach(b => b.onclick = () => { st.tab = b.dataset.dt; render(); });
  noteRecent(name);
  $('#dfav', el).onclick = () => { store.set('fav', favTeam() === name ? '' : name); render(); };
  $('#dprint', el).onclick = () => printView('main');
  bind(el);
}
// dashboard tile: value, label, coverage, optional rank and competition average
function tile(val, lab, sub = '') { return `<div class="kpi"><div class="num">${val}</div><div class="l">${lab}${sub ? `<br><span class="muted">${sub}</span>` : ''}</div></div>`; }
function streakNow(gs) { const r = gs.filter(g => g.m.d <= today()); if (!r.length) return ''; const last = r[r.length - 1].res; let n = 0; for (let i = r.length - 1; i >= 0 && r[i].res === last; i--) n++; let unb = 0; for (let i = r.length - 1; i >= 0 && r[i].res !== 'L'; i--) unb++; return `${n} ${last === 'W' ? (n === 1 ? 'zege' : 'zeges') : last === 'D' ? 'gelijk' : (n === 1 ? 'nederlaag' : 'nederlagen')} op rij${unb > n ? ` · ${unb} ongeslagen` : ''}`; }
function dashOverview(name, allG, rows, me, min, st, ms) {
  const gs = st.last ? allG.filter(g => g.m.d <= today()).slice(-st.last) : allG, A = aggGames(gs);
  const now = allG.filter(g => g.m.d <= today());
  const lastM = now.length ? now[now.length - 1].m : allG[allG.length - 1].m;
  const rm = D.matches.filter(m => m.r === lastM.r), tab = lastM.fase === 'beker' ? [] : officialSort(teamTable(rm, false), rm), pos = tab.findIndex(t => t.name === name);
  const nextM = D.matches.filter(m => !m.pl && m.d >= today() && (teamName(m.h) === name || teamName(m.a) === name)).sort((a, b) => a.d - b.d)[0];
  const avg = compAvg(rows);
  const pr = t => { const r = rankOf(t, name, rows, min); return r ? `${r.rank}e van ${r.of}` : ''; };
  const form = (n) => now.slice(-n).map(g => resPill(g.res)).join(' ');
  const tiles = [
    tile(pos >= 0 ? `${pos + 1}<small>/${tab.length}</small>` : '–', `positie in ${esc(faseLabel(lastM) || 'het klassement')}`, pos >= 0 ? esc(serMap.get(lastM.t)?.norm || '') : ''),
    tile(`${A.w}-${A.d}-${A.l}`, `winst-gelijk-verlies in ${A.gp} matchen`),
    tile(`${A.pts}`, `punten · ${nl(ratio(A.pts, A.gp), 2)} per match`, A.gp ? `${nl(A.pts / (2 * A.gp) * 100, 0)}% van het maximum` : ''),
    tile(`${A.gf}-${A.ga}`, `goals (doelsaldo ${A.gf - A.ga > 0 ? '+' : ''}${A.gf - A.ga})`, `${nl(ratio(A.gf, A.sp), 2)} voor en ${nl(ratio(A.ga, A.sp), 2)} tegen per match${A.sp < A.gp ? ` · ${A.gp - A.sp} forfait(s) niet meegeteld` : ''}`),
    tile(form(5) || '–', 'vorm laatste 5', `laatste 10: ${now.slice(-10).reduce((a, g) => a + g.pts, 0)}/${Math.min(10, now.length) * 2} punten · ${streakNow(allG)}`),
    tile(A.sogFn ? `${nl(A.sogF / A.sogFn, 1)}<small> – ${A.sogAn ? nl(A.sogA / A.sogAn, 1) : '–'}</small>` : '–', 'schoten op doel voor – tegen per match', A.sogFn ? `voor ${A.sogF} in ${covTxt([A.sogFn, A.sp])} · tegen ${A.sogA} in ${covTxt([A.sogAn, A.sp])}` : 'pas vanaf 2020-21 geregistreerd'),
    tile(A.sogF ? nl(A.gfSog / A.sogF * 100, 1) + '%' : '–', 'afwerking: goals per schot op doel', A.sogF ? `${A.gfSog}/${A.sogF} schoten` : ''),
    tile(A.sv + A.gaK ? nl(A.sv / (A.sv + A.gaK) * 100, 1) + '%' : '–', 'reddingspercentage (alle keepers samen)', A.sv + A.gaK ? `${A.sv}/${A.sv + A.gaK} schoten${A.sv + A.gaK < min.s ? ' · klein' : ''}` : ''),
    tile(A.penN ? nl(A.pim / A.penN, 1) : '–', 'strafminuten per match', A.penN ? `${covTxt([A.penN, A.sp])} · PP-goals ${A.ppgL} · SHG ${A.shL}` : 'pas vanaf 2013-14'),
    tile(nextM ? `${dshort(nextM.d)}` : '–', 'volgende match', nextM ? `<a href="#ploegen" data-m="${nextM.id}" class="nextm">${esc(teamName(teamName(nextM.h) === name ? nextM.a : nextM.h))}</a> (${teamName(nextM.h) === name ? 'thuis' : 'uit'})` : 'geen geplande match'),
  ];
  // comparison with the competition, the previous season and the recent matches
  const seasonsSel = [...new Set(allG.map(g => g.m.s))].sort(bySeason), curS = seasonsSel[seasonsSel.length - 1];
  const prevS = D.meta.seasons.map(x => x.id).filter(s => bySeason(s, curS) < 0).sort(bySeason).pop();
  const prevG = prevS != null ? teamGames(name, D.matches.filter(m => m.s === prevS && seriesOk(m) && (!F.fases.size || F.fases.has(m.fase)))) : [];
  const prevA = prevG.length ? aggGames(prevG) : null, prevSer = [...new Set(prevG.map(g => serMap.get(g.m.t)?.norm))].join(', ');
  const sportNow = allG.filter(g => g.sport && g.m.d <= today()), l5 = aggGames(sportNow.slice(-5)), b5 = aggGames(sportNow.slice(0, -5));
  const splitD = st.split, sa = splitD ? aggGames(allG.filter(g => g.m.d < splitD)) : null, sb = splitD ? aggGames(allG.filter(g => g.m.d >= splitD)) : null;
  const delta = (t, a, b) => { const x = t.v(a), y = t.v(b); if (x == null || y == null) return '–'; const d = x - y, good = t.hi ? d > 0 : d < 0;
    if (Math.abs(d) < (t.pct ? 0.0005 : 0.005)) return '≈ 0'; const s = (d > 0 ? '+' : d < 0 ? '−' : '') + (t.pct ? nl(Math.abs(d) * 100, 1) + ' %-pt' : nl(Math.abs(d), 2)); return d === 0 ? '0' : `<span class="${good ? 'up' : 'down'}" title="${good ? 'beter' : 'minder goed'}">${good ? '▲' : '▼'} ${s}</span>`; };
  const val = (t, a) => { if (!a) return '–'; const v = t.v(a); return v == null ? '–' : t.f(v); };
  const trs = TM.map(t => { const r = rankOf(t, name, rows, min), v = t.v(A);
    return `<tr><td class="l" title="${esc(METHOD_TIP[t.k] || '')}">${esc(t.n)}</td><td class="b">${v == null ? '–' : t.f(v)}<br><small class="muted">${covTxt(t.cov(A))}${t.min === 's' && t.shots(A) < min.s && v != null ? ' · klein' : ''}</small></td><td>${r ? `${r.rank}/${r.of}` : '–'}</td><td>${val(t, avg)}</td><td>${delta(t, A, avg)}</td>
      <td>${val(t, prevA)}${prevA ? `<br><small class="muted">${delta(t, A, prevA)}</small>` : ''}</td><td>${val(t, l5)}<br><small class="muted">${delta(t, l5, b5)}</small></td>${splitD ? `<td>${val(t, sa)} → ${val(t, sb)}<br><small class="muted">${delta(t, sb, sa)}</small></td>` : ''}</tr>`; }).join('');
  const body = `<div class="tools"><label class="muted" for="dlast">Matchen</label><select id="dlast"><option value="0"${!st.last ? ' selected' : ''}>hele selectie</option><option value="10"${st.last === 10 ? ' selected' : ''}>laatste 10</option><option value="5"${st.last === 5 ? ' selected' : ''}>laatste 5</option></select><span class="muted">geldt voor de kerncijfers hieronder</span></div>
    <div class="kpis dash">${tiles.join('')}</div>
    <div class="card"><h3>Tegenover de competitie</h3>${cap(`Rang tussen de ${rows.length} ploegen van ${esc([...new Set(rows.flatMap(r => r.gs.map(g => serMap.get(g.m.t)?.norm)))].join(', '))} in dezelfde selectie, het competitiegemiddelde per match en de afwijking. ▲ = beter, ▼ = minder goed, rekening houdend met de richting (minder tegengoals is beter).`)}
      <div class="tools"><label class="muted" for="dminm">Minimum matchen met schotgegevens</label><select id="dminm">${[1, 3, 5, 10].map(v => `<option${v === min.m ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <label class="muted" for="dmins">Minimum schoten</label><select id="dmins">${[0, 25, 50, 100, 200].map(v => `<option${v === min.s ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <label class="muted" for="dsplit">Vergelijk vóór/na</label><input type="date" id="dsplit" value="${splitD ? String(splitD).replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3') : ''}">${allG.length && !isYouth(allG[0].m.t) ? `<button type="button" class="btn ghost" id="dround" title="Volwassenen en dames: ronde 1 vóór 31 december, ronde 2 na 1 januari (BFF-reglement 6.1.3); tussen de rondes zijn transfers mogelijk">ronde 1 → ronde 2</button>` : ''}</div>
      <div class="scroll" tabindex="0" role="region" aria-label="Vergelijking met de competitie"><table class="cmpt"><thead><tr><th class="l">Cijfer</th><th>Ploeg</th><th>Rang</th><th>Competitie</th><th>Verschil</th><th>${prevS != null ? esc(seasonName(prevS)) : 'Vorig seizoen'}</th><th>Laatste 5<br><small>t.o.v. ervoor</small></th>${splitD ? `<th>Vóór → na<br><small>${dstr(splitD)}</small></th>` : ''}</tr></thead><tbody>${trs}</tbody></table></div>
      <p class="note">Competitie = alle matchen van de reeks(en) van deze ploeg in de selectie; gemiddelde = alle goals, schoten of minuten gedeeld door alle matchen (geen gemiddelde van gemiddelden). Rang enkel voor ploegen met genoeg gegevens (minimum hierboven); "klein" = onder het minimum. ${prevA ? `Vorig seizoen speelde de ploeg in ${esc(prevSer)}${prevSer !== [...new Set(allG.map(g => serMap.get(g.m.t)?.norm))].join(', ') ? ': een ander niveau, dus niet rechtstreeks vergelijkbaar' : ''}. ` : 'Geen matchen van deze ploeg in het vorige seizoen. '}Forfaits tellen mee voor punten en winst, niet voor goals, schoten en straffen.</p></div>`;
  const bind = el => {
    $('#dlast', el).onchange = e => { st.last = +e.target.value; render(); };
    $('#dminm', el).onchange = e => { st.minM = +e.target.value; render(); };
    $('#dmins', el).onchange = e => { st.minS = +e.target.value; render(); };
    $('#dsplit', el).onchange = e => { st.split = +String(e.target.value).replace(/-/g, '') || 0; render(); };
    const rb = $('#dround', el); if (rb) rb.onclick = () => { st.split = (seasonYear(allG[0].m.s) + 1) * 10000 + 101; render(); };
    $$('.nextm', el).forEach(a => a.onclick = ev => { ev.preventDefault(); openMatch(+a.dataset.m); });
  };
  return { body, bind };
}
const METHOD_TIP = {
  sogf: 'Reddingen plus tegengoals van de keepers van de tegenstander; enkel matchen waar die tegengoals kloppen met de uitslag (vanaf 2020-21).',
  fin: 'Goals gedeeld door schoten op doel, enkel over matchen met schotgegevens.',
  svp: 'Alle reddingen van alle keepers samen gedeeld door alle schoten op doel tegen (geen gemiddelde van keeperpercentages).',
  ppL: 'Door de federatie als PP gemarkeerde goals per bankstraf (2, 2+2, 5 min, matchstraf) van de tegenstander. Geen powerplaypercentage.',
  pkL: 'Door de federatie als PP gemarkeerde tegengoals per eigen bankstraf (lager is beter).',
};
// attack: goals, timing, goal types and how much the scoring depends on a few players
function dashAttack(name, allG, rows, min, youth) {
  const A = aggGames(allG), avg = compAvg(rows), sp = allG.filter(g => g.sport);
  const scorers = new Map(), pointers = new Map();
  for (const m of played(allG.map(g => g.m))) for (const e of D.ev.get(m.id) || []) {
    const team = allG.find(g => g.m === m).team; if (e[1] !== 'G' || e[4] !== team) continue;
    if (e[5]) { scorers.set(e[5], (scorers.get(e[5]) || 0) + 1); pointers.set(e[5], (pointers.get(e[5]) || 0) + 1); }
    if (e[6]) pointers.set(e[6], (pointers.get(e[6]) || 0) + 1);
  }
  const gTot = [...scorers.values()].reduce((a, b) => a + b, 0), sorted = [...scorers.values()].sort((a, b) => b - a);
  const share = k => gTot ? sorted.slice(0, k).reduce((a, b) => a + b, 0) / gTot : null;
  const hhi = gTot ? sorted.reduce((a, x) => a + (x / gTot) ** 2, 0) : null;  // 1/hhi = "effective number of scorers"
  const roster = new Set(allG.flatMap(g => g.roster || [])), rosterN = allG.filter(g => g.roster).length;
  const scoredPl = [...roster].filter(p => scorers.has(p)).length, pointPl = [...roster].filter(p => pointers.has(p)).length;
  const perBars = ['1e periode', '2e periode', '3e periode', 'verlenging'].map((n, i) => ({ n, v: A.perN ? A.per[i] / A.perN : 0, v2: avg.perN ? avg.per[i] / avg.perN : 0 })).filter((x, i) => i < 3 || A.per[3]);
  const top = youth ? '' : `<div class="card"><h3>Topschutters van de ploeg</h3>${cap('Goals in de selectie; tussen haakjes het aandeel in alle goals met een gekende schutter.')}${bars([...scorers].sort((a, b) => b[1] - a[1]).map(([p, v]) => ({ n: playerName(p), v, sub: gTot ? nl(v / gTot * 100, 0) + '%' : '' })), { top: 8 })}</div>`;
  const body = `<div class="kpis dash">
    ${tile(nl(ratio(A.gf, A.sp), 2), 'goals per match', `competitie ${nl(ratio(avg.gf, avg.sp), 2)}`)}
    ${tile(A.gdGoals ? nl(A.ast / A.gdGoals * 100, 0) + '%' : '–', 'goals met een assist', A.gdGoals ? `${A.ast}/${A.gdGoals} goals · ${covTxt([A.gdN, A.sp])}` : 'goaldetails vanaf 2013-14')}
    ${tile(`${A.ppL} · ${A.shL} · ${A.psL}`, 'powerplay · ondertal · strafbal', 'zoals door de federatie gemarkeerd')}
    ${tile(A.gdN ? nl(A.scorersPer / A.gdN, 1) : '–', 'verschillende doelpuntenmakers per match', `${scorers.size} verschillende in de selectie`)}
    ${tile(sp.length ? pctOf(A.ge3, A.sp) : '–', 'matchen met minstens 3 goals', `≥5: ${pctOf(A.ge5, A.sp)} · ≥7: ${pctOf(A.ge7, A.sp)}`)}
    ${tile(sp.length ? pctOf(A.zero, A.sp) : '–', 'matchen zonder goal')}
  </div>
  <div class="grid2"><div class="card"><h3>Goals per periode <small>per match</small></h3>${cap('Donker: deze ploeg; licht: competitiegemiddelde per ploeg per match.')}${bars(perBars, { fmt: v => nl(v, 2), top: 4 })}<p class="note">${covTxt([A.perN, A.sp])} met een stand per periode.</p></div>
  <div class="card"><h3>Hoe verdeeld is het scoren?</h3>${cap('Hoe sterk de ploeg afhangt van een paar spelers. Hoe hoger het aandeel van de top, hoe meer de goals bij weinig spelers liggen.')}
    <table class="kv"><tbody>
      <tr><td>Aandeel beste doelpuntenmaker</td><td>${share(1) == null ? '–' : nl(share(1) * 100, 0) + '%'}</td></tr>
      <tr><td>Aandeel beste 3</td><td>${share(3) == null ? '–' : nl(share(3) * 100, 0) + '%'}</td></tr>
      <tr><td>Aandeel beste 5</td><td>${share(5) == null ? '–' : nl(share(5) * 100, 0) + '%'}</td></tr>
      <tr><td title="1 gedeeld door de Herfindahl-Hirschman-index van de goals per speler">"Effectief aantal schutters"</td><td>${hhi ? nl(1 / hhi, 1) : '–'}</td></tr>
      <tr><td>Ingezette spelers met minstens één goal</td><td>${roster.size ? pctOf(scoredPl, roster.size) : '–'}</td></tr>
      <tr><td>Ingezette spelers met minstens één punt</td><td>${roster.size ? pctOf(pointPl, roster.size) : '–'}</td></tr>
    </tbody></table>
    <p class="note">"Effectief aantal schutters": als alle goals gelijk verdeeld waren over zoveel spelers, zou de spreiding even groot zijn (gebaseerd op de Herfindahl-Hirschman-index). ${gTot} goals met een gekende schutter; spelers: ${rosterN} matchen met een volledige opstelling (vanaf 2013-14)${youth ? '. Jeugdploeg: enkel cijfers op ploegniveau, geen namen.' : '.'}</p></div></div>
  ${top}`;
  return { body, bind: () => {} };
}
// defence: goals and shots against, keeping, and the competition on one picture
function dashDefence(name, allG, rows, min, st) {
  const A = aggGames(allG), avg = compAvg(rows);
  const perBars = ['1e periode', '2e periode', '3e periode', 'verlenging'].map((n, i) => ({ n, v: A.perN ? A.pa[i] / A.perN : 0, v2: avg.perN ? avg.pa[i] / avg.perN : 0 })).filter((x, i) => i < 3 || A.pa[3]);
  const body = `<div class="kpis dash">
    ${tile(nl(ratio(A.ga, A.sp), 2), 'tegengoals per match', `competitie ${nl(ratio(avg.ga, avg.sp), 2)}`)}
    ${tile(A.sogAn ? nl(A.sogA / A.sogAn, 1) : '–', 'schoten op doel tegen per match', A.sogAn ? `${covTxt([A.sogAn, A.sp])} · competitie ${nl(ratio(avg.sogA, avg.sogAn), 1)}` : 'pas vanaf 2020-21')}
    ${tile(A.sv + A.gaK ? nl(A.sv / (A.sv + A.gaK) * 100, 1) + '%' : '–', 'reddingspercentage', A.sv + A.gaK ? `${A.sv}/${A.sv + A.gaK} · competitie ${nl(ratio(avg.sv, avg.sv + avg.gaK) * 100, 1)}%` : '')}
    ${tile(pctOf(A.cs, A.sp), 'matchen zonder tegengoal')}
    ${tile(pctOf(A.le2, A.sp), 'matchen met hoogstens 2 tegengoals', `≤1: ${pctOf(A.le1, A.sp)} · ≤3: ${pctOf(A.le3, A.sp)}`)}
    ${tile(pctOf(A.ge5a, A.sp), 'matchen met 5 of meer tegengoals')}
  </div>
  <div class="grid2"><div class="card"><h3>Tegengoals per periode <small>per match</small></h3>${cap('Donker: deze ploeg; licht: competitiegemiddelde per ploeg per match.')}${bars(perBars, { fmt: v => nl(v, 2), top: 4 })}</div>
  ${defScatter(rows, name, min)}</div>`;
  return { body, bind: () => {} };
}
// shots against per match (x) and save percentage (y): few shots against = good defence in front of the keeper,
// high save percentage = good keeping; together they explain the goals against
function defScatter(rows, mark, min) {
  const pts = rows.map(r => ({ n: r.name, x: ratio(r.A.sogA, r.A.sogAn), y: ratio(r.A.sv, r.A.sv + r.A.gaK), shots: r.A.sv + r.A.gaK, m: r.A.sogAn })).filter(p => p.x != null && p.y != null && p.m >= min.m);
  if (pts.length < 3) return `<div class="card"><h3>Schoten tegen en reddingspercentage</h3><p class="muted">Te weinig ploegen met schotgegevens in de selectie (vanaf 2020-21, minstens ${min.m} matchen).</p></div>`;
  const W = 560, H = 340, L = 50, R = 14, T = 14, B = 40;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x0 = Math.floor(Math.min(...xs) - 1), x1 = Math.ceil(Math.max(...xs) + 1), y0 = Math.max(0, Math.min(...ys) - 0.02), y1 = Math.min(1, Math.max(...ys) + 0.02);
  const X = v => L + (v - x0) / (x1 - x0) * (W - L - R), Y = v => T + (y1 - v) / (y1 - y0) * (H - T - B);
  const ax = pts.reduce((a, p) => a + p.x * p.m, 0) / pts.reduce((a, p) => a + p.m, 0), ay = pts.reduce((a, p) => a + p.y * p.shots, 0) / pts.reduce((a, p) => a + p.shots, 0);
  const grid = [x0, (x0 + x1) / 2, x1].map(v => `<text x="${X(v)}" y="${H - B + 14}" text-anchor="middle">${nl(v, 0)}</text>`).join('') + [y0, (y0 + y1) / 2, y1].map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${nl(v * 100, 0)}%</text>`).join('');
  // names: the marked team always; every team when there are at most 12, placed so labels overlap neither labels nor points
  const P2 = pts.map(p => [X(p.x), Y(p.y)]), boxes = [], cw = 5.6;
  const hit = b1 => boxes.some(b2 => b1.x1 < b2.x2 && b2.x1 < b1.x2 && b1.y1 < b2.y2 && b2.y1 < b1.y2) || P2.some(([px, py]) => px > b1.x1 - 4 && px < b1.x2 + 4 && py > b1.y1 - 4 && py < b1.y2 + 4);
  const place = (cx, cy, txt) => { const w = txt.length * cw; for (const dy of [0, 12, -12, 24, -24]) for (const side of [1, -1]) { const x1 = side > 0 ? cx + 9 : cx - 9 - w, b1 = { x1, x2: x1 + w, y1: cy + dy - 8, y2: cy + dy + 3 }; if (x1 < L || b1.x2 > W - R || b1.y1 < T || b1.y2 > H - B || hit(b1)) continue; boxes.push(b1); return { x: side > 0 ? cx + 9 : cx - 9, y: cy + dy + 1, a: side > 0 ? 'start' : 'end', dy }; } return null; };
  const dots = pts.sort((a, b) => (b.n === mark) - (a.n === mark) || b.y - a.y).map(p => { const small = p.shots < min.s, me = p.n === mark, t = `${p.n}: ${nl(p.x, 1)} schoten tegen per match, ${nl(p.y * 100, 1)}% gered (${p.shots} schoten, ${p.m} M)${small ? ' · klein' : ''}`;
    const cx = X(p.x), cy = Y(p.y), nm = p.n.length > 24 ? p.n.slice(0, 23) + '…' : p.n, at = me || pts.length <= 12 ? place(cx, cy, nm) : null;
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${me ? 7 : 5}" fill="${me ? 'var(--c2)' : 'var(--c1)'}" opacity="${small ? 0.35 : 1}" stroke="var(--panel)" stroke-width="2"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="12" fill="transparent" tabindex="0" data-t="${esc(t)}"><title>${esc(t)}</title></circle>${at && at.dy ? `<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(at.x + (at.a === 'start' ? -2 : 2)).toFixed(1)}" y2="${(at.y - 3).toFixed(1)}" stroke="var(--mute)"/>` : ''}${at ? `<text x="${at.x.toFixed(1)}" y="${at.y.toFixed(1)}" text-anchor="${at.a}" class="lbl"${me ? ' font-weight="600"' : ''}>${esc(nm)}</text>` : ''}`; }).join('');
  return `<div class="card"><h3>Schoten tegen en reddingspercentage</h3>${cap('Links = weinig schoten op doel toegestaan, hoger = hoog reddingspercentage. Linksboven combineert beide. De stippellijnen zijn de gemiddelden.')}
    <svg class="spark multi" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(pts.map(p => `${p.n}: ${nl(p.x, 1)} schoten tegen, ${nl(p.y * 100, 1)}%`).join('; '))}">${grid}
    <line x1="${X(ax)}" x2="${X(ax)}" y1="${T}" y2="${H - B}" stroke="var(--mute)" stroke-dasharray="4 4"/><line x1="${L}" x2="${W - R}" y1="${Y(ay)}" y2="${Y(ay)}" stroke="var(--mute)" stroke-dasharray="4 4"/>${dots}
    <text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle">schoten op doel tegen per match →</text></svg><p class="mtip" aria-live="polite"></p>
    <p class="note">${mark ? 'Oranje punt = deze ploeg. ' : ''}Vaag = minder dan ${min.s} schoten (kleine steekproef). Enkel ploegen met minstens ${min.m} matchen met schotgegevens.</p></div>`;
}
// evolution in the season: small multiples, one per chosen figure, with the competition average as reference
const EVO = [
  { k: 'gf', n: 'Goals voor', g: g => g.sport ? [g.gf, 1] : null, avg: A => ratio(A.gf, A.sp) },
  { k: 'ga', n: 'Goals tegen', g: g => g.sport ? [g.ga, 1] : null, avg: A => ratio(A.ga, A.sp) },
  { k: 'gd', n: 'Doelsaldo', g: g => g.sport ? [g.gf - g.ga, 1] : null, avg: () => 0 },
  { k: 'pts', n: 'Punten', g: g => [g.pts, 1], avg: A => ratio(A.pts, A.gp) },
  { k: 'sogf', n: 'Schoten op doel', g: g => g.sogF != null ? [g.sogF, 1] : null, avg: A => ratio(A.sogF, A.sogFn) },
  { k: 'soga', n: 'Schoten op doel tegen', g: g => g.sogA != null ? [g.sogA, 1] : null, avg: A => ratio(A.sogA, A.sogAn) },
  { k: 'fin', n: 'Afwerking %', g: g => g.sogF ? [g.gf * 100, g.sogF] : null, avg: A => A.sogF ? A.gfSog / A.sogF * 100 : null, r: 1 },
  { k: 'svp', n: 'Reddingspercentage', g: g => g.sogA ? [g.sv * 100, g.sv + g.gaK] : null, avg: A => A.sv + A.gaK ? A.sv / (A.sv + A.gaK) * 100 : null, r: 1 },
  { k: 'pim', n: 'Strafminuten', g: g => g.pim != null ? [g.pim, 1] : null, avg: A => ratio(A.pim, A.penN) },
  { k: 'pl', n: 'Spelers in de opstelling', g: g => g.players ? [g.players, 1] : null, avg: A => ratio(A.players, A.rosterN) },
  { k: 'ppp', n: 'Powerplay %', g: g => g.ppOpp ? [g.ppG * 100, g.ppOpp] : null, avg: A => A.ppOpp ? A.ppG / A.ppOpp * 100 : null, r: 1 },
  { k: 'pkp', n: 'Boxplay %', g: g => g.pkOpp ? [(g.pkOpp - g.pkGA) * 100, g.pkOpp] : null, avg: A => A.pkOpp ? (1 - A.pkGA / A.pkOpp) * 100 : null, r: 1 },
];
function evoSeries(gs, ind, mode) {
  // ratios (r) on totals: sum of numerators / sum of denominators, never the mean of match percentages
  const pts = gs.map(g => ({ g, x: ind.g(g) })).filter(p => p.x);
  const val = arr => { const a = arr.reduce((s, p) => s + p.x[0], 0), b = arr.reduce((s, p) => s + p.x[1], 0); return b ? a / b : null; };
  if (mode === 'maand') { const by = new Map(); for (const p of pts) { const k = String(p.g.m.d).slice(0, 6); if (!by.has(k)) by.set(k, []); by.get(k).push(p); } return [...by].map(([k, arr]) => ({ x: `${k.slice(4)}/${k.slice(2, 4)}`, v: val(arr), n: arr.length })); }
  if (mode === 'cum') { const out = []; for (let i = 0; i < pts.length; i++) out.push({ x: dshort(pts[i].g.m.d), v: ind.r ? val(pts.slice(0, i + 1)) : pts.slice(0, i + 1).reduce((s, p) => s + p.x[0], 0), n: i + 1 }); return out; }
  const w = mode === 'r3' ? 3 : mode === 'r5' ? 5 : mode === 'r10' ? 10 : 1;
  const from = pts.length >= w + 1 ? w - 1 : 0;  // a rolling value only over a full window, when there are enough matches
  return pts.map((p, i) => ({ x: dshort(p.g.m.d), v: val(pts.slice(Math.max(0, i - w + 1), i + 1)), n: Math.min(w, i + 1), m: p.g.m })).slice(from);
}
function dashEvolution(name, allG, rows, st) {
  const avg = compAvg(rows), modes = [['match', 'per match'], ['r3', 'voortschrijdend 3'], ['r5', 'voortschrijdend 5'], ['r10', 'voortschrijdend 10'], ['maand', 'per maand'], ['cum', 'cumulatief']];
  const charts = EVO.filter(x => st.ind.includes(x.k)).map(ind => {
    const s = evoSeries(allG, ind, st.mode); if (s.length < 2) return `<div class="card"><h3>${esc(ind.n)}</h3><p class="muted">Te weinig matchen met dit gegeven${ind.k === 'sogf' || ind.k === 'soga' || ind.k === 'fin' || ind.k === 'svp' ? ' (schoten pas vanaf 2020-21)' : ''}.</p></div>`;
    const ref = st.mode === 'cum' && !ind.r ? null : ind.avg(avg);
    const lines = [{ name, short: ' ', color: 'var(--c1)', pts: s.map(p => p.v) }];
    if (ref != null) lines.push({ name: 'Competitiegemiddelde', short: ' ', color: 'var(--mute)', dash: true, flat: true, pts: s.map(() => ref) });
    return `<div class="card"><h3>${esc(ind.n)} <small>${esc(modes.find(m => m[0] === st.mode)[1])}</small></h3>${multiLine(s.map(p => p.x), lines, { fmt: v => nl(v, ind.r ? 1 : st.mode === 'match' && ind.k !== 'pl' ? 0 : 1) })}</div>`;
  }).join('');
  const body = `<div class="card"><h3>Evolutie in de selectie</h3>${cap('Kies de cijfers (één grafiek per cijfer, elk met een eigen schaal) en de weergave. Percentages worden berekend op de totalen van de matchen in het venster, niet als gemiddelde van matchpercentages.')}
    <div class="tools"><label class="muted" for="emode">Weergave</label><select id="emode">${modes.map(([k, t]) => `<option value="${k}"${st.mode === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
    <div class="chk" role="group" aria-label="Cijfers">${EVO.map(x => `<label class="chkl"><input type="checkbox" value="${x.k}"${st.ind.includes(x.k) ? ' checked' : ''}> ${esc(x.n)}</label>`).join('')}</div></div>
    <div class="grid2">${charts || '<p class="muted">Kies minstens één cijfer.</p>'}</div>
    <div class="grid2"><div class="card"><h3>Positie na elke speeldag <small>reguliere competitie</small></h3>${posChart(posTrack(name, allG.filter(g => g.m.s === [...new Set(allG.map(x => x.m.s))].sort(bySeason).pop())))}</div>${prevSeasonChart(name, allG)}</div>`;
  return { body, bind: el => { $('#emode', el).onchange = e => { st.mode = e.target.value; render(); }; $$('.chk input', el).forEach(c => c.onchange = () => { st.ind = $$('.chk input', el).filter(x => x.checked).map(x => x.value); render(); }); } };
}
function dashCalendar(name, ms) {
  const mine = ms.filter(m => teamName(m.h) === name || teamName(m.a) === name).sort((a, b) => a.d - b.d || a.id - b.id);
  const done = mine.filter(m => m.pl && m.hs != null), todo = mine.filter(m => !(m.pl && m.hs != null));
  const row = m => { const side = teamName(m.h) === name ? 0 : 1; return matchRow(m, m.pl && m.hs != null ? resPill(resFor(m, side)) : ''); };
  const body = `<div class="grid2"><div class="card"><h3>Resultaten <small>${done.length}</small></h3>${done.length ? [...done].reverse().map(row).join('') : '<p class="muted">Nog geen gespeelde matchen.</p>'}</div>
    <div class="card"><h3>Nog te spelen <small>${todo.length}</small></h3>${todo.length ? todo.map(row).join('') : '<p class="muted">Geen geplande matchen in de selectie.</p>'}<p class="note">Klik op een match voor het verslag of, bij een nog te spelen match, de vooruitblik.</p></div></div>`;
  return { body, bind: el => bindMatchRows(el) };
}

// =====================================================================================================
// ---------- 2.1 team comparison (Ploegen without a single team): two to four teams next to each other
function cmpState() { return sortState.cmp || (sortState.cmp = { teams: [], ref: ['avg'] }); }
const CMP_REF = [['avg', 'Gemiddelde'], ['lead', 'Leider (punten per match)'], ['att', 'Beste aanval'], ['def', 'Beste verdediging']];
function compareCard(ms) {
  const st = cmpState(), rows = compTeams(filtered({ team: false })).filter(r => r.A.gp >= 1);
  const names = rows.map(r => r.name).sort((a, b) => a.localeCompare(b, 'nl'));
  st.teams = st.teams.filter(n => names.includes(n)).slice(0, 4);
  const min = DASH_MIN, pool = rows.filter(r => r.A.gp >= 3);
  const pick = (k) => { if (k === 'avg') return { name: 'Gemiddelde', A: compAvg(rows) }; const p = pool.length ? pool : rows; const by = k === 'lead' ? (a, b) => ratio(b.A.pts, b.A.gp) - ratio(a.A.pts, a.A.gp) : k === 'att' ? (a, b) => ratio(b.A.gf, b.A.sp) - ratio(a.A.gf, a.A.sp) : (a, b) => ratio(a.A.ga, a.A.sp) - ratio(b.A.ga, b.A.sp); const r = [...p].sort(by)[0]; return r ? { name: `${CMP_REF.find(x => x[0] === k)[1]}: ${r.name}`, A: r.A, ref: r.name } : null; };
  const cols = st.teams.map(n => rows.find(r => r.name === n)).filter(Boolean).concat(st.ref.map(pick).filter(Boolean));
  const sel = i => `<select data-ci="${i}" aria-label="Ploeg ${i + 1}"><option value="">${i < 2 ? 'Kies een ploeg' : '(geen)'}</option>${names.map(n => `<option${st.teams[i] === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  const series = new Set(st.teams.flatMap(n => (rows.find(r => r.name === n)?.gs || []).map(g => serMap.get(g.m.t)?.norm)));
  const table = cols.length >= 2 ? `<div class="scroll" tabindex="0" role="region" aria-label="Vergelijking"><table class="cmpt"><thead><tr><th class="l">Cijfer</th>${cols.map(c => `<th>${esc(c.name)}</th>`).join('')}</tr></thead><tbody>${TM.map(t => `<tr><td class="l" title="${esc(METHOD_TIP[t.k] || '')}">${esc(t.n)}</td>${cols.map(c => { const v = t.v(c.A), r = c.ref || st.teams.includes(c.name) ? rankOf(t, c.ref || c.name, pool, min) : null;
    const best = cols.filter(x => t.v(x.A) != null).sort((a, b) => t.hi ? t.v(b.A) - t.v(a.A) : t.v(a.A) - t.v(b.A))[0] === c && v != null;
    return `<td>${v == null ? '–' : `<span class="${best ? 'b' : ''}">${t.f(v)}</span>`}${r && r.pct != null ? `<div class="pbar" title="Beter dan ${nl(r.pct * 100, 0)}% van de ploegen in de selectie (${r.of} ploegen met genoeg gegevens)"><i style="width:${Math.round(r.pct * 100)}%"></i></div><small class="muted">p${Math.round(r.pct * 100)}</small>` : ''}<br><small class="muted">${covTxt(t.cov(c.A))}</small></td>`; }).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="muted">Kies minstens twee ploegen, of één ploeg en een referentie.</p>';
  const html = `<div class="card" id="cmpcard"><h3>Ploegen vergelijken</h3>${cap('Twee tot vier ploegen uit de huidige selectie naast elkaar, eventueel met een referentie. De balk is het percentiel: beter dan zoveel procent van de ploegen in de selectie, rekening houdend met de richting (minder tegengoals is beter). Vet = beste waarde in de vergelijking.')}
    <div class="tools">${[0, 1, 2, 3].map(sel).join('')}</div>
    <div class="chk" role="group" aria-label="Referenties">${CMP_REF.map(([k, t]) => `<label class="chkl"><input type="checkbox" value="${k}"${st.ref.includes(k) ? ' checked' : ''}> ${esc(t)}</label>`).join('')}</div>
    ${series.size > 1 ? '<p class="note"><b>De gekozen ploegen spelen in verschillende reeksen:</b> cijfers van verschillende niveaus zijn niet rechtstreeks vergelijkbaar.</p>' : ''}${table}
    <p class="note">Percentiel en referenties over de ploegen met minstens 3 matchen in de selectie; schotcijfers enkel bij minstens ${min.m} matchen met schotgegevens, reddings- en afwerkingspercentage bij minstens ${min.s} schoten. Een vergelijking met een vorig seizoen of vóór/na een datum staat in het profiel van één ploeg (Overzicht).</p></div>`;
  const bind = el => {
    $$('#cmpcard [data-ci]', el).forEach(s => s.onchange = () => { const v = $$('#cmpcard [data-ci]', el).map(x => x.value).filter(Boolean); st.teams = [...new Set(v)].slice(0, 4); render(); });
    $$('#cmpcard .chk input', el).forEach(c => c.onchange = () => { st.ref = $$('#cmpcard .chk input', el).filter(x => x.checked).map(x => x.value); render(); });
  };
  return { html, bind };
}

// =====================================================================================================
// ---------- 2.2 special teams, score states and comebacks; 2.3 time analysis, scouting and favourites

// powerplay and box play percentages are shown from 2021-22: from then the rebuilt strength matches the federation's
// PP labels in 95-97% of the goals (2013-14 to 2020-21: lower, so only the labelled PP and SH goals are shown there)
const ST_FROM_YEAR = 2021;
const stValid = m => seasonYear(m.s) >= ST_FROM_YEAR && fieldRule(m.t).gk;  // no powerplay percentages without goalkeepers (U8, U10)
const fmtMin = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const st3 = d => d > 0 ? 0 : d < 0 ? 2 : 1;  // score state: 0 leading, 1 level, 2 trailing

// time blocks within a period: 0-5', 5-10', 10-15', up to the last two minutes, last two minutes
function blocksOf(L) { const e = [0, 300, 600, 900].filter(x => x < L - 120); e.push(L - 120, L); const out = []; for (let i = 0; i + 1 < e.length; i++) out.push([e[i], e[i + 1]]); return out; }
const blockLab = (b, L) => b[1] === L ? "laatste 2′" : `${b[0] / 60}-${b[1] / 60}′`;

// ---------- special teams tab
function dashSpecial(name, allG, rows, min) {
  const val = allG.filter(g => g.ppOpp != null), A = aggGames(allG), avg = compAvg(rows);
  const old = allG.filter(g => g.sport && g.stOld).length;
  if (!val.length) return { body: `<div class="empty">Powerplay- en boxplaypercentages worden getoond vanaf 2021-22 (zie methodologie).${old ? ` Voor deze selectie zijn er alleen de door de federatie gemarkeerde PP-goals (${A.ppL}) en SH-goals (${A.shL}).` : ''}</div>`, bind: () => {} };
  const pp = ratio(A.ppG, A.ppOpp), pk = A.pkOpp ? 1 - A.pkGA / A.pkOpp : null, net = A.ppG + A.shG - A.pkGA - A.shGA;
  const avgPP = ratio(avg.ppG, avg.ppOpp), avgPK = avg.pkOpp ? 1 - avg.pkGA / avg.pkOpp : null;
  const pc = v => v == null ? '–' : nl(v * 100, 1) + '%';
  // per period and per opponent from the per-goal strengths
  const per = [0, 1, 2, 3].map(() => ({ ppG: 0, pkGA: 0, shG: 0, shGA: 0 }));
  const byOpp = new Map();
  for (const g of val) {
    for (const x of g.stG || []) { const p = per[Math.min(3, x.per - 1)]; if (x.st === 'PP') { if (x.mine) p.ppG++; else p.pkGA++; } else if (x.st === 'SH') { if (x.mine) p.shG++; else p.shGA++; } }
    const o = byOpp.get(teamName(g.opp)) || (byOpp.set(teamName(g.opp), { gp: 0, ppOpp: 0, ppG: 0, pkOpp: 0, pkGA: 0 }), byOpp.get(teamName(g.opp)));
    o.gp++; o.ppOpp += g.ppOpp; o.ppG += g.ppG; o.pkOpp += g.pkOpp; o.pkGA += g.pkGA;
  }
  const gd = A.gf - A.ga;
  const body = `<div class="kpis dash">
    ${tile(pc(pp), 'powerplaypercentage', `${A.ppG} goals in ${A.ppOpp} powerplays${A.ppOpp < min.pp ? ' · klein' : ''} · competitie ${pc(avgPP)}`)}
    ${tile(pc(pk), 'boxplaypercentage (PK %)', `${A.pkOpp - A.pkGA}/${A.pkOpp} boxplays zonder tegengoal · competitie ${pc(avgPK)}`)}
    ${tile(A.stN ? fmtMin(A.ppT / A.stN) : '–', 'powerplaytijd per match', `boxplay ${A.stN ? fmtMin(A.pkT / A.stN) : '–'} per match`)}
    ${tile(A.ppT ? nl(A.ppG / (A.ppT / 120), 2) : '–', 'PP-goals per 2 minuten powerplay', `tegengoals per 2 min boxplay: ${A.pkT ? nl(A.pkGA / (A.pkT / 120), 2) : '–'}`)}
    ${tile(`${A.shG} – ${A.shGA}`, 'goals in ondertal voor – tegen', `tegengoals tijdens eigen powerplay: ${A.shGA}`)}
    ${tile((net > 0 ? '+' : '') + net, 'netto special teams', `(PP-goals + SH-goals) − (PP-tegengoals + SH-tegengoals)${gd ? ` · ${nl(net / Math.abs(gd) * 100, 0)}% van het doelsaldo (${gd > 0 ? '+' : ''}${gd})` : ''}`)}
    ${tile(A.drawn ? nl(A.taken / A.drawn, 2) : '–', 'eigen bankstraffen per straf van de tegenstander', `${A.taken} eigen tegenover ${A.drawn} van de tegenstander`)}
    ${tile(`${A.stN}/${A.sp}`, 'matchen met gereconstrueerde sterkte', 'vanaf 2021-22; matchen met straffen en getimede goals')}
  </div>
  <div class="grid2"><div class="card"><h3>Per periode</h3><div class="scroll"><table class="cmpt"><thead><tr><th class="l">Periode</th><th>PP-goals</th><th>PP-tegengoals</th><th>SH-goals</th><th>SH-tegengoals</th></tr></thead><tbody>
    ${per.map((p, i) => i < 3 || p.ppG + p.pkGA + p.shG + p.shGA ? `<tr><td class="l">${i < 3 ? i + 1 + 'e periode' : 'verlenging'}</td><td>${p.ppG}</td><td>${p.pkGA}</td><td>${p.shG}</td><td>${p.shGA}</td></tr>` : '').join('')}</tbody></table></div></div>
  <div class="card"><h3>Per tegenstander</h3><div class="scroll" tabindex="0" role="region" aria-label="Special teams per tegenstander"><table class="cmpt"><thead><tr><th class="l">Tegenstander</th><th>M</th><th>PP</th><th>PP %</th><th>PK</th><th>PK %</th></tr></thead><tbody>
    ${[...byOpp].sort((a, b) => b[1].gp - a[1].gp).map(([n, o]) => `<tr><td class="l">${esc(n)}</td><td>${o.gp}</td><td>${o.ppG}/${o.ppOpp}</td><td>${o.ppOpp ? nl(o.ppG / o.ppOpp * 100, 0) + '%' : '–'}</td><td>${o.pkOpp - o.pkGA}/${o.pkOpp}</td><td>${o.pkOpp ? nl((1 - o.pkGA / o.pkOpp) * 100, 0) + '%' : '–'}</td></tr>`).join('')}</tbody></table></div><p class="note">Kleine aantallen per tegenstander: lees ze als beschrijving, niet als patroon.</p></div></div>
  <p class="note">Powerplay = periode waarin deze ploeg meer veldspelers heeft, opgebouwd uit de straftijden (methodologie: numerieke sterkte). Een overgang van 5 tegen 4 naar 5 tegen 3 blijft één powerplay. PK % = boxplays zonder tegengoal / alle boxplays. Niet in de bron: een keeper die vervangen wordt door een veldspeler en uitgestelde straffen. ${old ? `${old} oudere matchen (2013-14 tot 2020-21) tellen hier niet mee.` : ''} "PP-goals per bankstraf" (ploegentabel) blijft een apart cijfer.</p>`;
  return { body, bind: () => {} };
}

// ---------- match flow tab: score states, results after every intermediate score, comebacks, close games, margins
function flowAgg(gs) {
  const sp = gs.filter(g => g.sport), T = sp.filter(g => g.secs);
  const res = arr => { const w = arr.filter(g => g.res === 'W').length, d = arr.filter(g => g.res === 'D').length; return { n: arr.length, w, d, l: arr.length - w - d, pts: arr.reduce((a, g) => a + g.pts, 0) }; };
  const P = sp.filter(g => g.hasPer);
  const at1 = g => g.per[0] - g.pa[0], at2 = g => g.per[0] + g.per[1] - g.pa[0] - g.pa[1];
  return {
    sp, T, P,
    rows: [
      ['Eerst gescoord', res(T.filter(g => g.first === true))], ['Eerst een tegengoal', res(T.filter(g => g.first === false))],
      ['Voor na 1 periode', res(P.filter(g => at1(g) > 0))], ['Gelijk na 1 periode', res(P.filter(g => at1(g) === 0))], ['Achter na 1 periode', res(P.filter(g => at1(g) < 0))],
      ['Voor na 2 periodes', res(P.filter(g => at2(g) > 0))], ['Gelijk na 2 periodes', res(P.filter(g => at2(g) === 0))], ['Achter na 2 periodes', res(P.filter(g => at2(g) < 0))],
      ['Gelijk 5 minuten voor tijd', res(T.filter(g => g.at5 === 0))],
      ['Ooit 1 goal achter', res(T.filter(g => g.maxDef >= 1))], ['Ooit 2 goals achter', res(T.filter(g => g.maxDef >= 2))], ['Ooit 3 of meer goals achter', res(T.filter(g => g.maxDef >= 3))],
      ['Ooit 1 goal voor', res(T.filter(g => g.maxLead >= 1))], ['Ooit 2 goals voor', res(T.filter(g => g.maxLead >= 2))], ['Ooit 3 of meer goals voor', res(T.filter(g => g.maxLead >= 3))],
    ],
  };
}
function dashFlow2(name, allG, rows, ms) {
  const A = aggGames(allG), F2 = flowAgg(allG), T = F2.T, tot = A.secs[0] + A.secs[1] + A.secs[2];
  const pc = i => tot ? nl(A.secs[i] / tot * 100, 0) + '%' : '–';
  const gIn = [0, 1, 2].map(i => T.reduce((a, g) => a + g.gIn[i], 0)), aIn = [0, 1, 2].map(i => T.reduce((a, g) => a + g.aIn[i], 0));
  const per10 = (n, s) => s ? nl(n / (s / 600), 2) : '–';
  const trailed = T.filter(g => g.maxDef > 0), led = T.filter(g => g.maxLead > 0);
  const cbEq = trailed.filter(g => g.eqAfterDef).length, cbW = trailed.filter(g => g.res === 'W'), cbD = trailed.filter(g => g.res === 'D');
  const lostLead = led.filter(g => g.res === 'L'), drawLead = led.filter(g => g.res === 'D');
  const bigCb = trailed.filter(g => g.res !== 'L').sort((a, b) => b.maxDef - a.maxDef || b.m.d - a.m.d)[0], bigBl = led.filter(g => g.res !== 'W').sort((a, b) => b.maxLead - a.maxLead || b.m.d - a.m.d)[0];
  const lnk = g => g ? `<a href="#ploegen" class="mlink" data-m="${g.m.id}">${dshortY(g.m.d, today())} tegen ${esc(teamName(g.opp))} (${g.gf}-${g.ga})</a>` : '';
  const margins = new Map(); for (const g of F2.sp) { const k = Math.max(-6, Math.min(6, g.gf - g.ga)); margins.set(k, (margins.get(k) || 0) + 1); }
  const mx = Math.max(1, ...margins.values()), mk = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];
  const vals = F2.sp.map(g => g.gf - g.ga).sort((a, b) => a - b), med = vals.length ? vals[Math.floor((vals.length - 1) / 2)] / 2 + vals[Math.ceil((vals.length - 1) / 2)] / 2 : null;
  const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0, sd = vals.length > 1 ? Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / (vals.length - 1)) : null;
  const hist = `<div class="hist" role="img" aria-label="Verdeling van het doelsaldo per match: ${mk.map(k => `${k > 0 ? '+' : ''}${k}: ${margins.get(k) || 0}`).join(', ')}">${mk.map(k => `<div title="${k <= -6 ? '−6 of minder' : k >= 6 ? '+6 of meer' : (k > 0 ? '+' : '') + k}: ${margins.get(k) || 0} matchen"><i style="height:${Math.round((margins.get(k) || 0) / mx * 100)}%;background:${k > 0 ? 'var(--win)' : k < 0 ? 'var(--loss)' : 'var(--mute)'}"></i><span>${k <= -6 ? '≤−6' : k >= 6 ? '≥6' : (k > 0 ? '+' : '') + k}</span></div>`).join('')}</div>`;
  const rt = F2.rows.map(([lab, r]) => `<tr><td class="l">${lab}</td><td>${r.n}</td><td>${r.n ? `${r.w}-${r.d}-${r.l}` : '–'}</td><td>${r.n ? nl(r.pts / r.n, 2) : '–'}</td><td>${r.n ? pctOf(r.w, r.n) : '–'}</td></tr>`).join('');
  const body = `<div class="kpis dash">
    ${tile(pc(0), 'van de speeltijd op voorsprong', T.length ? `${covTxt([T.length, A.sp])} met goaltijden` : 'goaltijden vanaf 2013-14')}
    ${tile(pc(1), 'van de speeltijd bij gelijke stand')}
    ${tile(pc(2), 'van de speeltijd op achterstand')}
    ${tile(T.length ? nl(T.reduce((a, g) => a + g.leadCh, 0) / T.length, 2) : '–', 'wissels van leider per match', `${T.reduce((a, g) => a + g.eq, 0)} gelijkmakers · ${T.reduce((a, g) => a + g.ahead, 0)} goals naar voorsprong`)}
    ${tile(A.close ? `${A.wins1}/${A.close}` : '–', 'zeges in matchen met hoogstens één goal verschil')}
    ${tile(T.length ? `${T.reduce((a, g) => a + g.late[0], 0)} – ${T.reduce((a, g) => a + g.late[1], 0)}` : '–', 'goals – tegengoals in de laatste 5 minuten bij gelijke stand')}
  </div>
  <div class="grid2"><div class="card"><h3>Resultaat na een tussenstand</h3>${cap('Wat de ploeg haalde in matchen met deze situatie. "Ooit achter" = op een moment in de match minstens zoveel goals achter.')}
    <div class="scroll" tabindex="0" role="region" aria-label="Resultaat na tussenstand"><table class="cmpt"><thead><tr><th class="l">Situatie</th><th>M</th><th>W-G-V</th><th>Pnt/M</th><th>Gewonnen</th></tr></thead><tbody>${rt}</tbody></table></div>
    <p class="note">Periodestanden uit het verslag (${F2.P.length} M); de andere rijen uit de goaltijden (${T.length} M, vanaf 2013-14).</p></div>
  <div class="card"><h3>Comebacks en verloren voorsprongen</h3>${cap('Comeback = na een achterstand toch gelijkgemaakt; daarnaast apart hoeveel matchen na een achterstand nog gewonnen of gelijkgespeeld werden.')}
    <table class="kv"><tbody>
      <tr><td>Matchen met een achterstand</td><td>${trailed.length}</td></tr>
      <tr><td>… waarvan de achterstand weggewerkt</td><td>${cbEq}</td></tr>
      <tr><td>… gewonnen na achterstand</td><td>${cbW.length}</td></tr>
      <tr><td>… gelijk na achterstand</td><td>${cbD.length}</td></tr>
      <tr><td>Punten gehaald na een achterstand</td><td>${cbW.length * 2 + cbD.length} van ${trailed.length * 2}</td></tr>
      <tr><td>Matchen met een voorsprong</td><td>${led.length}</td></tr>
      <tr><td>… verloren na een voorsprong</td><td>${lostLead.length}</td></tr>
      <tr><td>… gelijk na een voorsprong</td><td>${drawLead.length}</td></tr>
      <tr><td>Punten laten liggen na een voorsprong</td><td>${lostLead.length * 2 + drawLead.length} van ${led.length * 2}</td></tr>
      <tr><td>Grootste comeback (achterstand, geen verlies)</td><td>${bigCb ? `${bigCb.maxDef} goals · ${lnk(bigCb)}` : '–'}</td></tr>
      <tr><td>Grootste weggegeven voorsprong (geen zege)</td><td>${bigBl ? `${bigBl.maxLead} goals · ${lnk(bigBl)}` : '–'}</td></tr>
    </tbody></table></div></div>
  <div class="grid2"><div class="card"><h3>Per scoretoestand</h3>${cap('Goals en tegengoals per 10 minuten speeltijd in elke toestand (reguliere speeltijd).')}
    <div class="scroll"><table class="cmpt"><thead><tr><th class="l">Toestand</th><th>Tijd</th><th>Goals/10 min</th><th>Tegengoals/10 min</th></tr></thead><tbody>
    ${['Voorsprong', 'Gelijk', 'Achterstand'].map((n, i) => `<tr><td class="l">${n}</td><td>${pc(i)}</td><td>${per10(gIn[i], A.secs[i])}</td><td>${per10(aIn[i], A.secs[i])}</td></tr>`).join('')}</tbody></table></div></div>
  <div class="card"><h3>Verdeling van de uitslagen</h3>${cap('Doelsaldo per match. Een ploeg die regelmatig met 4 of 5 verschil wint, ziet er anders uit dan een die afwisselend ruim wint en verliest.')}${hist}
    <p class="note">${F2.sp.length} matchen · mediaan doelsaldo ${med == null ? '–' : (med > 0 ? '+' : '') + nl(med, 1)} · standaardafwijking ${sd == null ? '–' : nl(sd, 1)} · goals voor per match: mediaan ${nl(medianOf(F2.sp.map(g => g.gf)), 1)}, tegen ${nl(medianOf(F2.sp.map(g => g.ga)), 1)}.</p></div></div>`;
  return { body, bind: el => $$('.mlink', el).forEach(a => a.onclick = e => { e.preventDefault(); openMatch(+a.dataset.m); }) };
}
function medianOf(a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), i = (s.length - 1) / 2; return (s[Math.floor(i)] + s[Math.ceil(i)]) / 2; }

// ---------- time analysis tab: when goals and penalties happen, and what follows a goal
function dashTime(name, allG) {
  const T = allG.filter(g => g.sport && g.goalsT);
  if (!T.length) return { body: '<div class="empty">Geen matchen met goaltijden in de selectie (vanaf 2013-14).</div>', bind: () => {} };
  const Ls = new Map(); for (const g of T) Ls.set(g.L, (Ls.get(g.L) || 0) + 1);
  const L = [...Ls].sort((a, b) => b[1] - a[1])[0][0], G = T.filter(g => g.L === L), bl = blocksOf(L);
  const cols = []; for (let p = 1; p <= 3; p++) for (const b of bl) cols.push({ p, b });
  const rowsDef = [['Goals', (g, x) => x.mine && x.k === 'G'], ['Tegengoals', (g, x) => !x.mine && x.k === 'G'], ['Strafminuten (eigen)', (g, x) => x.k === 'P' && x.mine, x => x.min], ['PP-goals', (g, x) => x.k === 'G' && x.mine && x.st === 'PP'], ['PP-tegengoals', (g, x) => x.k === 'G' && !x.mine && x.st === 'PP']];
  const cell = (pred, w) => cols.map(c => G.reduce((a, g) => a + (g.evT || []).filter(x => x.per === c.p && x.s >= c.b[0] && (x.s < c.b[1] || (c.b[1] === L && x.s <= L)) && pred(g, x)).reduce((s, x) => s + (w ? w(x) : 1), 0), 0) / G.length);
  const data = rowsDef.map(([n, pred, w]) => ({ n, v: cell(pred, w) }));
  data.splice(2, 0, { n: 'Doelsaldo', v: data[0].v.map((x, i) => x - data[1].v[i]), diverging: true });
  const ppRows = G.filter(g => g.stG).length;
  const body0 = data.map(r => { const mx = Math.max(...r.v.map(Math.abs)) || 1;
    return `<tr><th class="l" scope="row">${r.n}</th>${r.v.map((v, i) => { const a = Math.round(Math.abs(v) / mx * 70), col = r.diverging ? (v >= 0 ? 'var(--win)' : 'var(--loss)') : 'var(--c1)';
      return `<td class="${i % bl.length === 0 ? 'edb' : ''}${a > 40 ? ' hi' : ''}" style="background:color-mix(in oklab, ${col} ${a}%, transparent)" title="${r.n} · ${cols[i].p}e periode ${blockLab(cols[i].b, L)}: ${nl(v, 2)} per match">${r.diverging && v > 0 ? '+' : ''}${nl(v, 2)}</td>`; }).join('')}</tr>`; }).join('');
  // reaction to goals
  let afterConc = [], ownW = { 30: 0, 60: 0, 120: 0 }, oppW = { 30: 0, 60: 0, 120: 0 }, own = 0, runs = [], oppRuns = [], first2 = [0, 0], last2 = [0, 0];
  for (const g of T) {
    const gl = g.goalsT; let run = 0, orun = 0, mr = 0, mo = 0;
    gl.forEach((x, i) => {
      if (x.mine) { own++; run++; orun = 0; for (const w of [30, 60, 120]) { if (gl.slice(i + 1).some(y => y.mine && y.t - x.t <= w)) ownW[w]++; if (gl.slice(i + 1).some(y => !y.mine && y.t - x.t <= w)) oppW[w]++; } }
      else { orun++; run = 0; const nx = gl.slice(i + 1).find(y => y.mine); if (nx) afterConc.push(nx.t - x.t); }
      mr = Math.max(mr, run); mo = Math.max(mo, orun);
      const inP = x.per <= 3 ? x.t - (x.per - 1) * g.L : null;
      if (inP != null && inP <= 120) first2[x.mine ? 0 : 1]++;
      if (inP != null && inP >= g.L - 120) last2[x.mine ? 0 : 1]++;
    });
    runs.push(mr); oppRuns.push(mo);
  }
  const pw = w => own ? `${nl(ownW[w] / own * 100, 0)}% · ${nl(oppW[w] / own * 100, 0)}%` : '–';
  const body = `<div class="card"><h3>Wanneer vallen goals en straffen?</h3>${cap(`Gemiddeld per match, per periode en tijdsblok. Kleur per rij: donkerder = meer (doelsaldo: groen positief, rood negatief). ${G.length} matchen met periodes van ${L / 60} minuten.`)}
    <div class="scroll" tabindex="0" role="region" aria-label="Goals en straffen per tijdsblok"><table class="hm"><thead><tr><th class="l" scope="col">Per match</th>${cols.map((c, i) => `<th scope="col" class="${i % bl.length === 0 ? 'edb' : ''}">${blockLab(c.b, L)}<small>${c.p}e periode</small></th>`).join('')}</tr></thead><tbody>${body0}</tbody></table></div>
    <p class="note">${Ls.size > 1 ? `Matchen met een andere periodelengte (${[...Ls].filter(x => x[0] !== L).map(x => `${x[1]}× ${x[0] / 60} min`).join(', ')}) tellen hier niet mee. ` : ''}PP-rijen enkel vanaf 2021-22 (${ppRows} matchen). Goals in de verlenging staan niet in de tabel.</p></div>
  <div class="grid2"><div class="card"><h3>Begin en einde van een periode</h3><table class="kv"><tbody>
    <tr><td>Goals – tegengoals in de eerste 2 minuten van een periode</td><td>${first2[0]} – ${first2[1]}</td></tr>
    <tr><td>Goals – tegengoals in de laatste 2 minuten van een periode</td><td>${last2[0]} – ${last2[1]}</td></tr>
  </tbody></table></div>
  <div class="card"><h3>Na een goal</h3><table class="kv"><tbody>
    <tr><td>Gemiddelde tijd tot de volgende eigen goal na een tegengoal</td><td>${afterConc.length ? fmtMin(afterConc.reduce((a, b) => a + b, 0) / afterConc.length) : '–'}</td></tr>
    <tr><td>Na een eigen goal binnen 30 s: nog een goal · een tegengoal</td><td>${pw(30)}</td></tr>
    <tr><td>… binnen 60 s</td><td>${pw(60)}</td></tr>
    <tr><td>… binnen 2 minuten</td><td>${pw(120)}</td></tr>
    <tr><td>Langste reeks eigen goals zonder tegengoal in één match</td><td>${Math.max(0, ...runs)} (gemiddeld ${nl(runs.reduce((a, b) => a + b, 0) / runs.length, 1)})</td></tr>
    <tr><td>Langste reeks tegengoals zonder zelf te scoren</td><td>${Math.max(0, ...oppRuns)} (gemiddeld ${nl(oppRuns.reduce((a, b) => a + b, 0) / oppRuns.length, 1)})</td></tr>
  </tbody></table><p class="note">${own} eigen goals in ${T.length} matchen met goaltijden.</p></div></div>`;
  return { body, bind: () => {} };
}

// ---------- favourites and recently viewed teams (kept in this browser only, never sent anywhere)
const favTeam = () => store.get('fav', '');
function noteRecent(name) { const r = (store.get('recent', []) || []).filter(x => x !== name); r.unshift(name); store.set('recent', r.slice(0, 6)); }
function favCard() {
  const fav = favTeam(), rec = (store.get('recent', []) || []).filter(x => x !== fav).slice(0, 5);
  if (!fav && !rec.length) return '';
  const lnk = n => `<button type="button" class="btn ghost favgo" data-n="${esc(n)}">${esc(n)}</button>`;
  return `<div class="card favs"><p style="margin:0">${fav ? `<b>★ Jouw ploeg:</b> ${lnk(fav)}` : ''}${rec.length ? ` <span class="muted">Recent bekeken:</span> ${rec.map(lnk).join(' ')}` : ''} <button type="button" class="btn ghost" id="favreset" title="Favoriete ploeg en recent bekeken ploegen wissen (alleen in deze browser)">Wissen</button></p></div>`;
}
function bindFav(el) {
  $$('.favgo', el).forEach(b => b.onclick = () => { F.teams.clear(); F.teams.add(b.dataset.n); W.team.summary(); dashState().tab = 'overzicht'; onFilter(); });
  const r = $('#favreset', el); if (r) r.onclick = () => { store.set('fav', ''); store.set('recent', []); render(); };
}

// ---------- match sheet: both teams side by side, and against their own season so far
function matchSheet(m) {
  if (!m.pl || m.ff || m.hs == null) return '';
  const g = [teamGame(m, 0), teamGame(m, 1)];
  const pc = (a, b) => b ? nl(a / b * 100, 1) + '%' : '–';
  const rows = [
    ['Goals', g.map(x => x.gf)],
    ['Schoten op doel', g.map(x => x.sogF ?? '–')],
    ['Afwerking', g.map(x => x.sogF ? pc(x.gf, x.sogF) : '–')],
    ['Reddingen', g.map(x => x.sv ?? '–')],
    ['Reddingspercentage', g.map(x => x.sogA ? pc(x.sv, x.sv + x.gaK) : '–')],
    ['Strafminuten', g.map(x => x.pim ?? '–')],
    ...(stValid(m) && g[0].ppOpp != null ? [['Powerplays', g.map(x => x.ppOpp)], ['PP-goals', g.map(x => x.ppG)], ['Boxplays zonder tegengoal', g.map(x => `${x.pkOpp - x.pkGA}/${x.pkOpp}`)], ['Goals in ondertal', g.map(x => x.shG)], ['Goals bij gelijke sterkte', g.map(x => (x.stG || []).filter(y => y.mine && y.st === 'ES').length)]] : []),
    ['Goals met assist', g.map(x => x.gd ? x.gd.assisted : '–')],
    ['Verschillende doelpuntenmakers', g.map(x => x.gd ? x.gd.scorers.size : '–')],
    ['Spelers in de opstelling', g.map(x => x.players ?? '–')],
    ['Tijd op voorsprong', g.map(x => x.secs ? fmtMin(x.secs[0]) : '–')],
    ['Tijd bij gelijke stand', g.map(x => x.secs ? fmtMin(x.secs[1]) : '–')],
    ['Grootste voorsprong', g.map(x => x.maxLead ?? '–')],
  ];
  // against the team's own average in the same season and series, from matches before this one
  const before = side => { const n = teamName(side ? m.a : m.h); return teamGames(n, D.matches.filter(x => x.s === m.s && x.t === m.t && x.d < m.d)); };
  const cmpRow = (lab, f, fmt) => [0, 1].map(s => { const b = aggGames(before(s)), v = f(aggGames([g[s]])), r = f(b); return v == null || r == null ? '–' : `${fmt(v)} <small class="muted">(${fmt(r)})</small>`; });
  const fmt1 = v => nl(v, 1), fmtp = v => nl(v * 100, 1) + '%';
  const rel = [['Goals', A => ratio(A.gf, A.sp), fmt1], ['Schoten op doel', A => ratio(A.sogF, A.sogFn), fmt1], ['Afwerking', A => ratio(A.gfSog, A.sogF), fmtp], ['Reddingspercentage', A => ratio(A.sv, A.sv + A.gaK), fmtp], ['Strafminuten', A => ratio(A.pim, A.penN), fmt1]];
  const nb = [before(0).filter(x => x.sport).length, before(1).filter(x => x.sport).length];
  return `<h3>Wedstrijdfiche</h3><div class="scroll"><table class="cmpt"><thead><tr><th class="l"></th><th>${esc(teamName(m.h))}</th><th>${esc(teamName(m.a))}</th></tr></thead><tbody>${rows.map(([l, v]) => `<tr><td class="l">${l}</td><td>${v[0]}</td><td>${v[1]}</td></tr>`).join('')}</tbody></table></div>
    ${nb[0] || nb[1] ? `<h3>Tegenover het eigen seizoen</h3><div class="scroll"><table class="cmpt"><thead><tr><th class="l">Deze match <small>(gemiddelde vóór deze match)</small></th><th>${esc(teamName(m.h))}</th><th>${esc(teamName(m.a))}</th></tr></thead><tbody>${rel.map(([l, f, fmt]) => { const v = cmpRow(l, f, fmt); return `<tr><td class="l">${l}</td><td>${v[0]}</td><td>${v[1]}</td></tr>`; }).join('')}</tbody></table></div><p class="note">Gemiddelde van de eerdere matchen in dezelfde reeks dit seizoen, zonder forfaits: ${esc(teamName(m.h))} ${nb[0]} ${nb[0] === 1 ? 'match' : 'matchen'}, ${esc(teamName(m.a))} ${nb[1]} ${nb[1] === 1 ? 'match' : 'matchen'}. Bij minder dan 3 matchen is dat gemiddelde weinig zeggend.</p>` : ''}
    ${stValid(m) ? '' : '<p class="note">Powerplay- en boxplaycijfers per match enkel vanaf 2021-22 (zie methodologie).</p>'}`;
}

// ---------- scouting: an extended preview of a match still to play (no predictions)
function snapshot(name, m) {
  // only what was known before this match: this season, before its date, in the same competition (all its phases);
  // other competitions of the season (e.g. a cup) only when the team has no match yet in this competition
  const norm = t => serMap.get(t)?.norm || '';
  const gsAll = teamGames(name, D.matches.filter(x => x.s === m.s && x.d < m.d)), same = gsAll.filter(g => norm(g.m.t) === norm(m.t));
  const gs = same.length ? same : gsAll, A = aggGames(gs);
  const sel = { comp: same.length ? norm(m.t) : 'alle competities van het seizoen', n: gs.filter(g => g.m.pl).length, ff: gs.filter(g => g.m.pl && !g.sport).length, other: gsAll.length - gs.length };
  const rmLast = gs.filter(g => g.m.t === m.t).pop()?.m, rm = rmLast ? D.matches.filter(x => x.r === rmLast.r) : [];
  const tab = rm.length ? officialSort(teamTable(rm, false), rm) : [], pos = tab.findIndex(t => t.name === name);
  return { name, gs, A, sel, F2: flowAgg(gs), pos: pos >= 0 ? pos + 1 : null, of: tab.length, round: rmLast ? faseLabel(rmLast) : '' };
}
function scoutPlayers(name, gs) {
  const P = new Map(), combo = new Map(), presence = new Map();
  const last5 = gs.filter(g => g.sport).slice(-5).map(g => g.m.id);
  for (const g of gs) {
    if (!g.sport) continue;
    for (const l of (D.lu.get(g.m.id) || [])) if (l[1] === g.team) { const p = P.get(l[2]) || (P.set(l[2], { id: l[2], gp: 0, g: 0, a: 0 }), P.get(l[2])); p.gp++; if (last5.includes(g.m.id)) presence.set(l[2], (presence.get(l[2]) || 0) + 1); }
    for (const e of D.ev.get(g.m.id) || []) if (e[1] === 'G' && e[4] === g.team) {
      const s = P.get(e[5]); if (s) s.g++;
      if (e[6]) { const a = P.get(e[6]); if (a) a.a++; const k = e[6] + '>' + e[5]; combo.set(k, (combo.get(k) || 0) + 1); }
    }
  }
  return { P: [...P.values()], combo: [...combo].sort((a, b) => b[1] - a[1]), presence, last5: last5.length };
}
function observations(S, other, avg) {
  const out = [], A = S.A, n = S.name;
  const add = (t) => out.push(`<li>${t}</li>`);
  const last5 = S.gs.filter(g => g.m.d <= today()).slice(-5);
  if (last5.length >= 3) add(`${esc(n)} haalde ${last5.reduce((a, g) => a + g.pts, 0)} van de laatste ${last5.length * 2} mogelijke punten.`);
  if (A.perN >= 5) { const gtot = A.per[0] + A.per[1] + A.per[2]; if (gtot >= 12) { const i = [0, 1, 2].sort((x, y) => A.per[y] - A.per[x])[0], sh = A.per[i] / gtot; if (sh >= 0.4) add(`${esc(n)} scoort relatief veel in de ${i + 1}e periode: ${nl(sh * 100, 0)}% van zijn goals (${A.per[i]}/${gtot}, ${A.perN} M).`); } }
  const sv = ratio(A.sv, A.sv + A.gaK), avs = ratio(avg.sv, avg.sv + avg.gaK);
  if (sv != null && avs != null && A.sv + A.gaK >= 100 && Math.abs(sv - avs) >= 0.03) add(`${esc(n)} heeft een ${sv > avs ? 'hoger' : 'lager'} reddingspercentage dan het competitiegemiddelde: ${nl(sv * 100, 1)}% tegenover ${nl(avs * 100, 1)}% (${A.sv + A.gaK} schoten).`);
  const pim = ratio(A.pim, A.penN), apim = ratio(avg.pim, avg.penN);
  if (pim != null && apim && A.penN >= 5 && pim >= apim * 1.5) add(`${esc(n)} heeft relatief veel strafminuten: ${nl(pim, 1)} per match tegenover ${nl(apim, 1)} gemiddeld (${A.penN} M).`);
  const pp = ratio(A.ppG, A.ppOpp), app = ratio(avg.ppG, avg.ppOpp);
  if (pp != null && app != null && A.ppOpp >= 15 && Math.abs(pp - app) >= 0.08) add(`Het powerplaypercentage van ${esc(n)} ligt ${pp > app ? 'hoger' : 'lager'} dan gemiddeld: ${nl(pp * 100, 0)}% (${A.ppG}/${A.ppOpp}) tegenover ${nl(app * 100, 0)}%.`);
  const fs = S.F2.rows[0][1]; if (fs.n >= 5 && fs.w / fs.n >= 0.8) add(`Als ${esc(n)} eerst scoort, won de ploeg ${fs.w} van de ${fs.n} matchen.`);
  const top = S.top3; if (top && top.n >= 15 && top.share >= 0.6) add(`Een groot deel van de goals van ${esc(n)} komt van drie spelers: ${nl(top.share * 100, 0)}% (${top.k}/${top.n}).`);
  return out;
}
function preview(m) {
  const names = [teamName(m.h), teamName(m.a)], S = names.map(n => snapshot(n, m));
  const comp = compTeams(D.matches.filter(x => x.t === m.t && x.d < m.d)), avg = compAvg(comp);
  const youth = isYouth(m.t);
  const pc = v => v == null ? '–' : nl(v * 100, 0) + '%';
  const line = (lab, f) => `<tr><td class="l">${lab}</td>${S.map(s => `<td>${f(s)}</td>`).join('')}</tr>`;
  const form = (s, k) => { const r = s.gs.filter(g => g.m.d <= today()).slice(-k); return r.length ? `${r.reduce((a, g) => a + g.pts, 0)}/${r.length * 2}` : '–'; };
  const bestPer = s => { if (s.A.perN < 3) return '–'; const d = [0, 1, 2].map(i => s.A.per[i] - s.A.pa[i]); const b = d.indexOf(Math.max(...d)), w = d.indexOf(Math.min(...d)); return `beste ${b + 1}e (${d[b] > 0 ? '+' : ''}${d[b]}), zwakste ${w + 1}e (${d[w] > 0 ? '+' : ''}${d[w]})`; };
  const r2 = (s, lab) => { const r = s.F2.rows.find(x => x[0] === lab)[1]; return r.n ? `${r.w}-${r.d}-${r.l}` : '–'; };
  const basics = `<h3>Vooruitblik</h3><p class="muted" style="margin:0 0 6px">Cijfers van ${esc(seasonName(m.s))} tot vóór deze match, alle reeksen. Geen voorspelling.</p>
  <div class="scroll"><table class="cmpt"><thead><tr><th class="l"></th>${names.map(n => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>
    ${line('Positie', s => s.pos ? `${s.pos}/${s.of}${s.round ? ` <small class="muted">${esc(s.round)}</small>` : ''}` : '–')}
    ${line('Matchen · W-G-V', s => s.A.gp ? `${s.A.gp} · ${s.A.w}-${s.A.d}-${s.A.l}` : 'nog geen')}
    ${line('Punten per match', s => nl(ratio(s.A.pts, s.A.gp), 2))}
    ${line('Vorm: punten laatste 5 · 10', s => `${form(s, 5)} · ${form(s, 10)} ${s.gs.filter(g => g.m.d <= today()).slice(-5).map(g => resPill(g.res)).join(' ')}`)}
    ${line('Goals voor – tegen per match', s => s.A.sp ? `${nl(s.A.gf / s.A.sp, 1)} – ${nl(s.A.ga / s.A.sp, 1)}` : '–')}
    ${line('Schoten op doel voor – tegen', s => s.A.sogFn ? `${nl(s.A.sogF / s.A.sogFn, 1)} – ${nl(ratio(s.A.sogA, s.A.sogAn), 1)}` : '–')}
    ${line('Afwerking · reddingspercentage', s => `${pc(ratio(s.A.gfSog, s.A.sogF))} · ${pc(ratio(s.A.sv, s.A.sv + s.A.gaK))}`)}
    ${stValid(m) ? line('Powerplay % · boxplay %', s => `${pc(ratio(s.A.ppG, s.A.ppOpp))} <small class="muted">(${s.A.ppG}/${s.A.ppOpp})</small> · ${s.A.pkOpp ? pc(1 - s.A.pkGA / s.A.pkOpp) : '–'}`) : ''}
    ${line('Strafminuten per match', s => nl(ratio(s.A.pim, s.A.penN), 1))}
    ${line('Doelsaldo per periode', bestPer)}
    ${line('Laatste 5 minuten bij gelijke stand: goals – tegen', s => s.F2.T.length ? `${s.F2.T.reduce((a, g) => a + g.late[0], 0)} – ${s.F2.T.reduce((a, g) => a + g.late[1], 0)}` : '–')}
    ${line('Na 2 periodes voor · achter (W-G-V)', s => `${r2(s, 'Voor na 2 periodes')} · ${r2(s, 'Achter na 2 periodes')}`)}
  </tbody></table></div>`;
  // players (adult series only, existing privacy rules)
  let players = '';
  S.forEach(s => { const sp = scoutPlayers(s.name, s.gs); const goals = sp.P.reduce((a, p) => a + p.g, 0), top3 = [...sp.P].sort((a, b) => b.g - a.g).slice(0, 3).reduce((a, p) => a + p.g, 0); s.top3 = goals ? { n: goals, k: top3, share: top3 / goals } : null; s.sp = sp; });
  if (!youth) players = `<h3>Spelers</h3><div class="grid2">${S.map(s => { const sp = s.sp; if (!sp.P.length) return `<div><h4>${esc(s.name)}</h4><p class="muted">Nog geen opstellingen.</p></div>`;
    const top = (k, f, n = 5) => [...sp.P].filter(p => f(p) > 0).sort((a, b) => f(b) - f(a)).slice(0, n).map(p => `${esc(playerName(p.id))} ${k === 'ppm' ? nl(f(p), 2) : f(p)}`).join(', ') || '–';
    return `<div><h4>${esc(s.name)}</h4><table class="kv"><tbody>
      <tr><td>Doelpunten</td><td>${top('g', p => p.g)}</td></tr><tr><td>Assists</td><td>${top('a', p => p.a)}</td></tr>
      <tr><td>Punten per match (min. 3 M)</td><td>${top('ppm', p => p.gp >= 3 ? (p.g + p.a) / p.gp : 0, 3)}</td></tr>
      <tr><td>Vaakste assist-goalcombinatie</td><td>${sp.combo[0] ? `${esc(playerName(+sp.combo[0][0].split('>')[0]))} → ${esc(playerName(+sp.combo[0][0].split('>')[1]))} (${sp.combo[0][1]}×)` : '–'}</td></tr>
      <tr><td>Aanwezig in de laatste ${sp.last5} matchen</td><td>${[...sp.presence].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p, k]) => `${esc(playerName(p))} ${k}/${sp.last5}`).join(', ') || '–'}</td></tr>
      ${s.top3 ? `<tr><td>Aandeel beste 3 schutters</td><td>${nl(s.top3.share * 100, 0)}% (${s.top3.k}/${s.top3.n})</td></tr>` : ''}</tbody></table></div>`; }).join('')}</div>
    <p class="note">Geregistreerde aanwezigheid, geen voorspelling van wie speelt. Een assist-goalcombinatie bewijst niet dat de spelers in dezelfde lijn staan.</p>`;
  else players = `<p class="note">Jeugdreeks: geen spelersnamen in de vooruitblik.</p>`;
  // head-to-head and common opponents
  const all = played(D.matches).filter(x => x.d < m.d && ((teamName(x.h) === names[0] && teamName(x.a) === names[1]) || (teamName(x.h) === names[1] && teamName(x.a) === names[0]))).sort((a, b) => b.d - a.d);
  const h2hRow = (lab, arr) => { if (!arr.length) return `<tr><td class="l">${lab}</td><td colspan="4" class="muted">–</td></tr>`; let w = 0, d = 0, l = 0, gf = 0, ga = 0; for (const x of arr) { const s = teamName(x.h) === names[0] ? 0 : 1, r = resFor(x, s), e = effScore(x); r === 'W' ? w++ : r === 'D' ? d++ : l++; gf += s ? e.a : e.h; ga += s ? e.h : e.a; } return `<tr><td class="l">${lab}</td><td>${arr.length}</td><td>${w}-${d}-${l}</td><td>${gf}-${ga}</td><td>${nl((2 * w + d) / arr.length, 2)}</td></tr>`; };
  const y0 = seasonYear(m.s);
  const h2h = all.length ? `<h3>Onderlinge confrontaties</h3><p class="muted" style="margin:0 0 4px">Gezien vanuit ${esc(names[0])}.</p><div class="scroll"><table class="cmpt"><thead><tr><th class="l">Periode</th><th>M</th><th>W-G-V</th><th>Goals</th><th>Pnt/M</th></tr></thead><tbody>
    ${h2hRow('Dit seizoen', all.filter(x => x.s === m.s))}${h2hRow('Laatste 3 seizoenen', all.filter(x => seasonYear(x.s) > y0 - 3))}${h2hRow('Laatste 5 duels', all.slice(0, 5))}${h2hRow('Volledige historiek', all)}</tbody></table></div>
    <p class="muted" style="margin:4px 0 0">Recentst: ${all.slice(0, 5).map(x => `${dshortY(x.d)} ${esc(teamName(x.h))} ${x.hs}-${x.as} ${esc(teamName(x.a))}`).join(' · ')}</p>` : '';
  const opp = S.map(s => { const mp = new Map(); for (const g of s.gs.filter(g => g.sport)) { const o = teamName(g.opp); if (names.includes(o)) continue; if (!mp.has(o)) mp.set(o, []); mp.get(o).push(g); } return mp; });
  const common = [...opp[0].keys()].filter(k => opp[1].has(k)).sort((a, b) => a.localeCompare(b, 'nl'));
  const cr = arr => arr.map(g => `<span title="${dshortY(g.m.d)}${serMap.get(g.m.t)?.norm !== serMap.get(m.t)?.norm ? ' · ' + esc(serMap.get(g.m.t)?.norm || '') : ''}">${g.gf}-${g.ga}${serMap.get(g.m.t)?.norm !== serMap.get(m.t)?.norm ? '*' : ''}</span>`).join(', ');
  const sum = arr => { const gd = arr.reduce((a, g) => a + g.gf - g.ga, 0), p = arr.reduce((a, g) => a + g.pts, 0); return `${gd > 0 ? '+' : ''}${gd} · ${nl(p / arr.length, 1)}`; };
  const commonHtml = common.length ? `<h3>Gemeenschappelijke tegenstanders</h3><div class="scroll"><table class="cmpt"><thead><tr><th class="l">Tegenstander</th><th>${esc(names[0])}</th><th>Saldo · Pnt/M</th><th>${esc(names[1])}</th><th>Saldo · Pnt/M</th></tr></thead><tbody>
    ${common.map(o => `<tr><td class="l">${esc(o)}</td><td>${cr(opp[0].get(o))}</td><td>${sum(opp[0].get(o))}</td><td>${cr(opp[1].get(o))}</td><td>${sum(opp[1].get(o))}</td></tr>`).join('')}</tbody></table></div>
    <p class="note">Dit seizoen, vóór deze match. * = in een andere reeks of fase dan deze match. Een aanvullende vergelijking, geen voorspelling.</p>` : '';
  const obs = S.flatMap(s => observations(s, null, avg));
  const obsHtml = obs.length ? `<h3>Opvallend</h3><ul class="obs">${obs.join('')}</ul><p class="note">Vaste regels op de cijfers hierboven; elke vaststelling vermeldt het aantal waarop ze steunt. Geen oordeel over inzet, tactiek of personen.</p>` : '';
  const src = `<p class="note">Databron: floorballbelgium.be · data-update ${esc((D.meta.built || '').slice(0, 10))} · versie ${esc(($('#version')?.textContent || '').replace('· versie ', ''))} · selectie: alleen matchen vóór ${dstr(m.d)}, seizoen ${esc(seasonName(m.s))}: ${S.map(s => `${esc(s.name)} ${esc(s.sel.comp)}, ${s.sel.n} ${s.sel.n === 1 ? 'match' : 'matchen'}${s.sel.ff ? ` (waarvan ${s.sel.ff} forfait, niet in de sportieve cijfers)` : ''}${s.sel.other ? `; ${s.sel.other} matchen in andere competities niet meegeteld` : ''}`).join(' · ')}. Onderlinge duels en gemeenschappelijke tegenstanders: zie de eigen kop.</p>`;
  return basics + players + h2h + commonHtml + obsHtml + src;
}

// =====================================================================================================
// ---------- 2.4 players and lineups within a team (registered presence, never playing time)
function dashPlayers(name, allG, min, st, youth) {
  const gs = allG.filter(g => g.sport && g.roster);
  if (!gs.length) return { body: '<div class="empty">Geen volledige opstellingen in de selectie (vanaf 2013-14).</div>', bind: () => {} };
  const N = gs.length, P = new Map();
  const pl = id => P.get(id) || (P.set(id, { id, gp: 0, idx: [], g: 0, a: 0, gm: 0, pm: 0, pim: 0, pp: 0, sh: 0, eqg: 0, ahead: 0, gwg: 0, teamG: 0, kp: 0, sv: 0, ga: 0, kgs: [] }), P.get(id));
  gs.forEach((g, i) => {
    const lu = (D.lu.get(g.m.id) || []).filter(l => l[1] === g.team), ks = lu.filter(l => l[6] && (l[7] || l[8]));
    for (const l of lu) { const p = pl(l[2]); p.gp++; p.idx.push(i); p.teamG += g.gf; if (l[6]) p.kp++; if (l[6] && (l[7] || l[8])) { p.sv += l[7]; p.ga += l[8]; p.kgs.push({ g, sv: l[7], ga: l[8], shared: ks.length > 1 }); } }
    const ev = (D.ev.get(g.m.id) || []).slice().sort(evOrder); let d = 0, own = 0; const scorers = new Set(), pointers = new Set();
    for (const e of ev) {
      if (e[1] === 'P' && e[4] === g.team && e[5] && P.has(e[5])) P.get(e[5]).pim += penMin(e[8]);
      if (e[1] !== 'G' && e[1] !== 'O') continue;
      const mine = (e[4] === g.team) !== (e[1] === 'O');
      if (mine && e[1] === 'G') {
        own++;
        const s = P.get(e[5]); if (s) { s.g++; scorers.add(e[5]); pointers.add(e[5]); if (d === -1) s.eqg++; if (d === 0) s.ahead++; if (hasCode(e[9], 'PP')) s.pp++; if (hasCode(e[9], 'SH')) s.sh++; if (g.res === 'W' && own === g.ga + 1) s.gwg++; }
        const a = e[6] && P.get(e[6]); if (a) { a.a++; pointers.add(e[6]); }
      }
      d += mine ? 1 : -1;
    }
    for (const id of scorers) P.get(id).gm++; for (const id of pointers) P.get(id).pm++;
  });
  const players = [...P.values()];
  const streak = (p, f) => { let best = 0, cur = 0; p.idx.forEach(i => { if (f(gs[i], p)) { cur++; best = Math.max(best, cur); } else cur = 0; }); return best; };
  const scoredIn = (g, p) => (D.ev.get(g.m.id) || []).some(e => e[1] === 'G' && e[4] === g.team && e[5] === p.id), pointIn = (g, p) => (D.ev.get(g.m.id) || []).some(e => e[1] === 'G' && e[4] === g.team && (e[5] === p.id || e[6] === p.id));
  for (const p of players) { p.pts = p.g + p.a; p.ppm = p.pts / p.gp; p.share = p.teamG ? p.g / p.teamG : null; p.gStreak = streak(p, scoredIn); p.pStreak = streak(p, pointIn); p.pres = p.gp / N;
    let run = 0, best = 0, prev = -2; for (const i of p.idx) { run = i === prev + 1 ? run + 1 : 1; best = Math.max(best, run); prev = i; } p.presStreak = best; }
  // lineup statistics
  const sizes = gs.map(g => g.players), avg = sizes.reduce((a, b) => a + b, 0) / N;
  const keepers = players.filter(p => p.kp).length;
  const changes = gs.slice(1).map((g, i) => { const prev = new Set(gs[i].roster); return g.roster.filter(x => !prev.has(x)).length; });
  const jac = gs.map((g, i) => { if (!i) return null; const a = new Set(gs[i - 1].roster), b = new Set(g.roster); const inter = [...b].filter(x => a.has(x)).length; return inter / new Set([...a, ...b]).size; });
  const core = new Set(players.filter(p => p.pres >= 0.5).map(p => p.id)), coreShare = gs.map(g => core.size ? g.roster.filter(x => core.has(x)).length / core.size : null);
  const firstLater = players.filter(p => p.idx[0] > 0).length;
  const thr = k => players.filter(p => p.pres >= k).length;
  const srt = [...sizes].sort((a, b) => a - b), q = f => srt[Math.min(N - 1, Math.floor(f * (N - 1)))];
  let q1 = q(0.25), q3 = q(0.75); const lab = g => g.players <= q1 ? 'kort' : g.players >= q3 ? 'uitgebreid' : 'gemiddeld';
  const bySize = ['kort', 'gemiddeld', 'uitgebreid'].map(k => { const arr = q1 === q3 ? [] : gs.filter(g => lab(g) === k); const A = aggGames(arr); return { k, n: arr.length, A }; });
  const evo = multiLine(gs.map(g => dshort(g.m.d)), [{ name: 'Overlap met de vorige match (Jaccard)', short: ' ', color: 'var(--c1)', pts: jac.map(v => v == null ? null : v * 100) }, { name: 'Aanwezig uit de kern', short: ' ', color: 'var(--c2)', dash: true, pts: coreShare.map(v => v == null ? null : v * 100) }], { fmt: v => nl(v, 0) + '%' });
  const nm = p => youth ? '' : esc(playerName(p.id));
  const longest = [...players].sort((a, b) => b.presStreak - a.presStreak)[0];
  const lineupCard = `<div class="kpis dash">
    ${tile(players.length, 'verschillende spelers', `${N} matchen met een volledige opstelling`)}
    ${tile(nl(avg, 1), 'spelers per match', `minimum ${srt[0]}, maximum ${srt[N - 1]}`)}
    ${tile(keepers, 'verschillende keepers in de opstelling')}
    ${tile(changes.length ? nl(changes.reduce((a, b) => a + b, 0) / changes.length, 1) : '–', 'nieuwe spelers t.o.v. de vorige match', 'gemiddeld per match')}
    ${tile(`${thr(0.5)} · ${thr(0.75)} · ${thr(0.9)}`, 'spelers in ≥50% · ≥75% · ≥90% van de matchen', `${thr(0.8)} in ≥80%`)}
    ${tile(firstLater, 'spelers die pas later in de selectie opdoken')}
    ${tile(longest ? longest.presStreak : '–', 'langste reeks opeenvolgende matchen', longest && !youth ? esc(playerName(longest.id)) : '')}
    ${tile(core.size, 'spelers in de kern', 'aanwezig in minstens de helft van de matchen')}
  </div>
  <div class="grid2"><div class="card"><h3>Stabiliteit van de opstelling</h3>${cap('Overlap = gemeenschappelijke spelers / alle spelers van beide matchen (Jaccard). Kern = spelers in minstens de helft van de matchen.')}${evo}
    <p class="note">Een verband tussen stabiliteit en resultaat is geen oorzaak: een kortere opstelling kan zowel gevolg als oorzaak zijn.</p></div>
  <div class="card"><h3>Per opstellingsgrootte</h3>${cap(q1 === q3 ? 'De opstelling was bijna altijd even groot: geen indeling mogelijk.' : `Kort = hoogstens ${q1} spelers (onderste kwart van deze ploeg), uitgebreid = minstens ${q3} (bovenste kwart).`)}
    ${q1 === q3 ? '' : `<div class="scroll"><table class="cmpt"><thead><tr><th class="l">Opstelling</th><th>M</th><th>Pnt/M</th><th>Goals voor/M</th><th>Tegen/M</th></tr></thead><tbody>${bySize.filter(r => r.n).map(r => `<tr><td class="l">${r.k}</td><td>${r.n}</td><td>${r.n ? nl(r.A.pts / r.A.gp, 2) : '–'}</td><td>${r.n ? nl(r.A.gf / r.A.sp, 2) : '–'}</td><td>${r.n ? nl(r.A.ga / r.A.sp, 2) : '–'}</td></tr>`).join('')}</tbody></table></div>`}</div></div>`;
  // contributions within the team
  const tc = table('dashpl', [
    { k: 'name', h: 'Speler', l: true, asc: true, v: r => playerName(r.id), f: r => esc(playerName(r.id)) },
    { k: 'gp', h: 'M', title: 'Matchen met geregistreerde aanwezigheid' }, { k: 'g', h: 'G' }, { k: 'a', h: 'A' }, { k: 'pts', h: 'P', b: true },
    { k: 'ppm', h: 'P/M', f: r => nl(r.ppm, 2) }, { k: 'share', h: '% ploeggoals', title: 'Goals van de speler / alle ploeggoals in zijn matchen', f: r => r.share == null ? '–' : nl(r.share * 100, 0) + '%' },
    { k: 'gm', h: '% M met goal', v: r => r.gm / r.gp, f: r => nl(r.gm / r.gp * 100, 0) + '%' }, { k: 'pm', h: '% M met punt', v: r => r.pm / r.gp, f: r => nl(r.pm / r.gp * 100, 0) + '%' },
    { k: 'gStreak', h: 'Reeks G', title: 'Langste reeks opeenvolgende matchen (van de speler) met een goal' }, { k: 'pStreak', h: 'Reeks P', title: 'Langste reeks met een punt' },
    { k: 'eqg', h: 'Gelijkm.', title: 'Goals die de stand gelijk brachten' }, { k: 'ahead', h: 'Voorsprong', title: 'Goals die de ploeg (opnieuw) op voorsprong brachten' }, { k: 'gwg', h: 'Beslissend', title: 'Achteraf beslissende goal: de goal die het winnende verschil maakte' },
    { k: 'pp', h: 'PP', title: 'Goals in powerplay (markering van de federatie)' }, { k: 'sh', h: 'SH', title: 'Goals in ondertal (markering van de federatie)' }, { k: 'pim', h: 'PIM/M', v: r => r.pim / r.gp, f: r => nl(r.pim / r.gp, 1), asc: true },
  ], players, { key: 'pts', limit: 40 });
  // team results with and without a player (adults only; minimum in both groups)
  let ww = '';
  if (!youth) {
    const rowsW = players.filter(p => p.gp >= min.ww && N - p.gp >= min.ww).map(p => { const inS = new Set(p.idx), wi = aggGames(gs.filter((g, i) => inS.has(i))), wo = aggGames(gs.filter((g, i) => !inS.has(i)));
      return { id: p.id, n1: wi.gp, n0: wo.gp, p1: wi.pts / wi.gp, p0: wo.pts / wo.gp, d: wi.pts / wi.gp - wo.pts / wo.gp, gf1: wi.gf / wi.sp, gf0: wo.gf / wo.sp, ga1: wi.ga / wi.sp, ga0: wo.ga / wo.sp, w1: wi.w / wi.gp, w0: wo.w / wo.gp }; });
    const tw = table('dashww', [
      { k: 'name', h: 'Speler', l: true, asc: true, v: r => playerName(r.id), f: r => esc(playerName(r.id)) }, { k: 'n1', h: 'M met' }, { k: 'n0', h: 'M zonder' },
      { k: 'p1', h: 'Pnt/M met', f: r => nl(r.p1, 2) }, { k: 'p0', h: 'Pnt/M zonder', f: r => nl(r.p0, 2) }, { k: 'd', h: 'Verschil', b: true, f: r => (r.d > 0 ? '+' : '') + nl(r.d, 2) },
      { k: 'gf1', h: 'Goals/M met – zonder', f: r => `${nl(r.gf1, 1)} – ${nl(r.gf0, 1)}` }, { k: 'ga1', h: 'Tegen/M met – zonder', asc: true, f: r => `${nl(r.ga1, 1)} – ${nl(r.ga0, 1)}` },
      { k: 'w1', h: 'Winst % met – zonder', f: r => `${nl(r.w1 * 100, 0)}% – ${nl(r.w0 * 100, 0)}%` },
    ], rowsW, { key: 'n1', limit: 40 });
    ww = `<div class="card"><h3>Ploegprestatie bij geregistreerde aanwezigheid</h3>${cap('Hoe de ploeg presteerde in matchen waarin een speler wel of niet in de opstelling stond. Dit is geen individuele plus/minus of impact: wie op het veld stond en hoelang is onbekend, en tegenstanders verschillen.')}
      <div class="tools"><label class="muted" for="dminww">Minimum matchen in beide groepen</label><select id="dminww">${[3, 5, 8, 10].map(v => `<option${v === min.ww ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
      ${rowsW.length ? tw.html : `<p class="muted">Geen spelers met minstens ${min.ww} matchen met én zonder geregistreerde aanwezigheid.</p>`}
      <p class="note">Wie ontbreekt, kan geblesseerd, niet geselecteerd of met een gemengde licentie in een andere ploeg van de club aan het spelen zijn (BFF-reglement 5.3.5). Het niveau van de tegenstanders verschilt tussen beide groepen. Een verschil is dus geen effect van de speler.</p></div>`;
    ww = { html: ww, bind: rowsW.length ? tw.bind : () => {} };
  }
  // assist combinations (adults only): table, matrix and a small network
  let net = '';
  if (!youth) {
    const C = new Map();
    for (const g of gs) for (const e of D.ev.get(g.m.id) || []) if (e[1] === 'G' && e[4] === g.team && e[5] && e[6]) { const k = e[6] + '>' + e[5]; const c = C.get(k) || (C.set(k, { a: e[6], s: e[5], n: 0, pp: 0 }), C.get(k)); c.n++; if (hasCode(e[9], 'PP')) c.pp++; }
    const combos = [...C.values()].sort((a, b) => b.n - a.n);
    const minC = st.minCombo || 2, top = [...players].sort((a, b) => b.pts - a.pts).slice(0, 12), ids = top.map(p => p.id), idSet = new Set(ids);
    const R = 150, CX = 230, CY = 175, W = 460, H = 350, pos = new Map(ids.map((id, i) => [id, [CX + R * Math.cos(2 * Math.PI * i / ids.length - Math.PI / 2), CY + R * Math.sin(2 * Math.PI * i / ids.length - Math.PI / 2)]]));
    const focus = st.netFocus && idSet.has(st.netFocus) ? st.netFocus : 0, mxN = Math.max(1, ...combos.map(c => c.n));
    const edges = combos.filter(c => c.n >= minC && idSet.has(c.a) && idSet.has(c.s)).map(c => { const [x1, y1] = pos.get(c.a), [x2, y2] = pos.get(c.s), on = !focus || c.a === focus || c.s === focus;
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, ex = x2 - dx / len * 14, ey = y2 - dy / len * 14;
      return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="var(--c1)" stroke-width="${(1 + 5 * c.n / mxN).toFixed(1)}" opacity="${on ? 0.8 : 0.12}" marker-end="url(#arr)"><title>${esc(playerName(c.a))} → ${esc(playerName(c.s))}: ${c.n} goal(s)</title></line>`; }).join('');
    const mxP = Math.max(1, ...top.map(p => p.pts));
    const nodes = top.map(p => { const [x, y] = pos.get(p.id), r = 5 + 8 * Math.sqrt(p.pts / mxP), right = x >= CX; return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${p.id === focus ? 'var(--c2)' : 'var(--c1)'}" stroke="var(--panel)" stroke-width="2" tabindex="0" data-t="${esc(playerName(p.id))}: ${p.g} G, ${p.a} A"><title>${esc(playerName(p.id))}: ${p.g} G, ${p.a} A</title></circle><text x="${(x + (right ? r + 4 : -r - 4)).toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${right ? 'start' : 'end'}" class="lbl">${esc(playerName(p.id).length > 18 ? playerName(p.id).slice(0, 17) + '…' : playerName(p.id))}</text>`; }).join('');
    const svg = `<svg class="spark multi" viewBox="-60 0 ${W + 120} ${H}" role="img" aria-label="Netwerk van assists naar doelpunten voor de 12 spelers met de meeste punten"><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--c1)"/></marker></defs>${edges}${nodes}</svg>`;
    const mxM = Math.max(1, ...combos.filter(c => idSet.has(c.a) && idSet.has(c.s)).map(c => c.n));
    const matrix = `<div class="scroll" tabindex="0" role="region" aria-label="Assistentiematrix"><table class="hm"><thead><tr><th class="l" scope="col">Assist ↓ · doelpunt →</th>${top.map(p => `<th scope="col" title="${esc(playerName(p.id))}">${esc(playerName(p.id).split(' ')[0].slice(0, 10))}</th>`).join('')}</tr></thead><tbody>${top.map(a => `<tr><th class="l" scope="row">${esc(playerName(a.id))}</th>${top.map(s => { const c = C.get(a.id + '>' + s.id), n = c ? c.n : 0; return `<td style="background:color-mix(in oklab, var(--c1) ${Math.round(n / mxM * 70)}%, transparent)" class="${n / mxM > 0.57 ? 'hi' : ''}" title="${esc(playerName(a.id))} → ${esc(playerName(s.id))}: ${n}">${n || (a === s ? '' : '·')}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
    const bestPartner = (key, other) => { const m = new Map(); for (const c of combos) { if (!m.has(c[key]) || m.get(c[key]).n < c.n) m.set(c[key], c); } return m; };
    const bs = bestPartner('s'), ba = bestPartner('a');
    net = `<div class="card"><h3>Assist-goalcombinaties</h3>${cap('Wie gaf de assist bij wiens goal. Dit gaat enkel over geregistreerde doelpuntacties: het bewijst niet dat spelers in dezelfde lijn of tegelijk op het veld stonden.')}
      <div class="grid2"><div><div class="scroll"><table class="cmpt"><thead><tr><th class="l">Assist → doelpunt</th><th>Goals</th><th>waarvan PP</th></tr></thead><tbody>${combos.slice(0, 15).map(c => `<tr><td class="l">${esc(playerName(c.a))} → ${esc(playerName(c.s))}</td><td>${c.n}</td><td>${c.pp}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Geen geregistreerde assists.</td></tr>'}</tbody></table></div>
        <p class="note">${combos.length} verschillende combinaties. Vaakste aangever per schutter: ${[...bs.values()].sort((a, b) => b.n - a.n).slice(0, 4).map(c => `${esc(playerName(c.s))} ← ${esc(playerName(c.a))} (${c.n})`).join(', ') || '–'}.</p></div>
      <div><div class="tools"><label class="muted" for="netmin">Minimum combinaties</label><select id="netmin">${[1, 2, 3, 5].map(v => `<option${v === minC ? ' selected' : ''}>${v}</option>`).join('')}</select><label class="muted" for="netfocus">Speler</label><select id="netfocus"><option value="0">alle</option>${top.map(p => `<option value="${p.id}"${p.id === focus ? ' selected' : ''}>${esc(playerName(p.id))}</option>`).join('')}</select></div>${svg}
        <p class="note">De 12 spelers met de meeste punten. Dikte = aantal goals via die combinatie, pijl = van aangever naar schutter, bolgrootte = punten.</p></div></div>
      <h4>Matrix</h4>${matrix}</div>`;
  }
  // goalkeepers within the team (from 2020-21)
  const kps = youth ? [] : players.filter(p => p.kgs.length);
  const kp = kps.length ? `<div class="card"><h3>Keepers</h3>${cap('Reddingspercentage = alle reddingen / alle schoten op doel van de keeper. In matchen met twee keepers is hun speeltijd onbekend: die matchen zijn gemarkeerd als gedeeld en het resultaat van de ploeg hoort niet bij één keeper.')}
    <div class="scroll" tabindex="0" role="region" aria-label="Keepers"><table class="cmpt"><thead><tr><th class="l">Keeper</th><th>M met cijfers</th><th>waarvan gedeeld</th><th>Reddingen</th><th>Tegengoals</th><th>Redding %</th><th>Beste · minst goede match</th><th>Ploeg Pnt/M (enkel solo)</th></tr></thead><tbody>
    ${kps.sort((a, b) => b.kgs.length - a.kgs.length).map(p => { const big = p.kgs.filter(k => k.sv + k.ga >= 15).map(k => ({ ...k, pct: k.sv / (k.sv + k.ga) })).sort((a, b) => b.pct - a.pct); const solo = p.kgs.filter(k => !k.shared);
      return `<tr><td class="l">${esc(playerName(p.id))}</td><td>${p.kgs.length}</td><td>${p.kgs.length - solo.length}</td><td>${p.sv}</td><td>${p.ga}</td><td>${p.sv + p.ga ? nl(p.sv / (p.sv + p.ga) * 100, 1) + '%' : '–'}${p.sv + p.ga < min.s ? ' <span class="tag warn">klein</span>' : ''}</td><td>${big.length ? `${nl(big[0].pct * 100, 0)}% · ${nl(big[big.length - 1].pct * 100, 0)}%` : '–'}</td><td>${solo.length ? nl(solo.reduce((a, k) => a + k.g.pts, 0) / solo.length, 2) : '–'}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="note">Beste en minst goede match: enkel matchen met minstens 15 schoten. Minimum voor een redding % zonder label "klein": ${min.s} schoten.</p></div>` : '';
  const body = lineupCard + (youth ? `<div class="card"><p class="note" style="margin:0">Jeugdploeg: deze analyse blijft op ploegniveau (opstelling, stabiliteit, keepers als groep). Geen bijdrage per speler, geen analyse met/zonder speler en geen assistnetwerk. De gewone spelerscijfers staan op het tabblad Spelers, volgens de bestaande privacyregels.</p></div>`
    : `<div class="card"><h3>Bijdrage per speler</h3>${cap('Absoluut en tegenover de ploeg. Gelijkmaker en voorsprong = op het moment van de goal; beslissend = achteraf, de goal die het winnende verschil maakte.')}${tc.html}</div>`)
    + (ww ? ww.html : '') + net + kp;
  return { body, bind: el => { if (!youth) tc.bind(el); if (ww) ww.bind(el); const s1 = $('#dminww', el); if (s1) s1.onchange = e => { st.minWW = +e.target.value; render(); };
    const s2 = $('#netmin', el); if (s2) s2.onchange = e => { st.minCombo = +e.target.value; render(); }; const s3 = $('#netfocus', el); if (s3) s3.onchange = e => { st.netFocus = +e.target.value; render(); }; } };
}

// ---------- 2.4 position after every match day, and this season against the previous one after as many matches
function posTrack(name, allG) {
  const reg = allG.filter(g => g.m.fase === 'regulier' || !g.m.fase); if (!reg.length) return null;
  const cnt = new Map(); for (const g of reg) cnt.set(g.m.r, (cnt.get(g.m.r) || 0) + 1);
  const rid = [...cnt].sort((a, b) => b[1] - a[1])[0][0], rm = D.matches.filter(m => m.r === rid);
  const dates = [...new Set(reg.filter(g => g.m.r === rid && g.m.pl).map(g => g.m.d))].sort((a, b) => a - b);
  return dates.map(d => { const sub = rm.filter(m => m.d <= d); const tab = officialSort(teamTable(sub, false), sub), i = tab.findIndex(t => t.name === name); return { d, pos: i + 1, of: tab.length, gap: tab[0] ? tab[0].pts - (tab[i]?.pts || 0) : 0 }; }).filter(x => x.pos > 0);
}
function posChart(tr) {
  if (!tr || tr.length < 2) return '<p class="muted">Te weinig speeldagen in de reguliere competitie.</p>';
  const W = 560, H = 200, L = 34, R = 10, T = 12, B = 26, n = Math.max(...tr.map(x => x.of)), X = i => L + i / (tr.length - 1) * (W - L - R), Y = p => T + (p - 1) / Math.max(1, n - 1) * (H - T - B);
  const path = tr.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(x.pos).toFixed(1)}`).join('');
  const ticks = [1, Math.ceil(n / 2), n].map(p => `<line x1="${L}" x2="${W - R}" y1="${Y(p)}" y2="${Y(p)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(p) + 4}" text-anchor="end">${p}</text>`).join('');
  return `<svg class="spark multi" viewBox="0 0 ${W} ${H}" role="img" aria-label="Positie na elke speeldag: ${tr.map(x => `${dshort(x.d)} ${x.pos}`).join(', ')}">${ticks}<path d="${path}" fill="none" stroke="var(--c1)" stroke-width="2"/>${tr.map((x, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(x.pos).toFixed(1)}" r="4" fill="var(--c1)" stroke="var(--panel)" stroke-width="1.5"><title>${dshort(x.d)}: ${x.pos}e van ${x.of} · ${x.gap ? x.gap + ' punten achter de leider' : 'leider'}</title></circle>`).join('')}<text x="${L}" y="${H - 6}">${dshort(tr[0].d)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${dshort(tr[tr.length - 1].d)}</text></svg>
    <p class="note">1 = bovenaan. Beste positie ${Math.min(...tr.map(x => x.pos))}, slechtste ${Math.max(...tr.map(x => x.pos))}. Na een speeldag kunnen ploegen een ongelijk aantal matchen gespeeld hebben (uitgestelde matchen); de afstand tot de leider staat in de tooltip.</p>`;
}
function prevSeasonChart(name, allG) {
  const seas = [...new Set(allG.map(g => g.m.s))].sort(bySeason); if (seas.length !== 1) return '';
  const cur = seas[0], prev = D.meta.seasons.map(x => x.id).filter(x => bySeason(x, cur) < 0).sort(bySeason).pop(); if (prev == null) return '';
  const pg = teamGames(name, D.matches.filter(m => m.s === prev)); if (pg.length < 2) return '';
  const cum = gs => { let s = 0; return gs.map(g => (s += g.pts)); };
  const a = cum(allG), b = cum(pg), n = Math.max(a.length, b.length);
  return `<div class="card"><h3>Punten na evenveel matchen <small>${esc(seasonName(cur))} tegenover ${esc(seasonName(prev))}</small></h3>${multiLine(Array.from({ length: n }, (_, i) => String(i + 1)), [{ name: seasonName(cur), short: ' ', color: 'var(--c1)', pts: Array.from({ length: n }, (_, i) => a[i] ?? null) }, { name: seasonName(prev), short: ' ', color: 'var(--c2)', dash: true, pts: Array.from({ length: n }, (_, i) => b[i] ?? null) }], { fmt: v => nl(v, 0) })}
    <p class="note">x = n-de match van het seizoen (alle reeksen). Het vorige seizoen kan in een andere reeks gespeeld zijn.</p></div>`;
}

// =====================================================================================================
// ---------- 2.5 competition: analytical rankings, head-to-head matrix, remaining points
const ARANK = [
  ['f3', 'Vorm: punten in de laatste 3 matchen', r => r.gs.filter(g => g.m.d <= today()).slice(-3).reduce((a, g) => a + g.pts, 0), v => v, 1],
  ['f5', 'Vorm: punten in de laatste 5 matchen', r => r.gs.filter(g => g.m.d <= today()).slice(-5).reduce((a, g) => a + g.pts, 0), v => v, 1],
  ['f10', 'Vorm: punten in de laatste 10 matchen', r => r.gs.filter(g => g.m.d <= today()).slice(-10).reduce((a, g) => a + g.pts, 0), v => v, 1],
  ['ppm', 'Punten per match', r => ratio(r.A.pts, r.A.gp), v => nl(v, 2), 1],
  ['nff', 'Punten per match zonder forfaits', r => { const s = r.gs.filter(g => g.sport); return s.length ? s.reduce((a, g) => a + g.pts, 0) / s.length : null; }, v => nl(v, 2), 1],
  ['att', 'Beste aanval (goals per match)', r => ratio(r.A.gf, r.A.sp), v => nl(v, 2), 1],
  ['def', 'Beste verdediging (tegengoals per match)', r => ratio(r.A.ga, r.A.sp), v => nl(v, 2), 0],
  ['gd', 'Doelsaldo per match', r => ratio(r.A.gf - r.A.ga, r.A.sp), v => (v > 0 ? '+' : '') + nl(v, 2), 1],
  ['pp', 'Powerplaypercentage (vanaf 2021-22)', r => r.A.ppOpp >= 10 ? r.A.ppG / r.A.ppOpp : null, v => nl(v * 100, 1) + '%', 1],
  ['pk', 'Boxplaypercentage (vanaf 2021-22)', r => r.A.pkOpp >= 10 ? 1 - r.A.pkGA / r.A.pkOpp : null, v => nl(v * 100, 1) + '%', 1],
  ['sv', 'Reddingspercentage', r => r.A.sv + r.A.gaK >= 50 ? r.A.sv / (r.A.sv + r.A.gaK) : null, v => nl(v * 100, 1) + '%', 1],
  ['sd', 'Schotensaldo per match', r => r.A.sogFn >= 3 && r.A.sogAn >= 3 ? r.A.sogF / r.A.sogFn - r.A.sogA / r.A.sogAn : null, v => (v > 0 ? '+' : '') + nl(v, 1), 1],
  ['con', 'Meest constant (kleinste spreiding van het doelsaldo)', r => { const v = r.gs.filter(g => g.sport).map(g => g.gf - g.ga); if (v.length < 4) return null; const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1)); }, v => nl(v, 2), 0],
];
function competitionCards(rm) {
  const st = sortState.arank || (sortState.arank = { k: 'f5' });
  const rows = compTeams(rm), def = ARANK.find(x => x[0] === st.k) || ARANK[1];
  const ranked = rows.map(r => ({ name: r.name, v: def[2](r), gp: r.A.gp })).filter(r => r.v != null).sort((a, b) => def[4] ? b.v - a.v : a.v - b.v);
  const s = serMap.get(rm[0].t), title = `${s?.norm || ''} · ${seasonName(rm[0].s)} · ${roundMap.get(rm[0].r)?.name || ''}`;
  const analytic = `<div class="card" id="arank"><h3>Analytische rangschikkingen <small>${esc(title)}</small></h3>${cap('Niet het officiële klassement: een rangschikking op één cijfer, binnen deze fase. Percentages enkel bij genoeg gegevens (10 powerplays, 50 schoten).')}
    <div class="tools"><label class="muted" for="arsel">Rangschik op</label><select id="arsel">${ARANK.map(x => `<option value="${x[0]}"${x[0] === def[0] ? ' selected' : ''}>${x[1]}</option>`).join('')}</select></div>
    <div class="scroll"><table class="cmpt"><thead><tr><th>#</th><th class="l">Ploeg</th><th>${esc(def[1])}</th><th>M</th></tr></thead><tbody>${ranked.map((r, i) => `<tr><td>${i + 1}</td><td class="l">${esc(r.name)}</td><td class="b">${def[3](r.v)}</td><td>${r.gp}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Te weinig gegevens.</td></tr>'}</tbody></table></div></div>`;
  // head-to-head matrix
  const names = officialSort(teamTable(rm, false), rm).map(t => t.name);
  const H = new Map(); for (const m of played(rm)) { const k = teamName(m.h) + '|' + teamName(m.a); if (!H.has(k)) H.set(k, []); H.get(k).push(m); }
  const cell = (a, b) => { const arr = [...(H.get(a + '|' + b) || []), ...(H.get(b + '|' + a) || [])].sort((x, y) => x.d - y.d); if (!arr.length) return { t: '', pts: null, arr };
    let pts = 0; const t = arr.map(m => { const s = teamName(m.h) === a ? 0 : 1, e = effScore(m), r = resFor(m, s); pts += r === 'W' ? 2 : r === 'D' ? 1 : 0; return `${s ? e.a : e.h}-${s ? e.h : e.a}`; }).join(', ');
    return { t, pts: pts / (2 * arr.length), arr }; };
  const matrix = names.length >= 2 && names.length <= 16 ? `<div class="card"><h3>Onderlinge resultaten <small>${esc(title)}</small></h3>${cap('Rij tegen kolom, uitslagen vanuit de ploeg in de rij. Groen = meeste punten voor de rij. Klik op een cel voor de laatste match.')}
    <div class="scroll" tabindex="0" role="region" aria-label="Onderlinge resultaten"><table class="hm h2h"><thead><tr><th class="l" scope="col"></th>${names.map(n => `<th scope="col" title="${esc(n)}">${esc(n.length > 14 ? n.slice(0, 13) + '…' : n)}</th>`).join('')}</tr></thead><tbody>
    ${names.map(a => `<tr><th class="l" scope="row">${esc(a)}</th>${names.map(b => { if (a === b) return '<td class="self"></td>'; const c = cell(a, b); return c.arr.length ? `<td class="h2hc${c.pts > 0.5 ? ' hi' : ''}" data-m="${c.arr[c.arr.length - 1].id}" tabindex="0" role="button" style="background:color-mix(in oklab, ${c.pts >= 0.5 ? 'var(--win)' : 'var(--loss)'} ${Math.round(Math.abs(c.pts - 0.5) * 120)}%, transparent)" title="${esc(a)} tegen ${esc(b)}: ${c.t}">${c.t}</td>` : '<td class="muted">·</td>'; }).join('')}</tr>`).join('')}</tbody></table></div></div>` : '';
  // remaining matches and maximum points (bounds on points only, ties and tiebreakers not resolved)
  const open = rm.some(m => !m.pl && !m.ff);
  let rest = '';
  if (open) {
    const tt = officialSort(teamTable(rm, false), rm), rem = new Map(names.map(n => [n, 0]));
    for (const m of rm) if (!m.pl && !m.ff) { rem.set(teamName(m.h), (rem.get(teamName(m.h)) || 0) + 1); rem.set(teamName(m.a), (rem.get(teamName(m.a)) || 0) + 1); }
    const lead = tt[0], maxOf = t => t.pts + 2 * (rem.get(t.name) || 0), othersMax = Math.max(...tt.slice(1).map(maxOf));
    rest = `<div class="card"><h3>Resterende matchen <small>${esc(title)}</small></h3>${cap('Maximaal haalbare punten als een ploeg alles wint. Enkel grenzen op punten: bij gelijke punten beslissen de tiebreakers, die hier niet berekend worden.')}
      <div class="scroll"><table class="cmpt"><thead><tr><th class="l">Ploeg</th><th>Punten</th><th>Nog te spelen</th><th>Max. punten</th><th class="l">Op punten</th></tr></thead><tbody>
      ${tt.map((t, i) => `<tr><td class="l">${esc(t.name)}</td><td>${t.pts}</td><td>${rem.get(t.name) || 0}</td><td>${maxOf(t)}</td><td class="l">${i === 0 && lead.pts > othersMax ? '<b>zeker eerste</b>' : maxOf(t) < lead.pts ? 'kan de huidige leider niet meer inhalen' : i === 0 ? 'leider' : 'kan nog eerste worden'}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  return { html: analytic + matrix + rest, bind: el => { const s1 = $('#arsel', el); if (s1) s1.onchange = e => { st.k = e.target.value; render(); };
    $$('.h2hc', el).forEach(c => { const go = () => openMatch(+c.dataset.m); c.onclick = go; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; }); } };
}

// ---------- 2.5 club evolution: teams, players, continuity (aggregated), honours and referee duty
function clubEvolution(cid, cm) {
  const mine = t => clubOfTeam(t) === cid, by = new Map();
  for (const m of played(cm)) for (const side of [0, 1]) { const t = side ? m.a : m.h; if (!mine(t)) continue;
    const o = by.get(m.s) || (by.set(m.s, { s: m.s, teams: new Set(), adult: new Set(), youth: new Set(), pl: new Set(), adultPl: new Map(), gp: 0, w: 0, d: 0, l: 0, pts: 0 }), by.get(m.s));
    const n = teamName(t); o.teams.add(n); (isYouth(m.t) ? o.youth : o.adult).add(n); o.gp++; const r = resFor(m, side); if (r === 'W') { o.w++; o.pts += 2; } else if (r === 'D') { o.d++; o.pts++; } else o.l++;
    for (const l of D.lu.get(m.id) || []) if (l[1] === t) { o.pl.add(l[2]); if (!isYouth(m.t)) { if (!o.adultPl.has(l[2])) o.adultPl.set(l[2], new Set()); o.adultPl.get(l[2]).add(n); } } }
  const seas = [...by.keys()].sort(bySeason); if (!seas.length) return '';
  const rowsH = seas.map((s, i) => { const o = by.get(s), prev = i ? by.get(seas[i - 1]) : null, ret = prev ? [...o.pl].filter(p => prev.pl.has(p)).length : null;
    return `<tr><td class="l">${esc(seasonName(s))}</td><td>${o.teams.size}</td><td>${o.adult.size} · ${o.youth.size}</td><td>${o.pl.size}</td><td>${prev && o.pl.size ? `${ret} (${nl(ret / o.pl.size * 100, 0)}%)` : '–'}</td><td>${prev ? o.pl.size - ret : '–'}</td><td>${[...o.adultPl.values()].filter(x => x.size > 1).length}</td><td>${o.gp}</td><td>${o.w}-${o.d}-${o.l}</td><td>${nl(o.pts / (2 * o.gp) * 100, 0)}%</td></tr>`; }).join('');
  // honours of all teams of the club in the selection (same rule as the team honours)
  const hon = [0, 0, 0]; for (const t of new Set(played(cm).flatMap(m => [m.h, m.a].filter(mine).map(() => m.t)))) { const e = endOfSeason(t); if (!e) continue; for (const n of new Set(played(cm.filter(m => m.t === t)).flatMap(m => [m.h, m.a].filter(mine).map(teamName)))) { const i = honourPlace(e, n); if (i >= 0) hon[i]++; } }
  const duty = cm.filter(m => m.ref && clubName(cid) && m.ref === clubName(cid)), dutyBy = new Map(); for (const m of duty) { const k = serMap.get(m.t)?.norm || '?'; dutyBy.set(k, (dutyBy.get(k) || 0) + 1); }
  return `<div class="card"><h3>Evolutie van de club</h3>${cap('Per seizoen in de selectie. Spelers = verschillende spelers in de opstellingen (volledig vanaf 2013-14). Terugkerend = speelde ook het vorige seizoen voor de club. Meerdere volwassen ploegen = spelers in minstens twee volwassen ploegen van de club in hetzelfde seizoen. Alleen aantallen, geen namen.')}
    <div class="scroll" tabindex="0" role="region" aria-label="Evolutie van de club"><table class="cmpt"><thead><tr><th class="l">Seizoen</th><th>Ploegen</th><th>Volwassen · jeugd</th><th>Spelers</th><th>Terugkerend</th><th>Nieuw</th><th>In meerdere volwassen ploegen</th><th>M</th><th>W-G-V</th><th>% punten</th></tr></thead><tbody>${rowsH}</tbody></table></div>
    <p class="note">Podiumplaatsen in de selectie: ${hon[0]}× kampioen, ${hon[1]}× tweede, ${hon[2]}× derde (officieel, of aangevuld zoals in de erelijst). ${duty.length ? `Door de federatie aangeduid om te fluiten (sinds 2022-23): ${duty.length} matchen (${[...dutyBy].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)} ${v}`).join(', ')}).` : ''}</p></div>`;
}

// ---------- 2.5 referee workload (registered refereeing; a planned appointment is not in the data)
function refWorkload(refs) {
  const rows = refs.filter(r => r.m >= 1).map(r => { const months = new Map(), days = new Map(), wk = new Set(), clubs = new Set(), teams = new Set();
    for (const m of r.ms) { const k = String(m.d).slice(0, 6); months.set(k, (months.get(k) || 0) + 1); days.set(m.d, (days.get(m.d) || 0) + 1);
      const dt = new Date(String(m.d).replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3T12:00:00')), monday = new Date(dt); monday.setDate(dt.getDate() - ((dt.getDay() + 6) % 7)); wk.add(monday.toISOString().slice(0, 10));
      for (const t of [m.h, m.a]) { teams.add(teamName(t)); const c = clubOfTeam(t); if (c) clubs.add(c); } }
    return { id: r.id, name: r.name, m: r.m, maxMonth: Math.max(...months.values()), weeks: wk.size, maxDay: Math.max(...days.values()), clubs: clubs.size, teams: teams.size, partners: r.partners ? r.partners.size : 0 }; });
  const tot = rows.reduce((a, r) => a + r.m, 0), sorted = [...rows].sort((a, b) => b.m - a.m), top = Math.max(1, Math.round(rows.length / 10)), topShare = tot ? sorted.slice(0, top).reduce((a, r) => a + r.m, 0) / tot : 0;
  const t = table('refload', [
    { k: 'name', h: 'Scheidsrechter', l: true, asc: true }, { k: 'm', h: 'M', title: 'Gefloten matchen (geregistreerd)' }, { k: 'weeks', h: 'Actieve weekends' }, { k: 'maxDay', h: 'Max. per dag' },
    { k: 'maxMonth', h: 'Max. per maand' }, { k: 'clubs', h: 'Clubs' }, { k: 'teams', h: 'Ploegen' }, { k: 'partners', h: 'Partners' },
  ], rows, { key: 'm', limit: 40, click: r => { refId = r.id; render(); } });
  return { html: `<div class="card"><h3>Werkbelasting</h3>${cap(`Geregistreerde arbitrage, geen planning. De ${top} meest actieve scheidsrechters (10%) floten ${nl(topShare * 100, 0)}% van alle toewijzingen in de selectie. Een match met twee scheidsrechters telt voor elk van beiden één keer.`)}${t.html}</div>`, bind: t.bind };
}

// ---------- 2.5 records within the data (sporting records: forfeits excluded)
function extraRecords(pm) {
  const rows = compTeams(pm), out = [];
  const byTS = new Map(); for (const r of rows) for (const g of r.gs) { const k = r.name + '|' + g.m.s; if (!byTS.has(k)) byTS.set(k, { name: r.name, s: g.m.s, gs: [] }); byTS.get(k).gs.push(g); }
  const seasons = [...byTS.values()].filter(x => x.gs.filter(g => g.sport).length >= 8).map(x => ({ ...x, A: aggGames(x.gs) }));
  const best = (arr, f, hi = true) => arr.filter(x => f(x) != null).sort((a, b) => hi ? f(b) - f(a) : f(a) - f(b))[0];
  const all = rows.flatMap(r => r.gs.filter(g => g.sport && g.secs));
  const cb = best(all.filter(g => g.res === 'W'), g => g.maxDef), bl = best(all.filter(g => g.res === 'L'), g => g.maxLead);
  const runs = all.map(g => { let r = 0, b = 0; for (const x of g.goalsT || []) { r = x.mine ? r + 1 : 0; b = Math.max(b, r); } return { g, b }; }), rn = best(runs, x => x.b);
  const pts = best(seasons, x => x.A.pts / (2 * x.A.gp)), gfS = best(seasons, x => x.A.gf), gaS = best(seasons, x => x.A.ga / x.A.sp, false);
  const stretch = k => { let b = null; for (const r of rows) { const s = r.gs.filter(g => g.sport); for (let i = 0; i + k <= s.length; i++) { const p = s.slice(i, i + k).reduce((a, g) => a + g.pts, 0); if (!b || p > b.p) b = { p, name: r.name, g: s[i + k - 1] }; } } return b; };
  const s5 = stretch(5), s10 = stretch(10);
  const m = g => g ? `${dstr(g.m.d)} · ${esc(teamName(g.m.h))} – ${esc(teamName(g.m.a))}` : '';
  if (cb) out.push(['Grootste comeback (zege na achterstand)', `${cb.maxDef} goals achter`, `${esc(teamName(cb.team))} · ${m(cb)}`]);
  if (bl) out.push(['Grootste weggegeven voorsprong (verlies)', `${bl.maxLead} goals voor`, `${esc(teamName(bl.team))} · ${m(bl)}`]);
  if (rn) out.push(['Langste reeks goals op rij in één match', rn.b, `${esc(teamName(rn.g.team))} · ${m(rn.g)}`]);
  if (pts) out.push(['Hoogste % punten in een seizoen (min. 8 M)', nl(pts.A.pts / (2 * pts.A.gp) * 100, 0) + '%', `${esc(pts.name)} · ${esc(seasonName(pts.s))}`]);
  if (gfS) out.push(['Meeste goals in een seizoen', gfS.A.gf, `${esc(gfS.name)} · ${esc(seasonName(gfS.s))}`]);
  if (gaS) out.push(['Minste tegengoals per match in een seizoen (min. 8 M)', nl(gaS.A.ga / gaS.A.sp, 2), `${esc(gaS.name)} · ${esc(seasonName(gaS.s))}`]);
  if (s5) out.push(['Beste reeks van 5 matchen', `${s5.p}/10 punten`, `${esc(s5.name)} · tot ${dstr(s5.g.m.d)}`]);
  if (s10) out.push(['Beste reeks van 10 matchen', `${s10.p}/20 punten`, `${esc(s10.name)} · tot ${dstr(s10.g.m.d)}`]);
  return out.length ? `<div class="card"><h3>Meer records</h3>${cap('Records binnen de beschikbare databank en de selectie (geen absolute Belgische records: oudere seizoenen zijn onvolledig). Forfaits tellen niet mee; comebacks en reeksen binnen een match vanaf 2013-14.')}<div class="rec">${out.map(([l, v, c]) => `<div><span class="muted">${l}</span><b>${v}</b><span class="muted">${c}</span></div>`).join('')}</div></div>` : '';
}

// ---------- test hook (used by the automated tests; harmless for visitors)
window.__fb = { D, F, structNote, openMatch: id => openMatch(id), refStats: ms => refStats(ms), niveauOf, officialSort, filtered, played, teamTable, playerStats, teamEventStats, coverage, stateStats, timeline, seasonRows, clubOfTeam, flowRows: ms => flowTable(ms).rows, endOfSeason, prizes, nextMove, knockout, seasonName, teamName, csvSafe, penTotals, penEvo, penCat, shotsOnGoal, strength, strengthCheck, teamGame, teamGames, aggGames, compTeams, compAvg, rankOf, TM, evoSeries, EVO, dashState, cmpState, fieldRule, serMap, dshortY, flowAgg, snapshot, matchSheet, posTrack, competitionCards, extraRecords, refWorkload, blocksOf, ST_FROM_YEAR, onFilter: () => onFilter(), render: () => render() };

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
    syncDates(); syncDatesFn = syncDates; globalSearch();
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
