// Builds the Legion of Doom Record Book (index.html) from ESPN API JSON in ./data
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, 'data');
const YEARS = fs.readdirSync(DATA).filter(f => /^\d{4}\.json$/.test(f)).map(f => +f.slice(0, 4)).sort();

const OWNER_NAMES = {
  '24D76064': 'Arjun Kotwal',
  'BE076': 'Kate H & Hany Kim',
  'B0632': 'Ady Raina',
  'BBB65': 'Jay Ganesh',
  'B87A5': 'Devan Desai',
  'FA525': 'Serena Kotwal',
  'B3581': 'Syona Varty',
  '800E0': 'Beep Boop',
};
const ownerKey = id => id.replace(/[{}]/g, '').slice(0, 5);
const nameOf = k => OWNER_NAMES[k] || OWNER_NAMES[Object.keys(OWNER_NAMES).find(x => x.startsWith(k))] || k;

const seasons = [];
for (const y of YEARS) {
  let d = JSON.parse(fs.readFileSync(path.join(DATA, `${y}.json`)));
  if (Array.isArray(d)) d = d[0];
  const teams = {};
  for (const t of d.teams) {
    teams[t.id] = {
      id: t.id,
      name: (t.name || `${t.location || ''} ${t.nickname || ''}`).trim().replace(/\s+/g, ' '),
      owner: ownerKey((t.owners || ['?'])[0]),
      rank: t.rankCalculatedFinal,
      seed: t.playoffSeed,
    };
  }
  const regWeeks = d.settings.scheduleSettings.matchupPeriodCount;
  const lastMP = Math.max(...d.schedule.map(m => m.matchupPeriodId));
  const complete = d.schedule.filter(m => m.matchupPeriodId === lastMP && m.playoffTierType === 'WINNERS_BRACKET')
    .every(m => m.winner && m.winner !== 'UNDECIDED');
  seasons.push({ year: y, d, teams, regWeeks, lastMP, complete });
}

// ---------- collect games ----------
const games = [];   // one per matchup
const weekly = [];  // one per team per scoring week
for (const s of seasons) {
  for (const m of s.d.schedule) {
    if (!m.home || !m.away) continue;            // bye
    if (!m.winner || m.winner === 'UNDECIDED') continue; // not played yet
    const tier = m.playoffTierType;
    const h = m.home, a = m.away;
    const weeksSpan = Object.keys(h.pointsByScoringPeriod || {}).length || 1;
    const g = {
      year: s.year, mp: m.matchupPeriodId, tier, weeksSpan,
      home: h.teamId, away: a.teamId, hp: h.totalPoints, ap: a.totalPoints, winner: m.winner,
    };
    games.push(g);
    for (const side of [h, a]) {
      const opp = side === h ? a : h;
      for (const [wk, pts] of Object.entries(side.pointsByScoringPeriod || { [m.matchupPeriodId]: side.totalPoints })) {
        const oppPts = (opp.pointsByScoringPeriod || {})[wk];
        weekly.push({ year: s.year, week: +wk, tier, team: side.teamId, opp: opp.teamId, pts, oppPts });
      }
    }
  }
}

const S = y => seasons.find(s => s.year === y);
const tName = (y, id) => S(y).teams[id].name;
const tOwner = (y, id) => S(y).teams[id].owner;
const f2 = n => n.toFixed(2);
const isReg = t => t === 'NONE';
const tierLabel = t => ({ NONE: 'Regular season', WINNERS_BRACKET: 'Playoffs', WINNERS_CONSOLATION_LADDER: 'Consolation', LOSERS_CONSOLATION_LADDER: 'Toilet bowl' }[t] || t);

// ---------- owner aggregates ----------
const owners = {};
const O = k => owners[k] || (owners[k] = {
  key: k, name: nameOf(k), seasons: new Set(), w: 0, l: 0, t: 0, pf: 0, pa: 0, gp: 0,
  pw: 0, pl: 0, titles: [], runnerUps: [], lasts: [], playoffApps: 0, highWeek: 0,
});
for (const s of seasons) for (const t of Object.values(s.teams)) O(t.owner).seasons.add(s.year);

for (const g of games) {
  const hWin = g.winner === 'HOME', tie = g.winner === 'TIE';
  for (const [tid, pf, pa, won] of [[g.home, g.hp, g.ap, hWin], [g.away, g.ap, g.hp, !hWin]]) {
    const o = O(tOwner(g.year, tid));
    if (isReg(g.tier)) {
      o.gp++; o.pf += pf; o.pa += pa;
      if (tie) o.t++; else if (won) o.w++; else o.l++;
    } else if (g.tier === 'WINNERS_BRACKET') {
      if (won && !tie) o.pw++; else if (!tie) o.pl++;
    }
  }
}
for (const w of weekly) { const o = O(tOwner(w.year, w.team)); o.highWeek = Math.max(o.highWeek, w.pts); }

// champions etc.
const champRows = [];
for (const s of seasons) {
  const reg = games.filter(g => g.year === s.year && isReg(g.tier));
  const pfBy = {};
  for (const g of reg) { pfBy[g.home] = (pfBy[g.home] || 0) + g.hp; pfBy[g.away] = (pfBy[g.away] || 0) + g.ap; }
  const topPF = Object.entries(pfBy).sort((a, b) => b[1] - a[1])[0];
  const final = s.d.schedule.find(m => m.matchupPeriodId === s.lastMP && m.playoffTierType === 'WINNERS_BRACKET' && m.home && m.away);
  const seed1 = Object.values(s.teams).find(t => t.seed === 1);
  const row = { year: s.year, complete: s.complete, seed1, topPF: topPF && { id: +topPF[0], pts: topPF[1] } };
  // playoff appearances: teams that played in winners bracket
  const inPO = new Set(s.d.schedule.filter(m => m.playoffTierType === 'WINNERS_BRACKET').flatMap(m => [m.home && m.home.teamId, m.away && m.away.teamId]).filter(Boolean));
  for (const id of inPO) O(s.teams[id].owner).playoffApps++;
  if (s.complete && final) {
    const champ = final.winner === 'HOME' ? final.home : final.away;
    const ru = final.winner === 'HOME' ? final.away : final.home;
    row.champ = { id: champ.teamId, pts: champ.totalPoints };
    row.ru = { id: ru.teamId, pts: ru.totalPoints };
    O(s.teams[champ.teamId].owner).titles.push(s.year);
    O(s.teams[ru.teamId].owner).runnerUps.push(s.year);
    const last = Object.values(s.teams).sort((a, b) => b.rank - a.rank)[0];
    row.last = last; O(last.owner).lasts.push(s.year);
  } else {
    row.alive = [...new Set(s.d.schedule.filter(m => m.matchupPeriodId === s.lastMP && m.playoffTierType === 'WINNERS_BRACKET').flatMap(m => [m.home && m.home.teamId, m.away && m.away.teamId]).filter(Boolean))];
  }
  champRows.push(row);
}

// ---------- records ----------
const TOP = 10;
const labelTeam = (y, id) => `<b>${esc(tName(y, id))}</b><span class="own">${esc(nameOf(tOwner(y, id)))}</span>`;
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
const when = (y, wk, tier) => `${y} · Wk ${wk}${isReg(tier) ? '' : ` <span class="tag">${tierLabel(tier)}</span>`}`;

const highWeeks = [...weekly].sort((a, b) => b.pts - a.pts).slice(0, TOP);
const lowWeeks = [...weekly].sort((a, b) => a.pts - b.pts).slice(0, TOP);
const oneWeekGames = games.filter(g => g.weeksSpan === 1).map(g => ({ ...g, margin: Math.abs(g.hp - g.ap), combined: g.hp + g.ap,
  w: g.winner === 'HOME' ? g.home : g.away, l: g.winner === 'HOME' ? g.away : g.home,
  wp: Math.max(g.hp, g.ap), lp: Math.min(g.hp, g.ap) }));
const blowouts = [...oneWeekGames].sort((a, b) => b.margin - a.margin).slice(0, TOP);
const closest = [...oneWeekGames].filter(g => g.winner !== 'TIE').sort((a, b) => a.margin - b.margin).slice(0, TOP);
const highCombined = [...oneWeekGames].sort((a, b) => b.combined - a.combined).slice(0, TOP);
const lowCombined = [...oneWeekGames].sort((a, b) => a.combined - b.combined).slice(0, TOP);
const highLoss = [...oneWeekGames].sort((a, b) => b.lp - a.lp).slice(0, TOP);
const lowWin = [...oneWeekGames].sort((a, b) => a.wp - b.wp).slice(0, TOP);

// season records (regular season)
const seasonTeam = [];
for (const s of seasons) {
  const reg = games.filter(g => g.year === s.year && isReg(g.tier));
  const by = {};
  for (const g of reg) for (const [id, pf, pa, won] of [[g.home, g.hp, g.ap, g.winner === 'HOME'], [g.away, g.ap, g.hp, g.winner === 'AWAY']]) {
    const r = by[id] || (by[id] = { year: s.year, id, w: 0, l: 0, t: 0, pf: 0, pa: 0, gp: 0 });
    r.gp++; r.pf += pf; r.pa += pa; if (g.winner === 'TIE') r.t++; else if (won) r.w++; else r.l++;
  }
  for (const r of Object.values(by)) { r.ppg = r.pf / r.gp; r.pct = (r.w + r.t / 2) / r.gp; r.partial = r.gp < s.regWeeks; seasonTeam.push(r); }
}
const full = seasonTeam.filter(r => !r.partial);
const mostPF = [...full].sort((a, b) => b.ppg - a.ppg).slice(0, TOP);
const fewPF = [...full].sort((a, b) => a.ppg - b.ppg).slice(0, TOP);
const mostPA = [...full].sort((a, b) => b.pa / b.gp - a.pa / a.gp).slice(0, TOP);
const bestRec = [...full].sort((a, b) => b.pct - a.pct || b.pf - a.pf).slice(0, TOP);
const worstRec = [...full].sort((a, b) => a.pct - b.pct || a.pf - b.pf).slice(0, TOP);

// streaks (by owner, regular season + playoffs, chronological)
const ordered = games.filter(g => isReg(g.tier) || g.tier === 'WINNERS_BRACKET').sort((a, b) => a.year - b.year || a.mp - b.mp);
const streaks = [];
const cur = {};
for (const g of ordered) for (const [tid, won] of [[g.home, g.winner === 'HOME'], [g.away, g.winner === 'AWAY']]) {
  const k = tOwner(g.year, tid); const type = won ? 'W' : 'L';
  const c = cur[k];
  if (c && c.type === type) { c.n++; c.end = `${g.year} Wk ${g.mp}`; }
  else { if (c) streaks.push(c); cur[k] = { owner: k, type, n: 1, start: `${g.year} Wk ${g.mp}`, end: `${g.year} Wk ${g.mp}` }; }
}
for (const c of Object.values(cur)) streaks.push({ ...c, active: true });
const winStreaks = streaks.filter(s => s.type === 'W').sort((a, b) => b.n - a.n).slice(0, TOP);
const lossStreaks = streaks.filter(s => s.type === 'L').sort((a, b) => b.n - a.n).slice(0, TOP);

// head to head (all games)
const ownerList = Object.values(owners).filter(o => o.seasons.size >= 2).sort((a, b) => b.seasons.size - a.seasons.size || a.name.localeCompare(b.name));
const h2h = {};
for (const g of games) {
  const hk = tOwner(g.year, g.home), ak = tOwner(g.year, g.away);
  for (const [a, b, won] of [[hk, ak, g.winner === 'HOME'], [ak, hk, g.winner === 'AWAY']]) {
    const r = (h2h[a] = h2h[a] || {})[b] = h2h[a][b] || { w: 0, l: 0 };
    if (g.winner !== 'TIE') won ? r.w++ : r.l++;
  }
}

// ---------- Current-season projection (Monte Carlo), re-run as of every week ----------
// Each team's weekly score is drawn from a normal distribution fitted to its scores up to that week,
// pulled toward the league average early in the season. Finished games stay as played.
function projectSeason(s, asOf, N = 20000) {
  const d = s.d, ss = d.settings.scheduleSettings;
  const curWeek = d.status.latestScoringPeriod || d.scoringPeriodId;
  const live = asOf >= curWeek; // the newest point uses this week's partial scores
  const periods = ss.matchupPeriods;
  const weeksOf = mp => (periods[mp] || [mp]).map(Number).sort((a, b) => a - b);
  const ids = Object.keys(s.teams).map(Number);
  const prev = seasons.find(x => x.year === s.year - 1);
  const priorPts = weekly.filter(w => (prev ? w.year === prev.year : w.year === s.year) && isReg(w.tier)).map(w => w.pts);
  const prior = priorPts.reduce((a, b) => a + b, 0) / (priorPts.length || 1) || 220;
  const model = {};
  for (const id of ids) {
    const pts = weekly.filter(w => w.year === s.year && w.team === id && w.week <= asOf && w.week < curWeek).map(w => w.pts);
    const n = pts.length, mu = (pts.reduce((a, b) => a + b, 0) + 3 * prior) / (n + 3);
    const m0 = n ? pts.reduce((a, b) => a + b, 0) / n : prior;
    const sd = n >= 3 ? Math.max(20, Math.sqrt(pts.reduce((a, b) => a + (b - m0) ** 2, 0) / (n - 1))) : 35;
    model[id] = { mu, sd };
  }
  const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const draw = id => model[id].mu + model[id].sd * gauss();
  const known = m => m.winner && m.winner !== 'UNDECIDED' && weeksOf(m.matchupPeriodId).every(w => w <= asOf);
  const sidePts = (id, mp, side) => {
    let tot = 0;
    for (const wk of weeksOf(mp)) {
      const got = side && side.pointsByScoringPeriod ? side.pointsByScoringPeriod[wk] : undefined;
      if (got !== undefined && wk < curWeek && wk <= asOf) tot += got;
      else if (got !== undefined && wk === curWeek && live) tot += Math.max(got, draw(id));
      else tot += draw(id);
    }
    return tot;
  };
  const sched = d.schedule;
  const findGame = (mp, a, b) => sched.find(m => m.matchupPeriodId === mp && m.home && m.away &&
    ((m.home.teamId === a && m.away.teamId === b) || (m.home.teamId === b && m.away.teamId === a)));
  const play = (mp, a, b) => {
    const m = findGame(mp, a, b);
    if (m && known(m)) return m.winner === 'HOME' ? m.home.teamId : m.away.teamId;
    const sa = m ? (m.home.teamId === a ? m.home : m.away) : null, sb = m ? (m.home.teamId === b ? m.home : m.away) : null;
    let pa = sidePts(a, mp, sa), pb = sidePts(b, mp, sb);
    if (m) { if (m.home.teamId === a) pa += 1; else pb += 1; } // league's playoff home bonus
    return pa >= pb ? a : b;
  };

  const regGames = sched.filter(m => isReg(m.playoffTierType) && m.home && m.away);
  const regDone = regGames.every(known);
  const poCount = ss.playoffTeamCount;
  const firstPO = s.regWeeks + 1;
  const lastPO = Math.max(...Object.keys(periods).map(Number));
  const res = Object.fromEntries(ids.map(id => [id, { wins: 0, playoffs: 0, final: 0, title: 0 }]));

  for (let it = 0; it < N; it++) {
    const W = {}, PF = {};
    for (const id of ids) { W[id] = 0; PF[id] = 0; }
    for (const m of regGames) {
      if (known(m)) {
        PF[m.home.teamId] += m.home.totalPoints; PF[m.away.teamId] += m.away.totalPoints;
        if (m.winner === 'HOME') W[m.home.teamId]++; else if (m.winner === 'AWAY') W[m.away.teamId]++;
      } else {
        const hp = sidePts(m.home.teamId, m.matchupPeriodId, m.home), ap = sidePts(m.away.teamId, m.matchupPeriodId, m.away);
        PF[m.home.teamId] += hp; PF[m.away.teamId] += ap; W[hp >= ap ? m.home.teamId : m.away.teamId]++;
      }
    }
    for (const id of ids) res[id].wins += W[id];
    // Playoff field. Once the regular season is over, use ESPN's real bracket.
    // Before that, mirror this league's rule: all but one spot by record, the last spot to the most points left.
    let bracket; // list of [a,b] or [a] (bye) for the first playoff round
    if (regDone) {
      bracket = sched.filter(m => m.matchupPeriodId === firstPO && m.playoffTierType === 'WINNERS_BRACKET').map(m => m.away ? [m.home.teamId, m.away.teamId] : [m.home.teamId]);
    } else {
      const byRec = [...ids].sort((a, b) => W[b] - W[a] || PF[b] - PF[a]);
      let field = byRec.slice(0, poCount);
      if (poCount < ids.length) {
        const top = byRec.slice(0, poCount - 1);
        const wild = byRec.slice(poCount - 1).sort((a, b) => PF[b] - PF[a])[0];
        field = [...top, wild];
      }
      const nb = field.length > 4 ? field.length - 4 : 0;
      const byes = field.slice(0, nb), rest = field.slice(nb);
      bracket = byes.map(x => [x]);
      while (rest.length > 1) bracket.push([rest.shift(), rest.pop()]);
    }
    let alive = bracket.flat();
    alive.forEach(id => res[id].playoffs++);
    let round = bracket;
    for (let mp = firstPO; mp <= lastPO && alive.length > 1; mp++) {
      const games = round.filter(g => g.length === 2);
      if (games.length === 1 && round.length === 1) games[0].forEach(id => res[id].final++);
      alive = round.map(g => g.length === 1 ? g[0] : play(mp, g[0], g[1]));
      // next round: use ESPN's pairing if it exists, else best remaining vs worst remaining (by bracket order)
      const real = sched.filter(m => m.matchupPeriodId === mp + 1 && m.playoffTierType === 'WINNERS_BRACKET' && m.home && m.away);
      if (real.length && real.every(m => alive.includes(m.home.teamId) && alive.includes(m.away.teamId))) round = real.map(m => [m.home.teamId, m.away.teamId]);
      else { const r = [...alive]; round = []; while (r.length > 1) round.push([r.shift(), r.pop()]); if (r.length) round.push([r[0]]); }
    }
    if (alive.length === 1) res[alive[0]].title++;
  }
  const out = {};
  for (const id of ids) out[id] = { mu: model[id].mu, wins: res[id].wins / N, playoffs: res[id].playoffs / N, final: res[id].final / N, title: res[id].title / N };
  return { out, regDone, N, curWeek, asOf };
}
const current = seasons.find(s => !s.complete);
let projection = null, history = [];
if (current) {
  const cw = current.d.status.latestScoringPeriod || current.d.scoringPeriodId;
  for (let k = 0; k < cw; k++) history.push(projectSeason(current, k, 6000));
  projection = projectSeason(current, cw, 20000);
  history.push(projection);
}

// ---------- HTML (Apple HIG-style: system font, semantic colors, grouped content, sidebar / tab bar) ----------
const leagueName = (seasons[0].d.settings.name || 'League').trim();
const TROPHY = 'assets/lombardi.png';
const rec = (r) => `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`;
const first = n => esc(n.split(' ')[0]);

const ICONS = {
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  flame: '<path d="M12 22a7 7 0 0 0 7-7c0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-4-3 3-5 5-5 8a7 7 0 0 0 7 7z"/>',
  swords: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2M9.5 6.5 14 2h3v3l-4.5 4.5M5 14l-2 2 4 4 2-2"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
};
const icon = (k, s = 20) => `<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;
const NAV = [...(current ? [['current', 'This Season', 'chart', 'Season']] : []), ['champions', 'Champions', 'trophy', 'Titles'], ['standings', 'All-Time', 'list', 'All-Time'], ['records', 'Records', 'bolt', 'Records'], ['streaks', 'Streaks', 'flame', 'Streaks'], ['rivalries', 'Head to Head', 'swords', 'H2H'], ['seasons', 'Seasons', 'calendar', 'Years']];

// ----- This season: standings + projection -----
let currentHtml = '';
if (current && projection) {
  const s = current, P = projection.out;
  const inPO = new Set(s.d.schedule.filter(m => m.playoffTierType === 'WINNERS_BRACKET').flatMap(m => [m.home && m.home.teamId, m.away && m.away.teamId]).filter(Boolean));
  const rows = Object.values(s.teams).map(t => ({ t, r: seasonTeam.find(x => x.year === s.year && x.id === t.id), p: P[t.id] }))
    .sort((a, b) => projection.regDone ? a.t.seed - b.t.seed : b.p.title - a.p.title);
  const pct = x => x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : Math.round(x * 100) + '%';
  const bar = x => `<div class="odds"><div class="odds-track"><div class="odds-fill" style="width:${(x * 100).toFixed(1)}%"></div></div><span>${pct(x)}</span></div>`;
  const status = id => !projection.regDone ? '' : inPO.has(id) ? (P[id].title > 0 ? '<span class="badge ok">Alive</span>' : '<span class="badge">Eliminated</span>') : '<span class="badge">Out</span>';
  const fav = rows.slice().sort((a, b) => b.p.title - a.p.title)[0];
  currentHtml = `
  <div class="proj-hero card">
    <div class="eyebrow accent">${s.year} · Week ${projection.curWeek} · ${projection.regDone ? 'Playoffs' : 'Regular Season'}</div>
    <div class="title3">Title favorite: ${esc(fav.t.name)} <span class="muted">(${pct(fav.p.title)})</span></div>
    <div class="odds-grid">${rows.filter(x => x.p.title > 0 || !projection.regDone).sort((a, b) => b.p.title - a.p.title).map(x => `
      <div class="odds-row"><div><b>${esc(x.t.name)}</b><span>${esc(nameOf(x.t.owner))}</span></div>${bar(x.p.title)}</div>`).join('')}</div>
  </div>
  %%CHART%%
  <div class="table-wrap" style="margin-top:16px"><table class="compact">
  <thead><tr><th class="num">Seed</th><th>Team</th><th>Manager</th><th class="num">Record</th><th class="num">Points For</th><th class="num">Points Against</th><th class="num">PPG</th>
  ${projection.regDone ? '<th>Status</th>' : '<th class="num">Proj. Wins</th><th>Playoff Odds</th>'}<th>Reach Final</th><th>Win Title</th></tr></thead>
  <tbody>${rows.map(({ t, r, p }) => `<tr><td class="num strong">${projection.regDone ? t.seed : p.seed.toFixed(1)}</td><td><b>${esc(t.name)}</b></td><td>${esc(nameOf(t.owner))}</td>
  <td class="num">${rec(r)}</td><td class="num">${f2(r.pf)}</td><td class="num">${f2(r.pa)}</td><td class="num">${f2(r.ppg)}</td>
  ${projection.regDone ? `<td>${status(t.id)}</td>` : `<td class="num">${p.wins.toFixed(1)}</td><td>${bar(p.playoffs)}</td>`}<td>${bar(p.final)}</td><td>${bar(p.title)}</td></tr>`).join('')}</tbody></table></div>
  <p class="footnote">Odds come from ${projection.N.toLocaleString()} simulated runs of the rest of the season. Each team scores like its ${s.year} regular season (average and spread). Finished games count as played, and points already scored this week are kept. Estimates only.</p>`;
}
// ----- Champions -----
const done = champRows.filter(r => r.champ);
const latest = done[done.length - 1];
const live = champRows.find(r => !r.champ);
const titleBoard = Object.values(owners).filter(o => o.titles.length).sort((a, b) => b.titles.length - a.titles.length || a.titles[0] - b.titles[0]);

const heroHtml = latest ? `
<div class="hero">
  <img class="hero-trophy" src="${TROPHY}" alt="Lombardi Trophy">
  <div class="hero-body">
    <div class="eyebrow">Reigning Champion · ${latest.year}</div>
    <h2 class="hero-team">${esc(tName(latest.year, latest.champ.id))}</h2>
    <div class="hero-owner">${esc(nameOf(tOwner(latest.year, latest.champ.id)))}</div>
    <div class="hero-score"><span>${f2(latest.champ.pts)}</span><span class="dash">–</span><span class="muted">${f2(latest.ru.pts)}</span></div>
    <div class="muted small">Beat ${esc(tName(latest.year, latest.ru.id))} in the final</div>
  </div>
</div>` : '';

const liveHtml = live ? `
<div class="card live-card">
  <div class="row-between"><div><div class="eyebrow accent">${live.year} Playoffs</div><div class="headline">Still being decided</div></div><span class="badge live">In Progress</span></div>
  <div class="chips">${live.alive.map(id => `<div class="chip"><b>${esc(tName(live.year, id))}</b><span>${esc(nameOf(tOwner(live.year, id)))}</span></div>`).join('')}</div>
</div>` : '';

const caseHtml = `<div class="trophy-case">${titleBoard.map(o => {
  const wins = done.filter(r => tOwner(r.year, r.champ.id) === o.key).reverse();
  const did = 'tc-' + o.key;
  return `<article class="tcard">
    <button type="button" class="tbtn" aria-expanded="false" aria-controls="${did}">
      <div class="ttrophies">${wins.map(() => `<img src="${TROPHY}" alt="" loading="lazy">`).join('')}</div>
      <div class="tcount">${wins.length}</div>
      <div class="tteam">${esc(o.name)}</div>
      <div class="towner">${wins.map(r => r.year).join(' · ')}</div>
      <span class="tmore">Show scores <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>
    </button>
    <div class="tdetail" id="${did}" hidden>${wins.map(r => `
      <div class="tline"><div class="tyear">${r.year}</div><div class="tinfo"><b>${esc(tName(r.year, r.champ.id))}</b><span>${f2(r.champ.pts)} – ${f2(r.ru.pts)} over ${esc(tName(r.year, r.ru.id))}</span></div></div>`).join('')}
    </div>
  </article>`;
}).join('')}</div>`;

const boardHtml = `<div class="list">${titleBoard.map(o => `
  <div class="list-row"><div><div class="headline">${esc(o.name)}</div><div class="sub">${o.titles.join(' · ')}</div></div>
  <div class="mini-trophies" aria-label="${o.titles.length} titles">${o.titles.map(() => `<img src="${TROPHY}" alt="">`).join('')}<span class="count">${o.titles.length}</span></div></div>`).join('')}</div>`;

const honorsHtml = `<div class="table-wrap"><table>
<thead><tr><th>Season</th><th>Champion</th><th>Runner-Up</th><th>No. 1 Seed</th><th>Most Points</th><th>Last Place</th></tr></thead>
<tbody>${[...champRows].reverse().map(r => `<tr>
<td class="num strong">${r.year}</td>
<td>${r.champ ? `<div class="cell-team"><img class="inline-trophy" src="${TROPHY}" alt=""><div><b>${esc(tName(r.year, r.champ.id))}</b><span>${esc(nameOf(tOwner(r.year, r.champ.id)))}</span></div></div>` : '<span class="badge live">In Progress</span>'}</td>
<td>${r.ru ? team(r.year, r.ru.id) : '—'}</td>
<td>${r.seed1 ? team(r.year, r.seed1.id) : '—'}</td>
<td>${r.topPF ? team(r.year, r.topPF.id, f2(r.topPF.pts) + ' pts') : '—'}</td>
<td>${r.last ? team(r.year, r.last.id) : '—'}</td></tr>`).join('')}</tbody></table></div>`;
function team(y, id, extra) { return `<div class="cell-team"><div><b>${esc(tName(y, id))}</b><span>${esc(nameOf(tOwner(y, id)))}${extra ? ' · ' + extra : ''}</span></div></div>`; }

// ----- All-time standings -----
const allTime = Object.values(owners).sort((a, b) => b.titles.length - a.titles.length || ((b.w + b.t / 2) / (b.gp || 1)) - ((a.w + a.t / 2) / (a.gp || 1)));
const standingsHtml = `<div class="table-wrap"><table>
<thead><tr><th>Manager</th><th class="num">Seasons</th><th class="num">Titles</th><th class="num">Record</th><th class="num">Win %</th><th class="num">PPG</th><th class="num">Opp PPG</th><th class="num">Playoffs</th><th class="num">Playoff W-L</th><th class="num">Finals Lost</th><th class="num">Last Place</th><th class="num">Best Week</th></tr></thead>
<tbody>${allTime.map(o => `<tr>
<td><b>${esc(o.name)}</b></td><td class="num">${o.seasons.size}</td>
<td class="num">${o.titles.length ? `<span class="gold-pill">${o.titles.length}</span>` : '<span class="muted">0</span>'}</td>
<td class="num">${o.w}-${o.l}${o.t ? '-' + o.t : ''}</td><td class="num">${(o.gp ? (o.w + o.t / 2) / o.gp * 100 : 0).toFixed(1)}%</td>
<td class="num">${f2(o.pf / (o.gp || 1))}</td><td class="num">${f2(o.pa / (o.gp || 1))}</td><td class="num">${o.playoffApps}</td>
<td class="num">${o.pw}-${o.pl}</td><td class="num">${o.runnerUps.length}</td><td class="num">${o.lasts.length}</td><td class="num">${f2(o.highWeek)}</td></tr>`).join('')}</tbody></table></div>`;

// ----- Record cards: big #1 holder, then ranks 2-10 -----
function recordCard(title, caption, list, fmt) {
  if (!list.length) return '';
  const [top, ...rest] = list.map(fmt);
  return `<article class="card rec">
  <div class="rec-title">${title}</div>${caption ? `<div class="sub">${caption}</div>` : ''}
  <div class="rec-top"><div class="rec-value">${top.value}</div><div><div class="headline">${top.who}</div><div class="sub">${top.detail}</div></div></div>
  <ol class="rec-list" start="2">${rest.map(r => `<li><span class="rl-who"><b>${r.who}</b><span>${r.detail}</span></span><span class="rl-val">${r.value}</span></li>`).join('')}</ol>
</article>`;
}
const wk = (y, w, tier) => `${y} · Week ${w}${isReg(tier) ? '' : ' · ' + tierLabel(tier)}`;
const wFmt = w => ({ value: f2(w.pts), who: esc(tName(w.year, w.team)), detail: `${esc(nameOf(tOwner(w.year, w.team)))} · ${wk(w.year, w.week, w.tier)}` });
const gFmt = v => g => ({ value: v(g), who: `${esc(tName(g.year, g.w))} <span class="vs">def.</span> ${esc(tName(g.year, g.l))}`, detail: `${f2(g.wp)}–${f2(g.lp)} · ${wk(g.year, g.mp, g.tier)}` });
const sFmt = v => r => ({ value: v(r), who: esc(tName(r.year, r.id)), detail: `${esc(nameOf(tOwner(r.year, r.id)))} · ${r.year} · ${rec(r)}` });
const kFmt = s => ({ value: s.n, who: esc(nameOf(s.owner)) + (s.active ? ' <span class="badge live">Active</span>' : ''), detail: `${s.start} → ${s.end}` });

const recordPanes = {
  weekly: [
    recordCard('Highest Score', 'One team, one week', highWeeks, wFmt),
    recordCard('Lowest Score', 'One team, one week', lowWeeks, wFmt),
  ],
  games: [
    recordCard('Biggest Blowout', 'Margin of victory', blowouts, gFmt(g => f2(g.margin))),
    recordCard('Closest Game', 'Margin of victory', closest, gFmt(g => f2(g.margin))),
    recordCard('Highest Combined', 'Both teams together', highCombined, gFmt(g => f2(g.combined))),
    recordCard('Lowest Combined', 'Both teams together', lowCombined, gFmt(g => f2(g.combined))),
    recordCard('Highest Score in a Loss', 'Unlucky weeks', highLoss, gFmt(g => f2(g.lp))),
    recordCard('Lowest Score in a Win', 'Lucky weeks', lowWin, gFmt(g => f2(g.wp))),
  ],
  seasons: [
    recordCard('Most Points per Game', 'Full regular seasons', mostPF, sFmt(r => f2(r.ppg))),
    recordCard('Fewest Points per Game', 'Full regular seasons', fewPF, sFmt(r => f2(r.ppg))),
    recordCard('Best Record', 'Regular season win %', bestRec, sFmt(r => (r.pct * 100).toFixed(1) + '%')),
    recordCard('Worst Record', 'Regular season win %', worstRec, sFmt(r => (r.pct * 100).toFixed(1) + '%')),
    recordCard('Toughest Schedule', 'Points against per game', mostPA, sFmt(r => f2(r.pa / r.gp))),
  ],
};
const segmented = (group, items) => `<div class="segmented" role="group" aria-label="${group}">${items.map(([k, l], i) => `<button type="button" data-group="${group}" data-target="${k}" aria-pressed="${i === 0}">${l}</button>`).join('')}</div>`;
const recordsHtml = `${segmented('records', [['weekly', 'Weekly'], ['games', 'Games'], ['seasons', 'Seasons']])}
${Object.entries(recordPanes).map(([k, cards], i) => `<div class="pane grid" data-group="records" data-pane="${k}"${i ? ' hidden' : ''}>${cards.join('')}</div>`).join('')}`;

const streaksHtml = `<div class="grid">${recordCard('Longest Winning Streak', 'Regular season and playoffs, across seasons', winStreaks, kFmt)}${recordCard('Longest Losing Streak', 'Regular season and playoffs, across seasons', lossStreaks, kFmt)}</div>`;

// ----- Head to head -----
const h2hHtml = `<div class="table-wrap"><table class="h2h">
<thead><tr><th>Manager</th>${ownerList.map(o => `<th class="num">vs ${first(o.name)}</th>`).join('')}</tr></thead>
<tbody>${ownerList.map(a => `<tr><td><b>${esc(a.name)}</b></td>${ownerList.map(b => {
  if (a.key === b.key) return '<td class="num muted">—</td>';
  const r = (h2h[a.key] || {})[b.key] || { w: 0, l: 0 };
  const cls = r.w > r.l ? 'lead' : r.w < r.l ? 'trail' : 'even';
  const sym = r.w > r.l ? '▲' : r.w < r.l ? '▼' : '';
  return `<td class="num ${cls}">${r.w}-${r.l} <span class="sym" aria-hidden="true">${sym}</span></td>`;
}).join('')}</tr>`).join('')}</tbody></table></div>
<p class="footnote">Row manager's record against the column manager, playoffs included. ▲ leads the series, ▼ trails. Tap any column header in a table to sort it.</p>`;

// ----- Seasons -----
const yearsDesc = [...seasons].reverse();
const seasonsHtml = `${segmented('years', yearsDesc.map(s => [String(s.year), String(s.year)]))}
${yearsDesc.map((s, i) => {
  const rows = Object.values(s.teams).map(t => ({ t, r: seasonTeam.find(x => x.year === s.year && x.id === t.id) }))
    .sort((a, b) => (s.complete ? a.t.rank - b.t.rank : a.t.seed - b.t.seed));
  const cr = champRows.find(r => r.year === s.year);
  return `<div class="pane" data-group="years" data-pane="${s.year}"${i ? ' hidden' : ''}>
  <div class="card season-head">${cr.champ ? `<img src="${TROPHY}" alt="">` : ''}<div><div class="eyebrow">${s.year} Season</div><div class="title3">${cr.champ ? esc(tName(s.year, cr.champ.id)) + ' won the title' : 'Playoffs in progress'}</div><div class="sub">${s.regWeeks}-week regular season · ${s.d.settings.scheduleSettings.playoffTeamCount}-team playoff</div></div></div>
  <div class="table-wrap"><table><thead><tr><th>${s.complete ? 'Finish' : 'Seed'}</th><th>Team</th><th>Manager</th><th class="num">Record</th><th class="num">Points For</th><th class="num">Points Against</th><th class="num">Seed</th></tr></thead>
  <tbody>${rows.map(({ t, r }) => `<tr><td class="num strong">${s.complete ? t.rank : t.seed}${s.complete && t.rank === 1 ? ` <img class="inline-trophy" src="${TROPHY}" alt="Champion">` : ''}</td><td><b>${esc(t.name)}</b></td><td>${esc(nameOf(t.owner))}</td><td class="num">${rec(r)}</td><td class="num">${f2(r.pf)}</td><td class="num">${f2(r.pa)}</td><td class="num">${t.seed}</td></tr>`).join('')}</tbody></table></div></div>`;
}).join('')}`;

// ----- Week-by-week odds chart (SVG line graph) -----
const LINE_COLORS = ['#0a84ff', '#30d158', '#ff9f0a', '#ff453a', '#bf5af2', '#40c8e0', '#ffd60a', '#ac8e68'];
function oddsChart(s, hist, key, label, dims = { W: 1000, H: 340, L: 48, R: 190, T: 16, B: 40, mini: false }) {
  const { W, H, L, R, T, B, mini } = dims;
  const n = hist.length - 1 || 1;
  const x = i => L + (W - L - R) * (i / n);
  const peak = Math.max(...hist.flatMap(h => Object.values(h.out).map(o => o[key])));
  const top = Math.min(1, Math.max(0.2, Math.ceil(peak / 0.2 + 0.0001) * 0.2));
  const y = p => T + (H - T - B) * (1 - p / top);
  const ids = Object.keys(s.teams).map(Number);
  const last = hist[hist.length - 1].out;
  const order = [...ids].sort((a, b) => last[b][key] - last[a][key] || last[b].title - last[a].title);
  const color = Object.fromEntries(ids.map((id, i) => [id, LINE_COLORS[i % LINE_COLORS.length]]));
  const wkLabel = h => h.asOf === 0 ? 'Pre' : (h.asOf > s.regWeeks ? 'P' + (h.asOf - s.regWeeks) : 'W' + h.asOf);
  const grid = [0, .25, .5, .75, 1].map(f => f * top).map(p => `<line x1="${L}" x2="${W - R}" y1="${y(p)}" y2="${y(p)}" class="gl"/><text x="${L - 8}" y="${y(p) + 4}" class="ax" text-anchor="end">${Math.round(p * 100)}%</text>`).join('');
  const step = Math.max(1, Math.ceil(hist.length / (mini ? 5 : 12)));
  const xt = hist.map((h, i) => (i % step === 0 || i === hist.length - 1) ? `<text x="${x(i)}" y="${H - B + 20}" class="ax" text-anchor="middle">${wkLabel(h)}</text>` : '').join('');
  const poIdx = hist.findIndex(h => h.asOf === s.regWeeks);
  const poLine = poIdx > 0 ? `<line x1="${x(poIdx)}" x2="${x(poIdx)}" y1="${T}" y2="${H - B}" class="po"/>${mini ? '' : `<text x="${x(poIdx) + 6}" y="${T + 12}" class="ax">Regular season ends</text>`}` : '';
  // end labels, nudged apart so they don't overlap
  const ends = order.map(id => ({ id, y: y(last[id][key]) }));
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < (mini ? 12 : 15)) ends[i].y = ends[i - 1].y + (mini ? 12 : 15);
  const lines = [...order].reverse().map(id => {
    const pts = hist.map((h, i) => [x(i), y(h.out[id][key])]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const dots = hist.map((h, i) => `<circle cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="3.2" fill="${color[id]}"><title>${esc(tName(s.year, id))} · ${wkLabel(h)}: ${Math.round(h.out[id][key] * 100)}%</title></circle>`).join('');
    return `<g class="series" data-team="${id}"><path d="${d}" class="hit"/><path d="${d}" stroke="${color[id]}" class="ln"/>${dots}</g>`;
  }).join('');
  const endLabels = ends.map(e => `<text x="${W - R + 10}" y="${e.y + 4}" class="el" data-team="${e.id}" fill="${color[e.id]}">${Math.round(last[e.id][key] * 100)}% <tspan class="eln">${esc(tName(s.year, e.id).length > 20 ? tName(s.year, e.id).slice(0, 19) + '…' : tName(s.year, e.id))}</tspan></text>`).join('');
  const legend = `<div class="legend">${order.map(id => `<span data-team="${id}" tabindex="0" role="button"><i style="background:${color[id]}"></i>${esc(tName(s.year, id))} <b>${Math.round(last[id][key] * 100)}%</b></span>`).join('')}</div>`;
  return `<div class="chart-wrap"><svg class="chart${mini ? ' mini' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label} by week">${grid}${poLine}${xt}${lines}${endLabels}</svg>${legend}</div>`;
}
function oddsChartBoth(s, hist, key, label) {
  const big = oddsChart(s, hist, key, label);
  const small = oddsChart(s, hist, key, label, { W: 360, H: 250, L: 34, R: 44, T: 10, B: 26, mini: true });
  return big.replace('</svg>', '</svg>' + small.match(/<svg[\s\S]*<\/svg>/)[0]);
}
let chartHtml = '';
if (current && history.length > 1) {
  chartHtml = `<div class="card chart-card">
  <div class="row-between"><div><div class="rec-title">Odds by Week</div><div class="sub">Each point is the projection as it stood after that week's games. Pre = before Week 1.</div></div>
  ${segmented('odds', [['title', 'Win Title'], ['final', 'Reach Final'], ['playoffs', 'Make Playoffs']])}</div>
  <div class="pane" data-group="odds" data-pane="title">${oddsChartBoth(current, history, 'title', 'Title odds')}</div>
  <div class="pane" data-group="odds" data-pane="final" hidden>${oddsChartBoth(current, history, 'final', 'Odds to reach the final')}</div>
  <div class="pane" data-group="odds" data-pane="playoffs" hidden>${oddsChartBoth(current, history, 'playoffs', 'Playoff odds')}</div>
</div>`;
}

currentHtml = currentHtml.replace('%%CHART%%', chartHtml);

const section = (id, title, sub, body) => `<section id="${id}" class="section"><h2 class="title2">${title}</h2>${sub ? `<p class="section-sub">${sub}</p>` : ''}${body}</section>`;

const CSS = `
:root{color-scheme:light dark;
--bg:#fff;--bg-grouped:#f2f2f7;--bg-cell:#fff;--label:#000;--label-2:rgba(60,60,67,.73);--label-3:rgba(60,60,67,.3);--separator:rgba(60,60,67,.29);
--fill:rgba(120,120,128,.2);--fill-2:rgba(120,120,128,.12);--segment-selected:#fff;--segment-track:rgba(118,118,128,.12);
--accent:#007aff;--accent-text:#0062ce;--green-text:#1a7f37;--red-text:#c4281c;--gold:#a2790d;--gold-fill:rgba(212,160,23,.16);--live:#c4281c;
--glass-bg:rgba(255,255,255,.62);--glass-border:rgba(255,255,255,.6);--hero-a:#fbf6e9;--hero-b:#ffffff;
--radius-sm:10px;--radius-md:14px;--radius-lg:22px;
--font:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;--ease:cubic-bezier(.32,.72,0,1)}
@media (prefers-color-scheme:dark){:root{
--bg:#000;--bg-grouped:#000;--bg-cell:#1c1c1e;--label:#fff;--label-2:rgba(235,235,245,.6);--label-3:rgba(235,235,245,.3);--separator:rgba(84,84,88,.6);
--fill:rgba(120,120,128,.36);--fill-2:rgba(120,120,128,.24);--segment-selected:#636366;--segment-track:rgba(118,118,128,.24);
--accent:#0a84ff;--accent-text:#3f9eff;--green-text:#30d158;--red-text:#ff6961;--gold:#f2c94c;--gold-fill:rgba(242,201,76,.16);--live:#ff453a;
--glass-bg:rgba(30,30,32,.62);--glass-border:rgba(255,255,255,.12);--hero-a:#2a2414;--hero-b:#1c1c1e}}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth;scroll-padding-top:16px}
body{margin:0;font-family:var(--font);font-size:1.0625rem;line-height:1.35;color:var(--label);background:var(--bg-grouped);-webkit-font-smoothing:antialiased}
img{max-width:100%}
.split{display:block}
.sidebar{display:none}
.main{width:100%;min-width:0;padding:0 clamp(16px,4vw,40px) 120px;max-width:1240px;margin:0 auto}
.largetitle{padding:44px 0 8px}
.largetitle h1{font-size:2.125rem;line-height:1.2;font-weight:700;letter-spacing:-.02em;margin:0}
.largetitle p{margin:6px 0 0;color:var(--label-2);font-size:.9375rem}
.section{padding-top:36px;min-width:0}
.title2{font-size:1.375rem;font-weight:700;letter-spacing:-.015em;margin:0 0 4px}
.title3{font-size:1.25rem;font-weight:600;letter-spacing:-.01em}
.section-sub,.footnote{color:var(--label-2);font-size:.8125rem;margin:0 0 14px}
.footnote{margin-top:10px}
.headline{font-weight:600;font-size:1.0625rem}
.sub{color:var(--label-2);font-size:.8125rem;margin-top:2px}
.muted{color:var(--label-2)}.small{font-size:.8125rem}.strong{font-weight:600}
.eyebrow{font-size:.75rem;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--gold)}
.eyebrow.accent{color:var(--live)}
.card{background:var(--bg-cell);border-radius:var(--radius-lg);padding:18px 20px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:16px}
.row-between{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.badge{display:inline-block;font-size:.6875rem;font-weight:600;padding:3px 8px;border-radius:999px;background:var(--fill-2);color:var(--label);vertical-align:middle;letter-spacing:.02em}
.badge.live{background:var(--live);color:#fff}
/* hero */
.hero{display:grid;grid-template-columns:auto 1fr;gap:28px;align-items:center;padding:28px 32px;border-radius:var(--radius-lg);background:linear-gradient(135deg,var(--hero-a),var(--hero-b))}
.hero-trophy{height:220px;width:auto;filter:drop-shadow(0 12px 18px rgba(0,0,0,.18))}
.hero-team{font-size:2rem;line-height:1.15;font-weight:700;letter-spacing:-.02em;margin:6px 0 2px}
.hero-owner{color:var(--label-2);font-size:1.0625rem}
.hero-score{display:flex;gap:10px;align-items:baseline;margin:16px 0 4px;font-size:1.75rem;font-weight:600;font-variant-numeric:tabular-nums}
.hero-score .dash{color:var(--label-3)}
.live-card{margin-top:16px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.chip{background:var(--fill-2);border-radius:var(--radius-md);padding:8px 12px;display:flex;flex-direction:column;font-size:.9375rem}
.chip span{color:var(--label-2);font-size:.75rem}
/* trophy case */
.subhead{font-size:.8125rem;font-weight:600;color:var(--label-2);text-transform:uppercase;letter-spacing:.03em;margin:28px 0 10px 4px}
.trophy-case{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:14px}
.tcard{background:var(--bg-cell);border-radius:var(--radius-lg);padding:18px 14px 16px;text-align:center;transition:transform .2s var(--ease)}
.tcard:hover{transform:translateY(-2px)}
.tcard img{height:112px;width:auto;filter:drop-shadow(0 6px 8px rgba(0,0,0,.14))}
.tyear{font-size:1.25rem;font-weight:700;margin-top:8px;color:var(--gold)}
.tteam{font-weight:600;margin-top:2px;font-size:.9375rem}
.towner,.tru{color:var(--label-2);font-size:.75rem}
.tscore{font-variant-numeric:tabular-nums;font-size:.8125rem;margin-top:8px}
.two{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
/* grouped list */
.list{background:var(--bg-cell);border-radius:var(--radius-lg);overflow:hidden}
.list-row{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:12px 20px}
.list-row+.list-row::before{content:"";position:absolute;top:0;left:20px;right:0;height:.5px;background:var(--separator)}
.mini-trophies{display:flex;align-items:center;gap:2px}
.mini-trophies img{height:30px;width:auto}
.mini-trophies .count{font-weight:700;font-size:1.25rem;margin-left:8px;color:var(--gold);font-variant-numeric:tabular-nums;min-width:1ch}
/* tables */
.table-wrap{background:var(--bg-cell);border-radius:var(--radius-lg);overflow:auto}
table{width:100%;border-collapse:collapse;font-size:.9375rem}
th,td{padding:11px 14px;text-align:left;vertical-align:middle;white-space:nowrap}
th{font-size:.75rem;font-weight:600;color:var(--label-2);text-transform:uppercase;letter-spacing:.03em;border-bottom:.5px solid var(--separator);position:sticky;top:0;background:var(--bg-cell)}
tbody tr+tr td{border-top:.5px solid var(--separator)}
tbody tr:hover td{background:var(--fill-2)}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
.cell-team{display:flex;align-items:center;gap:10px}
.cell-team span{display:block;color:var(--label-2);font-size:.75rem}
.inline-trophy{height:26px;width:auto;vertical-align:middle}
.gold-pill{display:inline-block;min-width:24px;padding:2px 8px;border-radius:999px;background:var(--gold-fill);color:var(--gold);font-weight:700;text-align:center}
.h2h td.lead{color:var(--green-text);font-weight:600}.h2h td.trail{color:var(--red-text)}
.sym{font-size:.7em}
/* record cards */
.rec-title{font-size:.8125rem;font-weight:600;color:var(--label-2);text-transform:uppercase;letter-spacing:.03em}
.rec .sub:first-of-type{margin-top:0}
.rec-top{display:block;margin:12px 0 10px;padding-bottom:14px;border-bottom:.5px solid var(--separator)}
.rec-value{font-size:2.125rem;line-height:1.1;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--accent-text);margin-bottom:6px}
.rec-list{margin:0;padding:0 0 0 1.6em;color:var(--label-2);font-size:.8125rem}
.rec-list li{padding:6px 0}
.rec-list li+li{border-top:.5px solid var(--separator)}
.rec-list li{display:list-item}
.rec-list li>span{vertical-align:top}
.rl-who{display:inline-flex;flex-direction:column;width:calc(100% - 70px)}
.rl-who b{color:var(--label);font-weight:500;font-size:.9375rem}
.rl-val{display:inline-block;width:66px;text-align:right;color:var(--label);font-weight:600;font-variant-numeric:tabular-nums;font-size:.9375rem}
.vs{color:var(--label-2);font-weight:400}
.season-head{display:flex;align-items:center;gap:16px;margin-bottom:14px}
.season-head img{height:64px;width:auto}
/* segmented control */
.segmented{display:inline-flex;flex-wrap:wrap;padding:2px;border-radius:9px;background:var(--segment-track);gap:2px;margin-bottom:16px}
.segmented button{position:relative;min-height:32px;min-width:56px;padding:0 14px;border:0;border-radius:7px;background:none;color:var(--label);font:500 .9375rem/1 var(--font);cursor:pointer}
.segmented button::before{content:"";position:absolute;inset:-6px -2px}
.segmented button[aria-pressed="true"]{background:var(--segment-selected);box-shadow:0 1px 2px rgba(0,0,0,.12),0 3px 8px rgba(0,0,0,.06)}
.pane[hidden]{display:none}
.badge.ok{background:rgba(52,199,89,.18);color:var(--green-text)}
.proj-hero .title3{margin:6px 0 14px}
.odds-grid{display:grid;gap:10px}
.odds-row{display:grid;grid-template-columns:minmax(150px,220px) 1fr;gap:14px;align-items:center}
.odds-row span{display:block;color:var(--label-2);font-size:.75rem}
.odds{display:flex;align-items:center;gap:8px;min-width:110px}
table.compact th,table.compact td{padding:10px 9px}
table.compact td:nth-child(2){white-space:normal;min-width:140px}
.odds-track{flex:1;height:8px;border-radius:999px;background:var(--fill-2);overflow:hidden}
.odds-fill{height:100%;border-radius:999px;background:var(--accent);transition:width .4s var(--ease)}
.odds span{font-variant-numeric:tabular-nums;font-weight:600;font-size:.875rem;min-width:3.4ch;text-align:right;color:var(--label)}.chart-card{margin-top:16px}
.chart-card .segmented{margin:0}
.chart{width:100%;height:auto;margin-top:14px;overflow:visible}
.chart .gl{stroke:var(--separator);stroke-width:1}
.chart .po{stroke:var(--label-3);stroke-dasharray:4 4}
.chart .ax{fill:var(--label-2);font-size:12px;font-family:var(--font)}
.chart .ln{fill:none;stroke-width:2.6;stroke-linejoin:round;stroke-linecap:round}
.chart .series circle{opacity:0;transition:opacity .15s}
.chart .series:hover circle{opacity:1}
.chart .series:hover .ln{stroke-width:4}
.chart .el{font-size:13px;font-weight:700;font-family:var(--font)}
.chart .eln{fill:var(--label-2);font-weight:500}
.legend{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:10px;font-size:.8125rem;color:var(--label-2)}
.legend span{display:inline-flex;align-items:center;gap:6px}
.legend i{width:12px;height:12px;border-radius:3px;display:inline-block}
.legend b{color:var(--label)}
.banner-link{display:flex;align-items:center;gap:14px;margin-top:16px;min-height:56px;padding:12px 18px;border-radius:var(--radius-lg);background:var(--bg-cell);color:var(--label);text-decoration:none}
.banner-link .ico{color:var(--gold)}
.banner-link div{flex:1}.banner-link b{display:block}.banner-link span{display:block;font-size:.8125rem;color:var(--label-2)}
.banner-link>svg:last-child{color:var(--label-3)}
.banner-link:hover{background:var(--fill-2)}
th.sortable{cursor:pointer;user-select:none;-webkit-user-select:none}
th.sortable:hover{color:var(--label)}
th.sortable::after{content:"↕";margin-left:4px;font-size:.9em;opacity:.35}
th.sortable[aria-sort="ascending"]::after{content:"▲";opacity:1;color:var(--accent-text)}
th.sortable[aria-sort="descending"]::after{content:"▼";opacity:1;color:var(--accent-text)}
th.sortable[aria-sort="ascending"],th.sortable[aria-sort="descending"]{color:var(--label)}
.credit{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:18px;padding-top:16px;border-top:.5px solid var(--separator);font-size:.8125rem;color:var(--label-2)}
.credit a{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 12px;border-radius:999px;background:var(--fill-2);color:var(--label);text-decoration:none;font-weight:500}
.credit a:hover{background:var(--fill)}
/* trophy case (by manager) */
.tbtn{all:unset;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;width:100%;cursor:pointer;border-radius:var(--radius-md);padding:4px 0}
.tbtn:focus-visible{outline:3px solid var(--accent);outline-offset:4px}
.ttrophies{display:flex;justify-content:center;align-items:flex-end;gap:2px;height:112px}
.ttrophies img{height:100%;width:auto;filter:drop-shadow(0 6px 8px rgba(0,0,0,.14))}
.ttrophies img+img{margin-left:-14px}
.tcount{font-size:1.75rem;font-weight:700;color:var(--gold);margin-top:6px;font-variant-numeric:tabular-nums;line-height:1}
.tmore{display:inline-flex;align-items:center;gap:4px;margin-top:10px;min-height:32px;padding:0 12px;border-radius:999px;background:var(--fill-2);color:var(--accent-text);font-size:.8125rem;font-weight:600}
.tbtn[aria-expanded="true"] .tmore svg{transform:rotate(180deg)}
.tdetail{margin-top:12px;text-align:left;border-top:.5px solid var(--separator)}
.tline{display:flex;gap:12px;align-items:flex-start;padding:10px 2px}
.tline+.tline{border-top:.5px solid var(--separator)}
.tline .tyear{margin:0;font-size:1rem;min-width:3.2ch}
.tinfo b{display:block;font-size:.875rem}.tinfo span{display:block;font-size:.75rem;color:var(--label-2);margin-top:2px}
.trophy-case{grid-template-columns:repeat(auto-fill,minmax(230px,1fr));align-items:start}
/* chart highlight */
.chart .hit{fill:none;stroke:transparent;stroke-width:18;pointer-events:stroke;cursor:pointer}
.chart .series,.chart .el,.legend span{transition:opacity .15s,filter .15s}
.chart.focus .series:not(.on),.chart.focus .el:not(.on){opacity:.4;filter:saturate(.08)}
.chart .series.on .ln{stroke-width:4.5}
.chart .series.on circle{opacity:1}
.chart .el{cursor:pointer}
.legend span{cursor:pointer;padding:6px 10px;border-radius:999px;min-height:32px}
.legend span:hover,.legend span.on{background:var(--fill-2)}
.legend.focus span:not(.on){opacity:.5;filter:saturate(.08)}
.chart.mini{display:none}
.chart.mini .ax{font-size:10px}.chart.mini .el{font-size:11px}.chart.mini .eln{display:none}.chart.mini .ln{stroke-width:2.2}.chart.mini .series.on .ln{stroke-width:3.4}.chart.mini circle{r:2.4}.chart.mini .hit{stroke-width:14}
@media (max-width:600px){.chart:not(.mini){display:none}.chart.mini{display:block}.legend{gap:4px 6px}.legend span{padding:4px 8px;min-height:30px}}
/* phone banner + add-to-home-screen tip */
.mbanner{display:none}
.a2hs[hidden]{display:none}
.a2hs{position:fixed;left:12px;right:12px;max-width:520px;margin:0 auto;bottom:calc(env(safe-area-inset-bottom) + 84px);z-index:30;display:flex;gap:12px;align-items:center;padding:12px 14px;border-radius:var(--radius-lg);background:var(--bg-cell);color:var(--label);box-shadow:0 10px 30px rgba(0,0,0,.25)}
.a2hs img{width:44px;height:44px;border-radius:10px}
.a2hs b{display:block;font-size:.9375rem}.a2hs span{display:block;font-size:.8125rem;color:var(--label-2)}
.a2hs svg{vertical-align:-2px;color:var(--accent-text)}
.a2hs-x{flex-shrink:0;width:44px;height:44px;border:0;border-radius:50%;background:var(--fill-2);color:var(--label);font-size:1rem;cursor:pointer}
@media (max-width:899px){
  .mbanner{display:flex;align-items:center;gap:10px;position:sticky;top:0;z-index:15;padding:calc(env(safe-area-inset-top) + 8px) 16px 8px;border-radius:0;border-width:0 0 .5px 0;box-shadow:none}
  .mbanner img{height:36px;width:auto}
  .mb-text{flex:1;min-width:0}.mb-text b{display:block;font-size:1.0625rem}.mb-text span{display:block;font-size:.75rem;color:var(--label-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .mb-fav{text-align:right;font-size:.75rem}.mb-fav span{display:block;color:var(--label-2)}.mb-fav b{color:var(--accent-text);white-space:nowrap}
  .largetitle{padding-top:20px}
  html{scroll-padding-top:70px}
  .table-wrap{-webkit-overflow-scrolling:touch}
  .chart:not(.mini) .ax{font-size:22px}.chart:not(.mini) .el{font-size:22px}.chart:not(.mini) .eln{display:none}.chart:not(.mini) .ln{stroke-width:4}
}
@media (max-width:600px){
  .main{padding-left:14px;padding-right:14px}
  .largetitle h1{font-size:1.875rem}
  .card{padding:16px}
  .hero-team{font-size:1.625rem}
  .chart-card .row-between{flex-direction:column}
  .trophy-case{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .ttrophies{height:84px}
  .segmented{max-width:100%;overflow-x:auto;flex-wrap:nowrap}
  .segmented button{flex-shrink:0}
  .rec-value{font-size:1.875rem}
}
/* navigation: glass tab bar (narrow) and sidebar (wide) */
.glass{background:var(--glass-bg);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);border:.5px solid var(--glass-border);box-shadow:0 8px 30px rgba(0,0,0,.12)}
.tabbar{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom) + 10px);transform:translateX(-50%);z-index:20;display:flex;gap:2px;padding:4px;border-radius:30px;width:min(94vw,460px)}
.tab{flex:1;min-height:50px;min-width:44px;-webkit-tap-highlight-color:transparent;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border-radius:24px;color:var(--label-2);font:500 .625rem/1 var(--font);text-decoration:none}
.tab[aria-current="true"]{color:var(--accent-text);background:var(--fill-2)}
.side-brand{display:flex;align-items:center;gap:10px;padding:6px 10px 18px}
.side-brand img{height:38px;width:auto}
.side-brand b{display:block;font-size:1.0625rem}.side-brand span{display:block;font-size:.75rem;color:var(--label-2)}
.sidebar-item{display:flex;align-items:center;gap:12px;min-height:40px;padding:8px 12px;border-radius:var(--radius-sm);color:var(--label);text-decoration:none;font-size:.9375rem}
.sidebar-item .ico{color:var(--accent-text)}
.sidebar-item:hover{background:var(--fill-2)}
.sidebar-item[aria-current="true"]{background:var(--fill);font-weight:600}
.side-foot{margin-top:auto;font-size:.6875rem;color:var(--label-2);padding:10px}
.side-updated{display:block;margin-top:4px;color:var(--label-2);opacity:.8;font-variant-numeric:tabular-nums}
footer{color:var(--label-2);font-size:.75rem;padding:40px 0 0;line-height:1.5}
footer a{color:var(--accent-text)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:6px}
@media (min-width:900px){
  .split{display:grid;grid-template-columns:250px minmax(0,1fr)}
  .sidebar{display:flex;flex-direction:column;gap:2px;padding:20px 12px;position:sticky;top:0;height:100vh;border-right:.5px solid var(--separator);background:var(--glass-bg);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%)}
  .tabbar{display:none}
  .main{padding-bottom:60px}
  .two{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}
}
@media (max-width:600px){.hero{grid-template-columns:1fr;text-align:center;justify-items:center;padding:24px}.hero-score{justify-content:center}.hero-trophy{height:170px}.grid{grid-template-columns:minmax(0,1fr)}.odds-row{grid-template-columns:minmax(0,1fr)}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition-duration:.01ms!important;scroll-behavior:auto!important}}
@media (prefers-reduced-transparency:reduce){.glass,.sidebar{background:var(--bg-cell);-webkit-backdrop-filter:none;backdrop-filter:none}}
`;

const JS = `
document.querySelectorAll('.segmented button').forEach(b=>b.addEventListener('click',()=>{
  const g=b.dataset.group;
  document.querySelectorAll('.segmented button[data-group="'+g+'"]').forEach(x=>x.setAttribute('aria-pressed',x===b));
  document.querySelectorAll('.pane[data-group="'+g+'"]').forEach(p=>p.hidden=p.dataset.pane!==b.dataset.target);
}));
const links=[...document.querySelectorAll('[data-nav]')];
const obs=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)links.forEach(l=>l.setAttribute('aria-current',l.dataset.nav===e.target.id))}),{rootMargin:'-40% 0px -55% 0px'});
document.querySelectorAll('.section').forEach(s=>obs.observe(s));
(()=>{
  const val=td=>{if(!td)return null;if(td.dataset.sort!==undefined)return +td.dataset.sort;const t=td.textContent.replace(/[▲▼]/g,'').trim();
    if(!t||t==='—')return null;let m=t.match(/^([0-9]+)-([0-9]+)(?:-([0-9]+))?/);if(m&&!/^[0-9]{4}$/.test(t)){const w=+m[1],l=+m[2],x=+(m[3]||0);return (w+x/2)/Math.max(1,w+l+x)+w/1e7;}
    m=t.match(/^[<>]?(-?[0-9][0-9,]*\.?[0-9]*)/);if(m)return parseFloat(m[1].replace(/,/g,''));return t.toLowerCase();};
  document.querySelectorAll('.main table').forEach(tb=>{
    if(!tb.tHead||!tb.tBodies[0])return;
    [...tb.tHead.rows[0].cells].forEach((th,i)=>{
      th.classList.add('sortable');th.tabIndex=0;th.setAttribute('role','button');th.setAttribute('aria-sort','none');th.title='Sort by '+th.textContent.trim();
      const go=()=>{const rows=[...tb.tBodies[0].rows];const sample=rows.map(r=>val(r.cells[i])).find(v=>v!==null);const num=typeof sample==='number';
        const cur=th.getAttribute('aria-sort');const dir=cur==='none'?(num?'descending':'ascending'):(cur==='descending'?'ascending':'descending');
        [...tb.tHead.rows[0].cells].forEach(c=>c.setAttribute('aria-sort','none'));th.setAttribute('aria-sort',dir);const s=dir==='ascending'?1:-1;
        rows.sort((a,b)=>{const x=val(a.cells[i]),y=val(b.cells[i]);if(x===null&&y===null)return 0;if(x===null)return 1;if(y===null)return -1;
          if(typeof x==='number'&&typeof y==='number')return (x-y)*s;return String(x).localeCompare(String(y))*s;}).forEach(r=>tb.tBodies[0].appendChild(r));};
      th.addEventListener('click',go);th.addEventListener('keydown',k=>{if(k.key==='Enter'||k.key===' '){k.preventDefault();go();}});
    });
  });
})();
document.querySelectorAll('.tbtn').forEach(b=>b.addEventListener('click',()=>{
  const open=b.getAttribute('aria-expanded')!=='true'; b.setAttribute('aria-expanded',open);
  document.getElementById(b.getAttribute('aria-controls')).hidden=!open;
  b.querySelector('.tmore').firstChild.textContent=open?'Hide scores ':'Show scores ';
}));
document.querySelectorAll('.chart-wrap').forEach(w=>{
  const svgs=[...w.querySelectorAll('svg')]; let sel='';
  const set=id=>{svgs.forEach(v=>v.classList.toggle('focus',!!id));w.querySelector('.legend').classList.toggle('focus',!!id);
    w.querySelectorAll('[data-team]').forEach(e=>e.classList.toggle('on',!!id&&e.dataset.team===id));
    svgs.forEach(v=>{const g=id&&v.querySelector('.series[data-team="'+id+'"]'); if(g)g.parentNode.appendChild(g);});};
  w.querySelectorAll('[data-team]').forEach(e=>{
    let touch=false;
    e.addEventListener('pointerdown',p=>{touch=p.pointerType!=='mouse';});
    e.addEventListener('mouseenter',()=>{if(!touch)set(e.dataset.team);});
    e.addEventListener('mouseleave',()=>{if(!touch)set('');});
    e.addEventListener('click',()=>{if(touch){sel=sel===e.dataset.team?'':e.dataset.team;set(sel);}touch=false;});
    e.addEventListener('keydown',k=>{if(k.key==='Enter'||k.key===' '){k.preventDefault();e.click();}});
  });
  w.addEventListener('mouseleave',()=>{if(!sel)set('');});
});
(()=>{const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const standalone=navigator.standalone||matchMedia('(display-mode: standalone)').matches;
  const tip=document.querySelector('.a2hs'); let seen=false; try{seen=localStorage.getItem('a2hs')==='1'}catch(e){}
  if(ios&&!standalone&&!seen)tip.hidden=false;
  tip.querySelector('.a2hs-x').addEventListener('click',()=>{tip.hidden=true;try{localStorage.setItem('a2hs','1')}catch(e){}});})();
`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(leagueName)} · Record Book</title><link rel="icon" href="${TROPHY}">
<link rel="apple-touch-icon" href="assets/icon-180.png"><link rel="manifest" href="manifest.webmanifest">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="${esc(leagueName)}"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="theme-color" content="#f2f2f7" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
<meta name="format-detection" content="telephone=no"><style>${CSS}</style></head><body>
<div class="split">
<nav class="sidebar" aria-label="Sections">
  <div class="side-brand"><img src="${TROPHY}" alt=""><div><b>${esc(leagueName)}</b><span>Record Book</span></div></div>
  ${NAV.map(([id, l, ic], i) => `<a class="sidebar-item" href="#${id}" data-nav="${id}" aria-current="${i === 0}">${icon(ic)}${l}</a>`).join('')}
  <a class="sidebar-item" href="banners.html">${icon('flag')}Banners</a>
  <div class="side-foot">Updated weekly after Monday night<span class="side-updated">Last updated ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })} ET</span></div>
</nav>
<header class="mbanner glass">
  <img src="${TROPHY}" alt="">
  <div class="mb-text"><b>${esc(leagueName)}</b><span>${current && projection ? current.year + ' · Week ' + projection.curWeek + ' · ' + (projection.regDone ? 'Playoffs' : 'Regular Season') : 'Record Book'}</span></div>
  ${current && projection ? (() => { const f = Object.entries(projection.out).sort((a, b) => b[1].title - a[1].title)[0]; return `<div class="mb-fav"><span>Favorite</span><b>${esc(tName(current.year, +f[0]).split(' ').slice(0, 2).join(' '))} ${Math.round(f[1].title * 100)}%</b></div>`; })() : ''}
</header>
<div class="a2hs" hidden role="note"><img src="assets/icon-180.png" alt=""><div><b>Add to Home Screen</b><span>Tap <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-label="Share"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg> then “Add to Home Screen” to open this like an app.</span></div><button type="button" class="a2hs-x" aria-label="Close">✕</button></div>
<main class="main">
  <header class="largetitle"><h1>${esc(leagueName)}</h1><p>Record Book · ${YEARS[0]}–${YEARS[YEARS.length - 1]} · ${games.length} games · ${Object.keys(owners).length} managers</p></header>
  ${current ? section('current', current.year + ' Season', 'Standings and title odds, updated every week.', currentHtml) : ''}
  ${section('champions', 'Champions', '', `${heroHtml}<a class="banner-link" href="banners.html">${icon('flag', 22)}<div><b>Championship Banners</b><span>Every title, hung in the rafters</span></div><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></a><div class="subhead">Trophy Case</div>${caseHtml}
    <div class="subhead">Honor Roll</div>${honorsHtml}`)}
  ${section('standings', 'All-Time Standings', 'Record and points are regular season. Playoff W-L counts winners bracket games.', standingsHtml)}
  ${section('records', 'Records', 'Season records use points per game because the regular season grew from 13 to 14 weeks in 2024.', recordsHtml)}
  ${section('streaks', 'Streaks', '', streaksHtml)}
  ${section('rivalries', 'Head to Head', '', h2hHtml)}
  ${section('seasons', 'Season by Season', '', seasonsHtml)}
  <footer>Data from the ESPN Fantasy API · Updated ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })} ET.<br>
  Two-week playoff rounds count as one game; each of their weeks counts on its own in weekly records.<br>
  Trophy image: <a href="https://commons.wikimedia.org/wiki/File:Lombardi_Trophy.png">“Lombardi Trophy”</a> by Teo's89, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.<div class="credit">Built by Devan Desai
  <a href="https://github.com/devdesai10" target="_blank" rel="noopener"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.7 5.38-5.27 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5z"/></svg>GitHub</a>
  <a href="https://www.linkedin.com/in/devan-desai-/" target="_blank" rel="noopener"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z"/></svg>LinkedIn</a>
</div></footer>
</main></div>
<nav class="tabbar glass" aria-label="Sections">${NAV.filter(n => n[0] !== 'streaks').map(([id, l, ic, sl], i) => `<a class="tab" href="#${id}" data-nav="${id}" aria-current="${i === 0}" aria-label="${l}">${icon(ic, 22)}<span>${sl}</span></a>`).join('')}</nav>
<script>${JS}</script></body></html>`;

fs.writeFileSync(path.join(__dirname, 'index.html'), html);
console.log('ok', games.length, 'games', weekly.length, 'weekly scores');

// ---------- banners.html: a rafter banner for every championship ----------
{
  const colorSeason = current || seasons[seasons.length - 1];
  const ownerColor = {};
  Object.keys(colorSeason.teams).map(Number).forEach((id, i) => { ownerColor[colorSeason.teams[id].owner] = LINE_COLORS[i % LINE_COLORS.length]; });
  const colorOf = k => ownerColor[k] || '#8e8e93';
  const shade = (hex, f) => { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(v * f)); return '#' + c.map(v => v.toString(16).padStart(2, '0')).join(''); };
  const fit = (s, max, w) => Math.min(max, Math.floor(w / (s.length * 0.72)));
  const split2 = s => { const w = s.split(' '); if (s.length <= 15 || w.length < 2) return [s]; let best = [s], diff = 1e9;
    for (let i = 1; i < w.length; i++) { const a = w.slice(0, i).join(' '), b = w.slice(i).join(' '); const d = Math.max(a.length, b.length); if (d < diff) { diff = d; best = [a, b]; } } return best; };

  const banner = (r, i) => {
    const id = r.champ.id, k = tOwner(r.year, id), col = colorOf(k);
    const team = tName(r.year, id), mgr = nameOf(k);
    const g = `g${r.year}`;
    return `<figure class="banner" data-owner="${k}" style="--d:${(i % 5) * -1.3}s">
<svg viewBox="0 0 200 350" role="img" aria-label="${r.year} champion banner: ${esc(team)}, ${esc(mgr)}">
  <defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(col, 0.62)}"/><stop offset="1" stop-color="${shade(col, 0.34)}"/></linearGradient>
  <linearGradient id="${g}s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".25"/><stop offset=".5" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#000" stop-opacity=".25"/></linearGradient></defs>
  <path d="M60 2 L36 24 M140 2 L164 24" stroke="#8e8e93" stroke-width="1.5"/>
  <circle cx="60" cy="2" r="2" fill="#8e8e93"/><circle cx="140" cy="2" r="2" fill="#8e8e93"/>
  <rect x="4" y="20" width="192" height="8" rx="4" fill="#5a5a5e"/>
  <path d="M12 26 H188 V302 L100 344 L12 302 Z" fill="url(#${g})"/>
  <path d="M12 26 H188 V302 L100 344 L12 302 Z" fill="url(#${g}s)"/>
  <rect x="12" y="34" width="176" height="5" fill="${col}"/>
  <rect x="12" y="290" width="176" height="5" fill="${col}"/>
  <path d="M20 44 H180 V296 L100 334 L20 296 Z" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="100" y="62" class="b-league">${esc(leagueName.toUpperCase())}</text>
  <image href="${TROPHY}" x="76" y="70" width="48" height="104"/>
  <text x="100" y="196" class="b-champ">CHAMPIONS</text>
  ${split2(team.toUpperCase()).length > 1 ? `<text x="100" y="230" class="b-year" style="font-size:38px">${r.year}</text>` : `<text x="100" y="238" class="b-year">${r.year}</text>`}
  ${(() => { const ls = split2(team.toUpperCase()); const fs2 = Math.min(...ls.map(l => fit(l, 15, 150))); return ls.map((l, j) => `<text x="100" y="${(ls.length > 1 ? 250 : 262) + j * (fs2 + 2)}" class="b-team" style="font-size:${fs2}px">${esc(l)}</text>`).join('') + `<text x="100" y="${ls.length > 1 ? 285 : 278}" class="b-mgr">${esc(mgr)}</text>`; })()}
  <text x="100" y="314" class="b-score">${f2(r.champ.pts)} – ${f2(r.ru.pts)}</text>
</svg>
<figcaption>${r.year} · ${esc(team)} beat ${esc(tName(r.year, r.ru.id))}</figcaption>
</figure>`;
  };

  const managers = Object.values(owners).sort((a, b) => b.titles.length - a.titles.length || a.name.localeCompare(b.name));
  const chips = `<div class="chips-filter" role="group" aria-label="Filter by team">
  <button type="button" class="fchip" data-owner="" aria-pressed="true"><i style="background:linear-gradient(135deg,${LINE_COLORS.slice(0, 6).join(',')})"></i>All Teams <b>${done.length}</b></button>
  ${managers.map(o => `<button type="button" class="fchip" data-owner="${o.key}" aria-pressed="false"><i style="background:${colorOf(o.key)}"></i>${esc(o.name)} <b>${o.titles.length}</b></button>`).join('')}
</div>`;

  const fly = n => `<svg class="fly fly${n}" viewBox="0 0 24 16" aria-hidden="true"><ellipse cx="12" cy="10" rx="4.5" ry="3.2" fill="currentColor"/><circle cx="16.5" cy="9" r="2.2" fill="currentColor"/><path d="M9 12l-2 3M12 13l0 3M15 12l2 3" stroke="currentColor" stroke-width=".8"/><ellipse class="wing" cx="10" cy="5" rx="4" ry="2.4" fill="currentColor" opacity=".35"/><ellipse class="wing" cx="14" cy="5" rx="4" ry="2.4" fill="currentColor" opacity=".35"/></svg>`;
  const web = cls => `<svg class="web ${cls}" viewBox="0 0 160 160" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1">
  ${[0, 15, 30, 45, 60, 75, 90].map(a => { const r = a * Math.PI / 180; return `<line x1="0" y1="0" x2="${(Math.cos(r) * 160).toFixed(1)}" y2="${(Math.sin(r) * 160).toFixed(1)}"/>`; }).join('')}
  ${[28, 52, 78, 104, 130].map(d => `<path d="${[0, 15, 30, 45, 60, 75, 90].map((a, j) => { const r = a * Math.PI / 180, dd = d + (j % 2 ? -4 : 3); return (j ? 'Q' + (Math.cos(r - 0.13) * (dd - 7)).toFixed(1) + ' ' + (Math.sin(r - 0.13) * (dd - 7)).toFixed(1) + ' ' : 'M') + (Math.cos(r) * dd).toFixed(1) + ' ' + (Math.sin(r) * dd).toFixed(1); }).join(' ')}"/>`).join('')}
</g></svg>`;

  const bCSS = `
.bpage{max-width:1240px;margin:0 auto;padding:0 clamp(14px,4vw,40px) 80px}
.btop{display:flex;align-items:center;gap:10px;padding:calc(env(safe-area-inset-top) + 14px) 0 0}
.back{display:inline-flex;align-items:center;gap:4px;min-height:44px;padding:0 12px 0 6px;border-radius:999px;color:var(--accent-text);text-decoration:none;font-weight:500}
.back:hover{background:var(--fill-2)}
.chips-filter{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 26px}
.fchip{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;border-radius:999px;border:0;background:var(--bg-cell);color:var(--label);font:500 .9375rem/1 var(--font);cursor:pointer}
.fchip i{width:12px;height:12px;border-radius:50%;display:inline-block}
.fchip b{color:var(--label-2);font-weight:600;font-variant-numeric:tabular-nums}
.fchip[aria-pressed="true"]{background:var(--label);color:var(--bg)}
.fchip[aria-pressed="true"] b{color:inherit;opacity:.7}
.rafters{position:relative;border-radius:var(--radius-lg);padding:26px 22px 34px;background:radial-gradient(120% 80% at 50% 0%,rgba(255,214,10,.10),transparent 60%),linear-gradient(180deg,#1b1b1f,#0b0b0d);overflow:hidden;min-height:440px}
.rafters::before{content:"";position:absolute;left:0;right:0;top:14px;height:10px;background:linear-gradient(180deg,#3a3a3e,#232326);box-shadow:0 2px 6px rgba(0,0,0,.5)}
.bgrid{position:relative;display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:30px 22px}
.banner{margin:0;transform-origin:50% 0;animation:sway 7s ease-in-out infinite;animation-delay:var(--d)}
.banner svg{width:100%;height:auto;display:block;filter:drop-shadow(0 14px 18px rgba(0,0,0,.55))}
.banner figcaption{text-align:center;font-size:.75rem;color:rgba(235,235,245,.6);margin-top:8px}
.banner[hidden]{display:none}
@keyframes sway{0%,100%{transform:rotate(-.8deg)}50%{transform:rotate(.8deg)}}
.b-league{fill:#fff;font:700 9px/1 var(--font);letter-spacing:.18em;text-anchor:middle;opacity:.85}
.b-champ{fill:#fff;font:800 15px/1 var(--font);letter-spacing:.22em;text-anchor:middle}
.b-year{fill:#fff;font:800 44px/1 var(--font);letter-spacing:-.01em;text-anchor:middle}
.b-team{fill:#fff;font-weight:700;font-family:var(--font);text-anchor:middle;letter-spacing:.04em}
.b-mgr{fill:#fff;font:500 10px/1 var(--font);text-anchor:middle;opacity:.8}
.b-score{fill:#fff;font:600 10px/1 var(--font);text-anchor:middle;opacity:.85;font-variant-numeric:tabular-nums}
.empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:rgba(235,235,245,.16);text-align:center;pointer-events:none}
.empty[hidden]{display:none}
.empty .sucks{font:800 clamp(2.6rem,9vw,5.5rem)/1 var(--font);letter-spacing:-.02em;text-transform:lowercase}
.empty .who{margin-top:10px;font-size:.9375rem;color:rgba(235,235,245,.28)}
.web{position:absolute;width:150px;height:150px;color:rgba(235,235,245,.22)}
.web.tl{top:24px;left:0}.web.tr{top:24px;right:0;transform:scaleX(-1)}.web.bl{bottom:0;left:0;transform:scaleY(-1);width:110px;height:110px}
.fly{position:absolute;width:34px;height:23px;color:rgba(235,235,245,.7);filter:drop-shadow(0 2px 2px rgba(0,0,0,.6))}
.fly .wing{animation:buzz .06s linear infinite alternate;transform-origin:50% 100%}
@keyframes buzz{to{transform:scaleY(.4)}}
.fly1{top:36%;left:30%;animation:f1 6s ease-in-out infinite}
.fly2{top:58%;left:62%;animation:f2 7.5s ease-in-out infinite}
.fly3{top:28%;left:70%;animation:f3 5s ease-in-out infinite}
@keyframes f1{0%,100%{transform:translate(0,0)}25%{transform:translate(90px,-40px) rotate(20deg)}50%{transform:translate(30px,60px) rotate(-15deg)}75%{transform:translate(-70px,10px) rotate(10deg)}}
@keyframes f2{0%,100%{transform:translate(0,0) scaleX(-1)}30%{transform:translate(-110px,-30px) scaleX(-1)}60%{transform:translate(-40px,50px)}85%{transform:translate(50px,-20px)}}
@keyframes f3{0%,100%{transform:translate(0,0)}33%{transform:translate(-60px,70px) rotate(-25deg)}66%{transform:translate(40px,30px) rotate(15deg)}}
.bnote{color:var(--label-2);font-size:.75rem;margin-top:22px;line-height:1.5}.bnote a{color:var(--accent-text)}
@media (prefers-reduced-motion:reduce){.banner,.fly,.fly .wing{animation:none!important}}
@media (max-width:600px){.bgrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:22px 14px}.rafters{padding:24px 12px 28px}.web{width:100px;height:100px}}
`;
  const bJS = `
const chips=[...document.querySelectorAll('.fchip')],bans=[...document.querySelectorAll('.banner')],empty=document.querySelector('.empty');
function apply(k){chips.forEach(c=>c.setAttribute('aria-pressed',c.dataset.owner===k));
  let n=0;bans.forEach(b=>{const show=!k||b.dataset.owner===k;b.hidden=!show;if(show)n++;});
  empty.hidden=n>0;if(!n)empty.querySelector('.who').textContent=chips.find(c=>c.dataset.owner===k).childNodes[1].textContent.trim()+' · 0 banners';
  history.replaceState(null,'',k?'#'+k:location.pathname);}
chips.forEach(c=>c.addEventListener('click',()=>apply(c.dataset.owner)));
const h=location.hash.slice(1);if(h&&chips.some(c=>c.dataset.owner===h))apply(h);
`;
  const bHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(leagueName)} · Championship Banners</title><link rel="icon" href="${TROPHY}"><link rel="apple-touch-icon" href="assets/icon-180.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="theme-color" content="#f2f2f7" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
<style>${CSS}${bCSS}</style></head><body>
<div class="bpage">
  <div class="btop"><a class="back" href="./"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>Record Book</a></div>
  <header class="largetitle" style="padding-top:8px"><h1>Championship Banners</h1><p>${esc(leagueName)} · ${done.length} titles · ${YEARS[0]}–${YEARS[YEARS.length - 1]}</p></header>
  ${chips}
  <div class="rafters">
    <div class="bgrid">${[...done].reverse().map(banner).join('')}</div>
    <div class="empty" hidden>${web('tl')}${web('tr')}${web('bl')}${fly(1)}${fly(2)}${fly(3)}<div class="sucks">team sucks</div><div class="who"></div></div>
  </div>
  <p class="bnote">Banner colors match each team's line on the Odds by Week chart. Trophy image: <a href="https://commons.wikimedia.org/wiki/File:Lombardi_Trophy.png">“Lombardi Trophy”</a> by Teo's89, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.</p><div class="credit">Built by Devan Desai
  <a href="https://github.com/devdesai10" target="_blank" rel="noopener"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.7 5.38-5.27 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5z"/></svg>GitHub</a>
  <a href="https://www.linkedin.com/in/devan-desai-/" target="_blank" rel="noopener"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z"/></svg>LinkedIn</a>
</div>
</div>
<script>${bJS}</script></body></html>`;
  fs.writeFileSync(path.join(__dirname, 'banners.html'), bHtml);
  console.log('banners', done.length);
}

