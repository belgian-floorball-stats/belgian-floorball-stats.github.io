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
const toInt = iso => iso ? +iso.replace(/-/g, '') : 0;
const toIso = n => { const s = String(n); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`; };
const today = () => { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('fbstats.' + k)) ?? d; } catch { return d; } },
                set(k, v) { try { localStorage.setItem('fbstats.' + k, JSON.stringify(v)); } catch {} } };

// ---------- state
const D = { cov: new Map(), penSeason: new Set(), meta: null, matches: [], players: {}, seasonData: {}, ev: new Map(), lu: new Map(), loaded: new Set() };
const F = { seasons: new Set(), series: new Set(), teams: new Set(), fases: new Set(), from: 0, to: 0, ffField: false, rel: false };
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
function matchOk(m, { team = true } = {}) {
  if (F.seasons.size && !F.seasons.has(m.s)) return false;
  if (F.fases.size && !F.fases.has(m.fase)) return false;
  if (!seriesOk(m)) return false;
  if (F.from && m.d < F.from) return false;
  if (F.to && m.d > F.to) return false;
  if (team && F.teams.size && !teamOk(m.h) && !teamOk(m.a)) return false;
  return true;
}
const played = arr => arr.filter(m => m.pl && m.hs != null);
function filtered(opts) { return D.matches.filter(m => matchOk(m, opts)); }

// ---------- stats engines
function teamTable(ms, onlyFilteredTeams = true) {
  const T = new Map();
  const g = (id) => { const k = teamName(id); if (!T.has(k)) T.set(k, { name: k, ids: new Set(), gp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [], per: [0, 0, 0, 0], pga: [0, 0, 0, 0], seasons: new Set() }); const o = T.get(k); o.ids.add(id); return o; };
  for (const m of played(ms)) {
    // forfeits count as 0-5 (both teams 0-0 and a loss when both forfeit), like the official standings
    const useFf = m.ff && !(F.ffField && ffKind(m) === 'odd');
    const [eh, ea] = useFf ? FF_SCORE[m.ff] : [m.hs, m.as];
    for (const [me, op, f, a, side] of [[m.h, m.a, eh, ea, 0], [m.a, m.h, ea, eh, 1]]) {
      if (onlyFilteredTeams && !teamOk(me)) continue;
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
function coverage(ms) {
  const pm = played(ms); const c = { n: pm.length, legacy: 0, ev: 0, lu: 0, sv: 0, pen: 0, firstSv: null, firstPen: null };
  for (const m of pm) { if (hasEv(m.id) && (D.meta.seasons.find(x => x.id === m.s)?.y || 9999) < 2013) c.legacy++; if (hasEv(m.id)) c.ev++; if (hasLu(m.id)) c.lu++; if (hasSv(m.id)) c.sv++; if (D.penSeason.has(m.s)) c.pen++; }
  const ys = [...D.loaded].sort((a, b) => (D.meta.seasons.find(x => x.id === a)?.y || 0) - (D.meta.seasons.find(x => x.id === b)?.y || 0));
  c.firstPen = ys.find(s => D.penSeason.has(s));
  return c;
}
const FIRST_SV = '2020-21', FIRST_SV_FULL = '2022-23';
function covNote(ms, what) {
  const c = coverage(ms); if (!c.n) { const st = structNote(ms); return st.length ? `<div class="cov info" role="note"><b>Opbouw van de competitie</b><ul>${st.map(x => `<li>${x}</li>`).join('')}</ul></div>` : ''; }
  const p = (a) => `${a} van de ${c.n} gespeelde matchen (${pct(a, c.n)})`;
  const out = [];
  if (what.includes('sv') && c.sv < c.n) out.push(c.sv ? `Reddingen zijn maar bijgehouden in ${p(c.sv)}: pas vanaf ${FIRST_SV} en volledig vanaf ${FIRST_SV_FULL}. Keeperstatistieken (schoten, reddingen, %, tegengoals) zijn enkel over die matchen berekend.` : `In deze selectie zijn geen reddingen bijgehouden; dat gebeurt pas vanaf ${FIRST_SV} en volledig vanaf ${FIRST_SV_FULL}.`);
  if (what.includes('pen') && c.pen < c.n) out.push(c.pen ? `Straffen staan pas in de matchverslagen vanaf ${esc(seasonName(c.firstPen))}. In deze selectie geldt dat voor ${p(c.pen)}; strafcijfers en powerplay/boxplay tellen alleen die matchen.` : `Voor de gekozen seizoenen zijn geen straffen bijgehouden (dat gebeurt pas vanaf ${esc(seasonName(c.firstPen))}).`);
  if (what.includes('ev') && c.legacy) out.push(`${p(c.legacy)} komen uit seizoenen vóór 2013-14. Die oude verslagen hebben geen tijdstippen, codes (PP, SH) of keepers, en niet bij elke speler de ploeg: die is afgeleid uit de matchen die hij speelde. Een klein deel van die goals blijft zonder ploeg en telt dan niet mee bij een ploegfilter.`);
  if (what.includes('ev') && c.ev < c.n) out.push(`${c.n - c.ev} van de ${c.n} matchen hebben geen matchverslag. Daar komen goals en assists uit de opstelling${c.n - c.lu ? ` (${c.n - c.lu} matchen hebben ook die niet)` : ''}; tijdstippen, PPG, SHG en beslissende goals ontbreken er.`);
  const st = structNote(played(ms).length ? played(ms) : ms);
  return (out.length ? `<div class="cov" role="note"><b>Let op: onvolledige data in deze selectie</b><ul>${out.map(x => `<li>${x}</li>`).join('')}</ul></div>` : '')
    + (st.length ? `<div class="cov info" role="note"><b>Opbouw van de competitie</b><ul>${st.map(x => `<li>${x}</li>`).join('')}</ul></div>` : '');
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
const faseName = f => (D.meta.fases || FASE_FALLBACK)[f] || FASE_FALLBACK[f] || f;
const faseLabel = m => m.fase === 'regulier' ? '' : faseName(m.fase).replace(/ \(.*\)$/, '') + (m.groep ? ' ' + m.groep : '');
// youth categories were renamed in 2012-13: U12/U15/U18 became U13/U16/U19
const YOUTH_OLD = { U12: 'U13', U15: 'U16', U18: 'U19' };
function structNote(ms) {
  const out = [];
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
function table(id, cols, rows, { key, dir = -1, click, limit = 100, stack = true } = {}) {
  const st = sortState[id] || (sortState[id] = { key: key || cols.find(c => c.sort)?.k, dir });
  const col = cols.find(c => c.k === st.key);
  if (col) rows = [...rows].sort((a, b) => { const va = col.v ? col.v(a) : a[col.k], vb = col.v ? col.v(b) : b[col.k]; if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1; const c = typeof va === 'string' ? va.localeCompare(vb, 'nl') : va - vb; return c * st.dir; });
  const page = st.page || 0; const tot = rows.length; const shown = rows.slice(page * limit, page * limit + limit);
  const head = cols.map(c => `<th class="${c.l ? 'l' : ''} ${st.key === c.k ? 'sorted' + (st.dir === 1 ? ' asc' : '') : ''}" ${c.sort !== false ? `data-k="${c.k}" tabindex="0" role="columnheader" aria-sort="${st.key === c.k ? (st.dir === 1 ? 'ascending' : 'descending') : 'none'}"` : ''} title="${esc(c.title || '')}">${esc(c.h)}</th>`).join('');
  const body = shown.map((r, i) => `<tr ${click ? `class="click" tabindex="0" data-i="${page * limit + i}"` : ''}>${cols.map(c => `<td class="${c.l ? 'l' : ''} ${c.b ? 'b' : ''}">${c.f ? c.f(r, page * limit + i) : esc(r[c.k])}</td>`).join('')}</tr>`).join('');
  const pages = Math.ceil(tot / limit);
  const pager = pages > 1 ? `<div class="pager"><button class="btn" data-pg="-1" ${page ? '' : 'disabled'}>Vorige</button><span class="muted">${page * limit + 1}–${Math.min(tot, (page + 1) * limit)} van ${tot}</span><button class="btn" data-pg="1" ${page < pages - 1 ? '' : 'disabled'}>Volgende</button></div>` : '';
  const html = `<div class="scroll"><table class="${stack ? 'stack' : ''}" id="t-${id}"><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}" class="l muted">Geen gegevens voor deze selectie.</td></tr>`}</tbody></table></div>${pager}`;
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
  for (const m of D.matches) { if (F.seasons.size && !F.seasons.has(m.s)) continue; const n = serMap.get(m.t)?.norm; if (n) cnt.set(n, (cnt.get(n) || 0) + 1); }
  const order = ['Adults D1', 'Adults D2', 'Adults D3', 'Adults D3 West', 'Adults D4', 'Women', 'Cup', 'U19', 'U18', 'U16', 'U15', 'U13', 'U12', 'U10'];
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
  W.series.summary(); W.team.summary(); W.fase.summary();
  store.set('f', { seasons: [...F.seasons], series: [...F.series], teams: [...F.teams], fases: [...F.fases], from: F.from, to: F.to, ffField: F.ffField, rel: F.rel });
  chips(); render();
}
function chips() {
  const c = [];
  c.push(F.seasons.size ? [...F.seasons].map(seasonName).sort().join(', ') : 'Alle seizoenen');
  c.push(F.series.size ? [...F.series].join(', ') : 'alle reeksen');
  if (F.fases.size) c.push([...F.fases].map(faseName).join(', '));
  if (F.teams.size) c.push([...F.teams].join(', '));
  if (F.from || F.to) c.push(`${F.from ? dstr(F.from) : '…'} – ${F.to ? dstr(F.to) : '…'}`);
  $('#chips').textContent = 'Selectie: ' + c.join(' · ');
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
  const sTab = table('seizoenen', [
    { k: 'season', h: 'Seizoen', l: true, v: r => seasonYear(r.s) },
    { k: 'n', h: 'M' }, { k: 'nt', h: 'Ploegen' }, { k: 'np', h: 'Spelers' },
    { k: 'gpm', h: 'Goals/M', f: r => nl(r.gpm, 1) },
    { k: 'close', h: 'Nipt', v: r => r.nf ? r.close / r.nf : null, f: r => pct(r.close, r.nf) },
    { k: 'big', h: 'Ruim', v: r => r.nf ? r.big / r.nf : null, f: r => pct(r.big, r.nf) },
    { k: 'ff', h: 'Forfaits' },
    { k: 'rep', h: 'Verslag', v: r => r.nf ? r.rep / r.nf : null, f: r => pct(r.rep, r.nf) },
    { k: 'ppm', h: 'Straffen/M', v: r => r.penm ? r.pen / r.penm : null, f: r => r.penm ? nl(r.pen / r.penm, 1) : '–' },
    { k: 'pp', h: 'PP %', v: r => r.bench ? r.ppg / r.bench : null, f: r => pct(r.ppg, r.bench) },
  ], seasonRows(filtered({ team: false })), { key: 'season', limit: 40, stack: false });
  el.innerHTML = covNote(ms, ['pen', 'ev']) + `<div class="tools">${relToggle()}</div>
  <div class="kpis">
    <div class="kpi"><div class="num">${pm.length}</div><div class="l">gespeelde matchen${ms.length > pm.length ? ` · ${ms.length - pm.length} nog te spelen` : ''}</div></div>
    <div class="kpi"><div class="num">${goals}</div><div class="l">doelpunten · ${nl(pm.length ? goals / pm.length : 0)} per match</div></div>
    <div class="kpi"><div class="num">${pen}</div><div class="l">straffen · ${nl(penm ? pen / penm : 0)} per match met strafregistratie</div></div>
    <div class="kpi"><div class="num">${pct(pp, drawn)}</div><div class="l">powerplay-rendement (${pp}/${drawn})</div></div>
    <div class="kpi"><div class="num">${tt.length}</div><div class="l">ploegen in selectie</div></div>
  </div>
  <div class="grid2">
    <div class="card"><h3>Topschutters <small>${F.rel ? 'punten per match, min. 5 matchen' : 'goals + assists'}</small></h3>${cap(F.rel ? 'De 10 spelers met de meeste punten (goal of assist) per gespeelde match.' : 'De 10 spelers met de meeste punten (goals + assists) in de selectie.')}${F.rel ? bars(ps.map(p => ({ n: `${p.name} (${p.team})`, v: p.g / p.gp, v2: p.a / p.gp, p })), { fmt: (v, i) => `${nl(i.p.ppm, 2)}/M (${i.p.pts} in ${i.p.gp})` }) : bars(ps.map(p => ({ n: `${p.name} (${p.team})`, v: p.g, v2: p.a, p })), { fmt: (v, i) => `${i.p.g}+${i.p.a}=${i.p.pts}` })}<p class="note">Donker = goals, licht = assists. Wissel tussen totalen en per match bij Spelers of Ploegen.</p></div>
    <div class="card"><h3>Ploegen <small>${F.rel ? 'punten per match' : 'punten in selectie'}</small></h3>${cap('Punten (2 per winst, 1 per gelijkspel). Onder de naam: gespeelde matchen en in hoeveel seizoenen van de selectie de ploeg meedeed.')}${F.rel ? bars([...tt].sort((x, y) => (y.pts / y.gp) - (x.pts / x.gp)).map(t => ({ n: t.name, v: t.pts / t.gp, t, sub: ctx(t.gp, t.seasons.size, nSel) })), { max: 2, fmt: v => `${nl(v, 2)}/M` }) : bars(tt.map(t => ({ n: t.name, v: t.pts, t, sub: ctx(t.gp, t.seasons.size, nSel) })), { fmt: (v, i) => `${v} pnt · ${i.t.gf}-${i.t.ga}` })}</div>
    <div class="card"><h3>Wanneer vallen de goals? <small>${evm} matchen met tijdstippen</small></h3>${cap('Aantal doelpunten per blok van 5 minuten in elke periode (bv. 2.10 = 10e tot 15e minuut van de 2e periode).')}${evm ? hist([0, 1, 2].map(p => ({ label: `${p + 1}e periode`, cells: buck[p].map((v, i) => ({ l: i < 3 ? `${p + 1}.${i * 5}` : `${p + 1}.15+`, v })) }))) + `<p class="note">Per periode van 0 tot 5, 5 tot 10, 10 tot 15 en vanaf 15 minuten. Per periode: ${per.slice(0, 3).map((v, i) => `${i + 1}e ${v}`).join(' · ')}${per[3] ? ` · verlenging ${per[3]}` : ''}.</p>` : '<p class="muted">Geen matchverslagen in deze selectie.</p>'}</div>
    <div class="card"><h3>Grootste uitslagen</h3>${cap('De matchen met het grootste doelpuntenverschil. Klik voor het verslag.')}${big.map(m => matchRow(m)).join('') || '<p class="muted">Geen matchen.</p>'}</div>
    ${upcoming.length ? `<div class="card"><h3>Volgende matchen</h3>${cap('De eerstvolgende geplande matchen in de selectie.')}${upcoming.map(m => matchRow(m)).join('')}</div>` : ''}
  </div>
  <div class="card"><h3>Competitie per seizoen</h3>${cap('Kerncijfers per seizoen voor de gekozen reeksen (de ploegfilter geldt hier niet): hoe spannend de matchen waren, hoeveel spelers meededen en hoe volledig de verslagen zijn.')}${sTab.html}<p class="note">Nipt = eindscore met hoogstens 1 goal verschil; ruim = 5 of meer. Forfaits tellen niet mee voor goals en marges. Spelers = verschillende spelers in opstellingen of verslagen. Verslag = matchen met een matchverslag. PP % = powerplaygoals per 2- of 5-minutenstraf.</p></div>`;
  sTab.bind(el); bindMatchRows(el); bindRel(el);
};

function seasonRows(ms) {
  const S = new Map();
  for (const m of ms) {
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
  for (const o of S.values()) { o.nt = o.teams.size; o.np = o.pl.size; o.gpm = o.nf ? o.goals / o.nf : null; }
  return [...S.values()];
}

function matchRow(m, extra = '') {
  const s = serMap.get(m.t);
  const hw = m.pl && m.hs > m.as, aw = m.pl && m.as > m.hs;
  return `<div class="mrow" tabindex="0" data-m="${m.id}"><span class="muted">${dshort(m.d)} ${esc(m.tm)}</span><span class="h ${hw ? 'w' : ''}">${esc(teamName(m.h))}</span><span class="sc">${m.pl && m.hs != null ? `${m.hs}-${m.as}` : '–'}</span><span class="${aw ? 'w' : ''}">${esc(teamName(m.a))}</span><span class="meta">${esc(s?.norm || '')} · ${esc(seasonName(m.s))}${m.day ? ` · speeldag ${m.day}` : ''}${faseLabel(m) ? ` · <span class="tag">${esc(faseLabel(m))}</span>` : ''}${ffKind(m) === 'odd' ? ` · <span class="tag warn" title="De federatie rekent deze match als forfait (${esc(ffWho(m))}), maar de site toont de gespeelde score. Mogelijk wordt dit nog aangepast.">forfait? ⚠</span>` : m.ff ? ' · forfait' : ''}${m.per && (m.per[4] || m.per[9]) ? ' · strafslagen' : m.per && (m.per[3] || m.per[8]) ? ' · verlenging' : ''}${extra ? ' · ' + extra : ''}</span></div>`;
}
function bindMatchRows(el) { $$('.mrow', el).forEach(r => { const go = () => openMatch(+r.dataset.m); r.onclick = go; r.onkeydown = e => { if (e.key === 'Enter') go(); }; }); }

V.klassement = async (el) => {
  const ms = filtered({ team: false });
  const byRound = new Map();
  for (const m of ms) { if (!byRound.has(m.r)) byRound.set(m.r, []); byRound.get(m.r).push(m); }
  const rounds = [...byRound.keys()].sort((a, b) => { const ra = byRound.get(a)[0], rb = byRound.get(b)[0]; return rb.s - ra.s || order(serMap.get(ra.t)?.norm) - order(serMap.get(rb.t)?.norm) || a - b; });
  function order(n) { return ['Adults D1', 'Adults D2', 'Adults D3', 'Adults D3 West', 'Adults D4', 'Women', 'Cup', 'U19', 'U18', 'U16', 'U15', 'U13', 'U12', 'U10'].indexOf(n) + 1 || 99; }
  if (!rounds.length) { el.innerHTML = '<div class="empty">Geen matchen in deze selectie.</div>'; return; }
  const parts = []; const tables = [];
  rounds.slice(0, 40).forEach((rid, i) => {
    const rm = byRound.get(rid); const s = serMap.get(rm[0].t); const r = roundMap.get(rid);
    const tt = teamTable(rm, false).sort(rankSort);
    tt.forEach((t, j) => t.pos = j + 1);
    const hl = n => F.teams.size && F.teams.has(n);
    const t = table('kl' + rid, [
      { k: 'pos', h: '#', sort: false },
      { k: 'name', h: 'Ploeg', l: true, f: r => `<span style="${hl(r.name) ? 'font-weight:700;color:var(--brand2)' : ''}">${esc(r.name)}</span>`, sort: false },
      { k: 'gp', h: 'M', sort: false }, { k: 'w', h: 'W', sort: false }, { k: 'd', h: 'G', sort: false }, { k: 'l', h: 'V', sort: false },
      { k: 'gf', h: 'Voor', sort: false }, { k: 'ga', h: 'Tegen', sort: false }, { k: 'gd', h: '+/-', f: r => (r.gf - r.ga > 0 ? '+' : '') + (r.gf - r.ga), sort: false },
      { k: 'pts', h: 'Pnt', b: true, sort: false },
      { k: 'form', h: 'Vorm', f: r => r.form.slice(-5).map(x => resPill(x.res)).join(' '), sort: false },
    ], tt, { limit: 50, stack: false });
    tables.push(t);
    const odd = rm.filter(m => ffKind(m) === 'odd');
    const oddNote = odd.length ? `<div class="ffnote">⚠ ${odd.length === 1 ? 'Deze reeks bevat een forfait' : `Deze reeks bevat ${odd.length} forfaits`} waarbij de site een gespeelde score toont. ${F.ffField ? 'Hier geteld met de <b>gespeelde score</b>.' : 'Hier geteld als <b>forfait</b>, zoals in het officiële klassement.'}<ul>${odd.map(m => `<li><a href="#klassement" data-m="${m.id}">${dstr(m.d)} ${esc(teamName(m.h))} – ${esc(teamName(m.a))}: ${m.hs}-${m.as}</a>, forfait ${esc(ffWho(m))} <span class="muted">(<code>${ffField(m)}</code>)</span></li>`).join('')}</ul></div>` : '';
    const left = rm.filter(m => !m.pl && m.d >= today()).length, nores = rm.filter(m => !m.pl && m.d < today()).length;
    parts.push(`<div class="card"><h3>${esc(s?.norm || '')} · ${esc(seasonName(rm[0].s))}${r && r.name && r.name !== s?.name ? ` <small>${esc(r.name)}</small>` : ''}${rm[0].fase !== 'regulier' ? ` <span class="tag">${esc(faseName(rm[0].fase))}</span>` : ''} <small>${played(rm).length} gespeeld${left ? `, ${left} te spelen` : ''}${nores ? `, ${nores} zonder uitslag` : ''}</small></h3>${t.html}${oddNote}</div>`);
  });
  const nOdd = ms.filter(m => ffKind(m) === 'odd').length;
  const ffTool = nOdd ? `<div class="tools"><label class="muted" for="ffmode">Forfaits met gespeelde score (${nOdd})</label><select id="ffmode"><option value="fed">tellen als forfait (zoals federatie)</option><option value="veld">tellen met gespeelde score</option></select></div>` : '';
  el.innerHTML = ffTool + (F.from || F.to ? '<p class="note" style="margin-bottom:12px">Klassement berekend over de gekozen periode, niet het officiële eindklassement.</p>' : '') + parts.join('') + (rounds.length > 40 ? `<p class="muted">Eerste 40 van ${rounds.length} klassementen getoond; verfijn met seizoen of reeks.</p>` : '');
  tables.forEach(t => t.bind(el));
  if ($('#ffmode')) { $('#ffmode').value = F.ffField ? 'veld' : 'fed'; $('#ffmode').onchange = e => { F.ffField = e.target.value === 'veld'; onFilter(); }; }
  $$('.ffnote a[data-m]', el).forEach(a => a.onclick = e => { e.preventDefault(); openMatch(+a.dataset.m); });
};

V.matchen = async (el) => {
  const ms = filtered().sort((a, b) => b.d - a.d || b.tm.localeCompare(a.tm));
  const st = sortState.matchen || (sortState.matchen = { page: 0, q: '', only: 'all' });
  const q = st.q.toLowerCase();
  const list = ms.filter(m => (st.only === 'all' || (st.only === 'played' ? m.pl : !m.pl)) && (!q || teamName(m.h).toLowerCase().includes(q) || teamName(m.a).toLowerCase().includes(q)));
  const per = 60, pages = Math.ceil(list.length / per); st.page = Math.min(st.page, Math.max(0, pages - 1));
  const shown = list.slice(st.page * per, st.page * per + per);
  el.innerHTML = `<div class="tools"><input type="search" id="mq" placeholder="Zoek ploeg…" value="${esc(st.q)}" aria-label="Zoek ploeg"><select id="monly" aria-label="Status"><option value="all">Alle matchen</option><option value="played">Gespeeld</option><option value="next">Nog te spelen</option></select><span class="muted">${list.length} matchen</span></div>
  <div class="card" style="padding:4px 8px">${shown.map(matchRow).join('') || '<div class="empty">Geen matchen.</div>'}</div>
  ${pages > 1 ? `<div class="pager"><button class="btn" id="mp" ${st.page ? '' : 'disabled'}>Vorige</button><span class="muted">pagina ${st.page + 1} van ${pages}</span><button class="btn" id="mn" ${st.page < pages - 1 ? '' : 'disabled'}>Volgende</button></div>` : ''}`;
  $('#monly').value = st.only;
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
    { k: 'ppp', h: 'PP %', title: 'Powerplaygoals per straf van de tegenstander', f: r => r.ppp == null ? '–' : nl(r.ppp * 100, 0) + '%' },
    { k: 'pkp', h: 'BP %', title: 'Boxplay: eigen straffen zonder tegengoal', f: r => r.pkp == null ? '–' : nl(r.pkp * 100, 0) + '%' },
    { k: 'shg', h: 'SHG', title: 'Goals in ondertal', rel: 'pm' },
    { k: 'pim', h: 'Strafmin.', asc: true, rel: 'pm' }, { k: 'svp', h: 'Redd. %', f: r => r.svp == null ? '–' : nl(r.svp * 100, 1) + '%' },
    { k: 'sapm', h: 'Schoten tegen/M', asc: true, f: r => r.sapm == null ? '–' : nl(r.sapm, 1) },
  ]);
  const t = table('ploegen' + (F.rel ? 'R' : ''), cols, tt, { key: F.rel ? 'ppm' : 'pts', click: r => { F.teams.clear(); F.teams.add(r.name); W.team.summary(); onFilter(); } });
  const per = tt.filter(x => x.gf).sort((a, b) => F.rel ? (b.gf / b.gp) - (a.gf / a.gp) : b.gf - a.gf); const nSel = selSeasons(ms);
  const nSeas = new Set(played(ms).map(m => m.s)).size;
  const uneven = nSeas > 1 && tt.some(x => x.nseas < nSeas);
  el.innerHTML = covNote(ms, ['pen', 'sv']) + `<div class="tools">${relToggle()}<button class="btn" id="cp">Kopieer als CSV</button><span class="muted">Klik op een ploeg om de hele pagina op die ploeg te filteren.</span></div>${uneven && !F.rel ? '<p class="note" style="margin:-4px 0 10px">Niet alle ploegen speelden elk seizoen van deze selectie (zie Seiz.). Kies "Per match" om eerlijk te vergelijken.</p>' : ''}<div class="card">${t.html}${REL_NOTE}</div>
  <div class="grid2"><div class="card"><h3>Goals per periode <small>voor (donker) en tegen (licht)${F.rel ? ', per match' : ''}</small></h3>${cap('Gescoorde (donker) en tegendoelpunten (licht) per ploeg; rechts de goals voor per periode.')}${bars(per.map(x => { const d = F.rel ? x.gp : 1; return { n: x.name, v: (x.per[0] + x.per[1] + x.per[2]) / d, v2: (x.pga[0] + x.pga[1] + x.pga[2]) / d, x, d, sub: ctx(x.gp, x.nseas, nSel) }; }), { fmt: (v, i) => [0, 1, 2].map(k => `${k + 1}e ${F.rel ? nl(i.x.per[k] / i.d, 2) : i.x.per[k]}`).join(' · ') })}</div>
  <div class="card"><h3>Strafminuten${F.rel ? ' per match' : ''}</h3>${cap('Strafminuten per ploeg, enkel uit matchen met strafregistratie (vanaf 2013-14).')}${bars([...tt].filter(x => x.evm).map(x => ({ n: x.name, v: F.rel ? x.pim / x.evm : x.pim, sub: ctx(x.evm, x.pseas, selSeasons(ms, true)) })).sort((a, b) => b.v - a.v), { fmt: v => F.rel ? nl(v, 1) : v })}</div></div>`;
  const fl = flowTable(ms); const hh = h2hBlock(ms);
  el.insertAdjacentHTML('beforeend', `<div class="card"><h3>Wedstrijdverloop</h3>${cap('Hoe ploegen omgaan met voorsprong en achterstand: wie scoort eerst, wat levert dat op, en wat gebeurt er in de slotfase en in nipte matchen.')}${fl.html}<p class="note">1e goal = matchen waarin de ploeg de eerste goal maakte (enkel matchen met tijdstippen). W na 1e = winstpercentage in die matchen. Pnt na 0-1 = punten per match nadat de tegenstander eerst scoorde (2 = altijd gewonnen). Na 2 per. = stand na twee periodes: winst % bij voorsprong, punten per match bij achterstand. Nipt = eindscore met hoogstens 1 goal verschil (W-G-V). Slot = goals voor en tegen in de laatste 5 minuten van de 3e periode. Getal tussen haakjes = aantal matchen.</p></div>${hh.html}`);
  t.bind(el); fl.bind(el); hh.bind(el); bindRel(el); $('#cp').onclick = () => copyCsv(cols, tt).then(() => $('#cp').textContent = 'Gekopieerd', () => $('#cp').textContent = 'Kopiëren mislukt');
};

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
      if (!posCache.has(rid)) posCache.set(rid, teamTable(D.matches.filter(m => m.r === rid), false).sort(rankSort));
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
    { k: 'pp', h: 'PP %', title: 'Powerplaygoals per 2- of 5-minutenstraf', v: r => r.bench ? r.ppg / r.bench : null, f: r => pct(r.ppg, r.bench) },
  ], [...S.values()], { key: 'season', limit: 40, stack: false });
  el.innerHTML = covNote(all, ['pen']) + `<div class="kpis">
    <div class="kpi"><div class="num">${nl(n / ms.length, 2)}</div><div class="l">straffen per match (${ms.length} matchen)</div></div>
    <div class="kpi"><div class="num">${pct(zero, ms.length)}</div><div class="l">matchen zonder straf</div></div>
    <div class="kpi"><div class="num">${pct(home, n)}</div><div class="l">van de straffen voor de thuisploeg</div></div>
    <div class="kpi"><div class="num">${pct(heavy, n)}</div><div class="l">zwaarder dan 2 minuten</div></div>
    <div class="kpi"><div class="num">${pct(ppg, bench)}</div><div class="l">powerplay-rendement</div></div>
  </div>
  <div class="grid2">
    <div class="card"><h3>Straffen per match, per seizoen</h3>${cap('Gemiddeld aantal straffen per match: donker voor de thuisploeg, licht voor de uitploeg. Onder het seizoen: aantal matchen en de IFF-spelregeleditie.')}${bars(seasonsAsc.map(s => { const o = S.get(s); return { n: seasonName(s), v: o.h / o.m, v2: o.a / o.m, o, sub: `${o.m} M · editie ${editionFor(o.d)?.editie || '?'}` }; }), { fmt: (v, i) => `${nl(i.o.n / i.o.m, 2)} · ${pct(i.o.h, i.o.n)} thuis`, top: 99 })}</div>
    <div class="card"><h3>Straffen naar stand</h3>${cap(`Straffen per 60 minuten speeltijd, naargelang de ploeg voor of achter stond op het moment van de straf${F.teams.size ? ' (enkel straffen van de gekozen ploeg)' : ''}.`)}${st.n ? bars(STATES.map((l, i) => ({ n: l, v: st.time[i] ? st.pen[i] / (st.time[i] / 3600) : 0, sub: `${st.pen[i]} straffen · ${nl(st.time[i] / 3600, 0)} u` })), { fmt: v => nl(v, 2) + '/60′' }) + `<p class="note">Enkel reguliere speeltijd, in ${st.n} matchen waarvan de goals met tijdstip volledig zijn. Speeltijd per stand berekend uit de tijdstippen van de goals; de periodeduur per reeks is afgeleid uit de verslagen.</p>` : '<p class="muted">Geen matchen met volledige tijdstippen.</p>'}</div>
    <div class="card"><h3>Aangeduide scheidsrechtersclub</h3>${cap('Straffen per match volgens de club die de federatie aanduidde om te fluiten (gegevens sinds 2022-23, clubs met minstens 10 matchen). Donker = straffen thuisploeg, licht = uitploeg.')}${refs.length ? bars(refs.map(r => ({ n: r.n, v: r.h / r.m, v2: (r.p - r.h) / r.m, r, sub: `${r.m} M · ${pct(r.h, r.p)} thuis` })), { fmt: (v, i) => nl(i.r.p / i.r.m, 2) }) + `<p class="note">${refMatches} van de ${ms.length} matchen hebben een aangeduide club. Verschillen hangen sterk af van welke reeksen en ploegen een club fluit: vergelijk best binnen één reeks. RDG = de scheidsrechtersgroep van de federatie. Namen van individuele scheidsrechters worden niet bewaard of getoond.</p>` : '<p class="muted">Geen aangeduide scheidsrechtersclubs in deze selectie (dat veld bestaat sinds 2022-23).</p>'}</div>
    <div class="card"><h3>Matchen met de meeste straffen</h3>${cap('De matchen in de selectie met het hoogste aantal straffen. Klik voor het verslag.')}${top.sort((a, b) => b.k - a.k).slice(0, 8).map(x => matchRow(x.m, `<b>${x.k} straffen</b>${x.m.ref ? ` · ${esc(x.m.ref)}` : ''}`)).join('')}</div>
  </div>
  <div class="card"><h3>Per seizoen in detail</h3>${cap('Straffen per match naar soort, aandeel matchen zonder straf, aandeel voor de thuisploeg en powerplay-rendement.')}${sTab.html}<p class="note">Zware bankstraf: 5 minuten tot juni 2022, daarna 2+2 minuten. Matchstraf per 100 matchen.</p></div>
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
  el.innerHTML = search + `<div class="card"><h2>${esc(name)}</h2><p class="muted" style="margin:-6px 0 12px">${esc([...new Set(rows.map(r => r.team).join(', ').split(', ').filter(Boolean))].join(' · '))} · ${st.all ? 'hele carrière in de databank' : 'binnen de gekozen filters'}</p>${covNote(mine, isGk ? ['sv', 'pen'] : ['pen', 'ev'])}
  <div class="kpis">${(isGk ? [[tot.gkAll, 'matchen in doel'], [tot.sv, 'reddingen'], [tot.ga, 'tegengoals'], [tot.svp == null ? '–' : nl(tot.svp * 100, 1) + '%', 'reddingspercentage']] : [[tot.gp, 'matchen'], [tot.g, 'goals'], [tot.a, 'assists'], [tot.pts, 'punten'], [nl(tot.gp ? tot.pts / tot.gp : 0, 2), 'punten per match'], [tot.ppg, 'powerplaygoals'], [tot.gwg, 'beslissende goals']]).concat([[tot.pim, 'strafminuten'], [tot.mvp, 'MVP-titels']]).map(([v, l]) => `<div class="kpi"><div class="num">${v}</div><div class="l">${l}</div></div>`).join('')}</div>
  <div class="prof"><div><h3>Per seizoen en reeks</h3>${cap(isGk ? 'Statistieken per seizoen en reeks waarin de speler meedeed.' : 'Statistieken per seizoen en reeks waarin de speler meedeed. Rang = plaats op punten tussen alle spelers van die reeks dat seizoen.')}${career.html}</div>
  <div>${gt ? `<h3>Wanneer scoort ${esc(name.split(' ').slice(-1)[0])}?</h3>${cap('Goals van deze speler per blok van 5 minuten in elke periode.')}${hist([0, 1, 2].map(p => ({ label: `${p + 1}e periode`, cells: buck[p].map((v, i) => ({ l: i < 3 ? `${p + 1}.${i * 5}` : `${p + 1}.15+`, v })) })))}<p class="note">${gt} goals met tijdstip.</p>` : ''}
  ${kinds.size ? `<h3 style="margin-top:16px">Straffen</h3>${cap('Straffen van deze speler per strafcode (IFF-benaming van de editie op de matchdatum).')}${bars([...kinds].sort((a, b) => b[1] - a[1]).map(([n, v]) => ({ n, v })))}` : ''}
  ${partners(byP, 'Assists gekregen van', 'Wie gaf de assist bij de goals van deze speler (enkel matchen met verslag).')}${partners(toP, 'Assists gegeven aan', 'Bij wiens goals deze speler de assist gaf.')}
  ${rows.length > 1 && !isGk ? `<h3 style="margin-top:16px">Punten per seizoen</h3>${cap('Goals (donker) en assists (licht) per seizoen en reeks.')}${bars([...rows].sort((a, b) => a.season.localeCompare(b.season)).map(r => ({ n: `${r.season} ${r.series}`, v: r.g, v2: r.a, r })), { fmt: (v, i) => `${i.r.g}+${i.r.a}` })}` : ''}</div></div></div>
  <div class="card"><h3>Matchlog <small>klik voor het verslag</small></h3>${cap('Alle matchen van de speler, de meest recente eerst.')}${glog.html}</div>`;
  career.bind(el); glog.bind(el); bindProfileSearch(el, st);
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
  $('#dlg-c').innerHTML = `<p class="muted" style="margin:0 40px 6px 0">${esc(s?.norm || '')} · ${esc(seasonName(m.s))}${m.day ? ` · speeldag ${m.day}` : ''} · ${dstr(m.d)} ${esc(m.tm)}${D.meta.halls[m.hall] ? ` · ${esc(D.meta.halls[m.hall])}` : ''}${m.ref ? ` · scheidsrechters: ${esc(m.ref)}` : ''}</p>
  <h2 id="dlg-t" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">${esc(teamName(m.h))} <span class="num" style="font-size:40px">${m.pl && m.hs != null ? `${m.hs} – ${m.as}` : 'vs'}</span> ${esc(teamName(m.a))}</h2>
  ${perTxt ? `<p class="muted">Per periode: ${perTxt}</p>` : ''}
  ${ffKind(m) === 'odd' ? `<div class="ffnote">⚠ <b>Onduidelijk forfait.</b> De federatie heeft deze match als forfait gemarkeerd (${esc(ffWho(m))}) en telt ze in haar klassement als ${m.ff === 3 ? 'verlies voor beide ploegen' : m.ff === 1 ? '0-5' : '5-0'}, maar de matchpagina toont de gespeelde score ${m.hs}-${m.as}. Mogelijk wordt dit nog aangepast. Persoonlijke statistieken tellen de gespeelde match mee.<br><span class="muted">Technisch: in de wedstrijddata van de federatie (de API achter floorballbelgium.be) staat bij match ${m.id} <code>${ffField(m)} = true</code> naast score ${m.hs}-${m.as}. Hun klassement past dat veld toe; de matchpagina toont het niet. Een reden staat er niet bij (het opmerkingenveld is leeg).</span></div>` : m.ff ? `<p class="muted">Forfait ${esc(ffWho(m))}${m.hs === 0 && m.as === 0 && m.ff !== 3 ? ` (telt als ${m.ff === 1 ? '0-5' : '5-0'})` : ''}.</p>` : ''}
  ${items && !timed ? legacySummary() : items ? `<h3>Verloop</h3><ul class="tl">${items}</ul>` : `<p class="muted">${m.pl ? 'Geen matchverslag beschikbaar.' : 'Deze match moet nog gespeeld worden.'}</p>`}
  ${lu.length ? `<div class="grid2" style="margin-top:16px"><div><h3>${esc(teamName(m.h))}</h3><div class="scroll">${lineup(m.h)}</div></div><div><h3>${esc(teamName(m.a))}</h3><div class="scroll">${lineup(m.a)}</div></div>${lu.some(l => l[1] !== m.h && l[1] !== m.a) ? `<div><h3>Ploeg onbekend</h3><div class="scroll">${lineup(null)}</div></div>` : ''}</div>` : ''}`;
  $$('#dlg-c tr[data-p]').forEach(tr => tr.onclick = () => { closeDlg(); openProfile(+tr.dataset.p); });
  $('#dlg').classList.add('open'); $('#dlg-x').focus();
}
function closeDlg() { $('#dlg').classList.remove('open'); }
$('#dlg-x').onclick = closeDlg; $('#dlg').onclick = e => { if (e.target.id === 'dlg') closeDlg(); };

// ---------- routing & render
let exportRows = null;
let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const h = (location.hash || '#overzicht').slice(1);
  view = V[h] ? h : 'overzicht';
  $$('#tabs a').forEach(a => a.toggleAttribute('aria-current', false) || (a.getAttribute('href') === '#' + view && a.setAttribute('aria-current', 'page')));
  const el = $('#main');
  const seasons = F.seasons.size ? F.seasons : new Set(D.meta.evseasons);
  if ([...seasons].some(s => !D.loaded.has(s) && D.meta.evseasons.includes(s))) { el.innerHTML = '<p class="load" id="loadmsg">Matchdetails laden…</p>'; await ensureSeasons(seasons); }
  if (seq !== renderSeq) return;
  exportRows = null;
  try { await V[view](el); } catch (err) { console.error(err); el.innerHTML = `<div class="empty">Er ging iets mis bij het tekenen van deze weergave: ${esc(err.message)}</div>`; }
}
addEventListener('hashchange', render);
addEventListener('claude:export', e => { const t = $('#main table'); if (exportRows && t) e.detail.setRows('#' + t.id, exportRows()); });

// ---------- test hook (used by the automated tests; harmless for visitors)
window.__fb = { D, F, structNote, filtered, played, teamTable, playerStats, teamEventStats, coverage, stateStats, timeline, seasonRows, clubOfTeam, flowRows: ms => flowTable(ms).rows, onFilter: () => onFilter(), render: () => render() };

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
    getJSON('data/site.json').then(si => { const p = $('#permission'); if (p && si.toestemming_tekst) p.textContent = si.toestemming_tekst; }).catch(() => {});
    const saved = store.get('f', null);
    if (saved) { saved.seasons.forEach(s => F.seasons.add(s)); saved.series.forEach(s => F.series.add(s)); saved.teams.forEach(t => F.teams.add(t)); (saved.fases || []).forEach(f => F.fases.add(f)); F.from = saved.from || 0; F.to = saved.to || 0; F.ffField = !!saved.ffField; F.rel = !!saved.rel; }
    else F.seasons.add(cur.id);
    W.season = multiSelect($('#dd-season'), { label: 'lb-season', allText: 'Alle seizoenen', set: F.seasons, search: false, options: () => [...meta.seasons].reverse().map(s => ({ v: s.id, t: s.name + (s.cur ? ' (huidig)' : '') })), onChange: () => { W.series.draw(); W.fase.draw(); onFilter(); } });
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
    chips(); await render();
  } catch (err) { console.error(err); $('#main').innerHTML = `<div class="empty">De gegevens konden niet geladen worden (${esc(err.message)}).</div>`; }
})();
}
