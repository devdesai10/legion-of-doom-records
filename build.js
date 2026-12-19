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

// ---------- Current-season projection (Monte Carlo) ----------
// Each team's weekly score is drawn from a normal distribution fitted to its scores this season.
// Finished games stay as played; a week in progress keeps the points already scored.
function projectSeason(s, N = 20000) {
  const d = s.d, ss = d.settings.scheduleSettings;
  const curWeek = d.status.latestScoringPeriod || d.scoringPeriodId;
  const periods = ss.matchupPeriods; // matchup period -> scoring weeks
  const ids = Object.keys(s.teams).map(Number);
  const model = {};
  for (const id of ids) {
    const pts = weekly.filter(w => w.year === s.year && w.team === id && isReg(w.tier)).map(w => w.pts);
    const mu = pts.reduce((a, b) => a + b, 0) / (pts.length || 1);
    const sd = Math.max(20, Math.sqrt(pts.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, pts.length - 1)));
    model[id] = { mu, sd };
  }
  const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const draw = id => model[id].mu + model[id].sd * gauss();
  // simulated points for one side of a matchup period
  const sidePts = (id, mp, side) => {
    let tot = 0;
    for (const wk of (periods[mp] || [mp]).map(Number).sort((a, b) => a - b)) {
      const got = side && side.pointsByScoringPeriod ? side.pointsByScoringPeriod[wk] : undefined;
      if (wk < curWeek && got !== undefined) tot += got;
      else if (wk === curWeek && got !== undefined) tot += Math.max(got, draw(id));
      else tot += draw(id);
    }
    return tot;
  };
  const sched = d.schedule;
  const findGame = (mp, a, b) => sched.find(m => m.matchupPeriodId === mp && m.home && m.away &&
    ((m.home.teamId === a && m.away.teamId === b) || (m.home.teamId === b && m.away.teamId === a)));
  const play = (mp, a, b, playoff) => {
    const m = findGame(mp, a, b);
    if (m && m.winner && m.winner !== 'UNDECIDED') return { w: m.winner === 'HOME' ? m.home.teamId : m.away.teamId, ap: null };
    const ha = m ? (m.home.teamId === a ? m.home : m.away) : null, hb = m ? (m.home.teamId === b ? m.home : m.away) : null;
    let pa = sidePts(a, mp, ha), pb = sidePts(b, mp, hb);
    if (playoff && m) { if (m.home.teamId === a) pa += 1; else pb += 1; } // league's playoff home bonus
    return { w: pa >= pb ? a : b, pa, pb };
  };

  const regDone = sched.filter(m => isReg(m.playoffTierType)).every(m => m.winner && m.winner !== 'UNDECIDED');
  const poCount = ss.playoffTeamCount;
  const firstPO = s.regWeeks + 1;
  const lastPO = Math.max(...Object.keys(periods).map(Number));
  const res = Object.fromEntries(ids.map(id => [id, { wins: 0, playoffs: 0, final: 0, title: 0, seedSum: 0 }]));

  for (let it = 0; it < N; it++) {
    // 1) regular season
    const W = {}, PF = {};
    for (const id of ids) { W[id] = 0; PF[id] = 0; }
    for (const m of sched.filter(m => isReg(m.playoffTierType) && m.home && m.away)) {
      if (m.winner && m.winner !== 'UNDECIDED') {
        PF[m.home.teamId] += m.home.totalPoints; PF[m.away.teamId] += m.away.totalPoints;
        if (m.winner === 'HOME') W[m.home.teamId]++; else if (m.winner === 'AWAY') W[m.away.teamId]++;
      } else {
        const hp = sidePts(m.home.teamId, m.matchupPeriodId, m.home), ap = sidePts(m.away.teamId, m.matchupPeriodId, m.away);
        PF[m.home.teamId] += hp; PF[m.away.teamId] += ap; W[hp >= ap ? m.home.teamId : m.away.teamId]++;
      }
    }
    // 2) seeds: ESPN's if the regular season is over, else wins then points
    let seedOf = {};
    if (regDone) ids.forEach(id => seedOf[id] = s.teams[id].seed);
    else [...ids].sort((a, b) => W[b] - W[a] || PF[b] - PF[a]).forEach((id, i) => seedOf[id] = i + 1);
    for (const id of ids) { res[id].wins += W[id]; res[id].seedSum += seedOf[id]; }
    // 3) playoffs: use the real bracket where ESPN has set it, otherwise top seed plays lowest
    let alive = ids.filter(id => seedOf[id] <= poCount);
    if (regDone) {
      const r1 = sched.filter(m => m.matchupPeriodId === firstPO && m.playoffTierType === 'WINNERS_BRACKET');
      if (r1.length) alive = [...new Set(r1.flatMap(m => [m.home && m.home.teamId, m.away && m.away.teamId]).filter(Boolean))];
    }
    alive.forEach(id => res[id].playoffs++);
    for (let mp = firstPO; mp <= lastPO && alive.length > 1; mp++) {
      const real = sched.filter(m => m.matchupPeriodId === mp && m.playoffTierType === 'WINNERS_BRACKET');
      let pairs = [], byes = [];
      if (real.length && real.every(m => alive.includes(m.home.teamId) && (!m.away || alive.includes(m.away.teamId)))) {
        for (const m of real) m.away ? pairs.push([m.home.teamId, m.away.teamId]) : byes.push(m.home.teamId);
      } else {
        const bySeed = [...alive].sort((a, b) => seedOf[a] - seedOf[b]);
        const nb = bySeed.length > 4 ? bySeed.length - 4 : (bySeed.length === 3 ? 1 : 0);
        byes = bySeed.slice(0, nb); const rest = bySeed.slice(nb);
        while (rest.length > 1) pairs.push([rest.shift(), rest.pop()]);
        byes.push(...rest);
      }
      if (pairs.length === 1 && !byes.length) pairs[0].forEach(id => res[id].final++);
      alive = [...byes, ...pairs.map(([a, b]) => play(mp, a, b, true).w)];
    }
    if (alive.length === 1) res[alive[0]].title++;
  }
  const out = {};
  for (const id of ids) out[id] = {
    mu: model[id].mu, wins: res[id].wins / N, seed: res[id].seedSum / N,
    playoffs: res[id].playoffs / N, final: res[id].final / N, title: res[id].title / N,
  };
  return { out, regDone, N, curWeek };
}
const current = seasons.find(s => !s.complete);
const projection = current ? projectSeason(current) : null;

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
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
};
const icon = (k, s = 20) => `<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;
const NAV = [...(current ? [['current', 'This Season', 'chart']] : []), ['champions', 'Champions', 'trophy'], ['standings', 'All-Time', 'list'], ['records', 'Records', 'bolt'], ['streaks', 'Streaks', 'flame'], ['rivalries', 'Head to Head', 'swords'], ['seasons', 'Seasons', 'calendar']];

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

const caseHtml = `<div class="trophy-case">${[...done].reverse().map(r => `
  <article class="tcard">
    <img src="${TROPHY}" alt="" loading="lazy">
    <div class="tyear">${r.year}</div>
    <div class="tteam">${esc(tName(r.year, r.champ.id))}</div>
    <div class="towner">${esc(nameOf(tOwner(r.year, r.champ.id)))}</div>
    <div class="tscore">${f2(r.champ.pts)} – ${f2(r.ru.pts)}</div>
    <div class="tru">over ${esc(tName(r.year, r.ru.id))}</div>
  </article>`).join('')}</div>`;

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
<p class="footnote">Row manager's record against the column manager, playoffs included. ▲ leads the series, ▼ trails.</p>`;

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
.rec-top{display:flex;align-items:center;gap:16px;margin:14px 0 10px;padding-bottom:14px;border-bottom:.5px solid var(--separator)}
.rec-value{font-size:2.125rem;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--accent-text);min-width:3.2ch}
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
.odds span{font-variant-numeric:tabular-nums;font-weight:600;font-size:.875rem;min-width:3.4ch;text-align:right;color:var(--label)}/* navigation: glass tab bar (narrow) and sidebar (wide) */
.glass{background:var(--glass-bg);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);border:.5px solid var(--glass-border);box-shadow:0 8px 30px rgba(0,0,0,.12)}
.tabbar{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom) + 10px);transform:translateX(-50%);z-index:20;display:flex;gap:2px;padding:4px;border-radius:30px;width:min(94vw,460px)}
.tab{flex:1;min-height:48px;min-width:44px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border-radius:24px;color:var(--label-2);font:500 .625rem/1 var(--font);text-decoration:none}
.tab[aria-current="true"]{color:var(--accent-text);background:var(--fill-2)}
.side-brand{display:flex;align-items:center;gap:10px;padding:6px 10px 18px}
.side-brand img{height:38px;width:auto}
.side-brand b{display:block;font-size:1.0625rem}.side-brand span{display:block;font-size:.75rem;color:var(--label-2)}
.sidebar-item{display:flex;align-items:center;gap:12px;min-height:40px;padding:8px 12px;border-radius:var(--radius-sm);color:var(--label);text-decoration:none;font-size:.9375rem}
.sidebar-item .ico{color:var(--accent-text)}
.sidebar-item:hover{background:var(--fill-2)}
.sidebar-item[aria-current="true"]{background:var(--fill);font-weight:600}
.side-foot{margin-top:auto;font-size:.6875rem;color:var(--label-2);padding:10px}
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
`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(leagueName)} · Record Book</title><link rel="icon" href="${TROPHY}"><style>${CSS}</style></head><body>
<div class="split">
<nav class="sidebar" aria-label="Sections">
  <div class="side-brand"><img src="${TROPHY}" alt=""><div><b>${esc(leagueName)}</b><span>Record Book</span></div></div>
  ${NAV.map(([id, l, ic], i) => `<a class="sidebar-item" href="#${id}" data-nav="${id}" aria-current="${i === 0}">${icon(ic)}${l}</a>`).join('')}
  <div class="side-foot">Updated weekly after Monday night</div>
</nav>
<main class="main">
  <header class="largetitle"><h1>${esc(leagueName)}</h1><p>Record Book · ${YEARS[0]}–${YEARS[YEARS.length - 1]} · ${games.length} games · ${Object.keys(owners).length} managers</p></header>
  ${current ? section('current', current.year + ' Season', 'Standings and title odds, updated every week.', currentHtml) : ''}
  ${section('champions', 'Champions', '', `${heroHtml}<div class="subhead">Trophy Case</div>${caseHtml}
    <div class="two" style="margin-top:16px"><div><div class="subhead">Honor Roll</div>${honorsHtml}</div><div><div class="subhead">Titles by Manager</div>${boardHtml}</div></div>`)}
  ${section('standings', 'All-Time Standings', 'Record and points are regular season. Playoff W-L counts winners bracket games.', standingsHtml)}
  ${section('records', 'Records', 'Season records use points per game because the regular season grew from 13 to 14 weeks in 2024.', recordsHtml)}
  ${section('streaks', 'Streaks', '', streaksHtml)}
  ${section('rivalries', 'Head to Head', '', h2hHtml)}
  ${section('seasons', 'Season by Season', '', seasonsHtml)}
  <footer>Data from the ESPN Fantasy API · Updated ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })} ET.<br>
  Two-week playoff rounds count as one game; each of their weeks counts on its own in weekly records.<br>
  Trophy image: <a href="https://commons.wikimedia.org/wiki/File:Lombardi_Trophy.png">“Lombardi Trophy”</a> by Teo's89, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.</footer>
</main></div>
<nav class="tabbar glass" aria-label="Sections">${NAV.filter(n => n[0] !== 'streaks').map(([id, l, ic], i) => `<a class="tab" href="#${id}" data-nav="${id}" aria-current="${i === 0}">${icon(ic, 22)}<span>${l}</span></a>`).join('')}</nav>
<script>${JS}</script></body></html>`;

fs.writeFileSync(path.join(__dirname, 'index.html'), html);
console.log('ok', games.length, 'games', weekly.length, 'weekly scores');
