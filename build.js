// Builds the Legion of Doom Record Book (index.html) from ESPN API JSON in ./data
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, 'data');
const YEARS = fs.readdirSync(DATA).filter(f => /^\d{4}\.json$/.test(f)).map(f => +f.slice(0, 4)).sort();

const OWNER_NAMES = {
  '24D76064': 'Arjun Kotwal',
  'BE076': 'Hany Kim & Kate H',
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

// ---------- HTML ----------
const table = (head, rows) => `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr${i === 0 ? ' class="top"' : ''}>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const card = (title, sub, inner) => `<section class="card"><h3>${title}</h3>${sub ? `<p class="sub">${sub}</p>` : ''}${inner}</section>`;
const rk = i => `<span class="rk">${i + 1}</span>`;

const allTime = Object.values(owners).sort((a, b) => b.titles.length - a.titles.length || (b.w / (b.gp || 1)) - (a.w / (a.gp || 1)));
const standingsHtml = table(['Manager', 'Yrs', '🏆', 'Reg W-L', 'Win %', 'PPG', 'Opp PPG', 'Playoff W-L', 'Playoffs', '2nd', 'Last', 'Best wk'],
  allTime.map(o => [`<b>${esc(o.name)}</b>`, o.seasons.size, o.titles.length ? `<b class="gold">${o.titles.length}</b> <span class="own">${o.titles.join(', ')}</span>` : '0',
    `${o.w}-${o.l}${o.t ? '-' + o.t : ''}`, (o.gp ? (o.w + o.t / 2) / o.gp * 100 : 0).toFixed(1) + '%', f2(o.pf / (o.gp || 1)), f2(o.pa / (o.gp || 1)),
    `${o.pw}-${o.pl}`, o.playoffApps, o.runnerUps.length, o.lasts.length, f2(o.highWeek)]));

const champsHtml = table(['Season', 'Champion', 'Runner-up', 'Final score', '#1 seed', 'Most points', 'Last place'],
  [...champRows].reverse().map(r => [
    `<b>${r.year}</b>`,
    r.champ ? `🏆 ${labelTeam(r.year, r.champ.id)}` : `<span class="tag live">In progress</span><span class="own">Final four: ${r.alive.map(id => esc(tName(r.year, id))).join(', ')}</span>`,
    r.ru ? labelTeam(r.year, r.ru.id) : '—',
    r.champ ? `${f2(r.champ.pts)} – ${f2(r.ru.pts)}` : '—',
    r.seed1 ? labelTeam(r.year, r.seed1.id) : '—',
    r.topPF ? `${labelTeam(r.year, r.topPF.id)}<span class="own">${f2(r.topPF.pts)} pts</span>` : '—',
    r.last ? labelTeam(r.year, r.last.id) : '—',
  ]));

const weekTable = list => table(['#', 'Team', 'Points', 'When', 'Opponent'], list.map((w, i) => [rk(i), labelTeam(w.year, w.team), `<b>${f2(w.pts)}</b>`, when(w.year, w.week, w.tier), esc(tName(w.year, w.opp))]));
const gameTable = (list, valFn, valHead) => table(['#', 'Winner', 'Loser', 'Score', valHead, 'When'], list.map((g, i) => [rk(i), labelTeam(g.year, g.w), labelTeam(g.year, g.l), `${f2(g.wp)} – ${f2(g.lp)}`, `<b>${valFn(g)}</b>`, when(g.year, g.mp, g.tier)]));
const seasonTable = (list, valFn, valHead) => table(['#', 'Team', 'Season', 'Record', valHead], list.map((r, i) => [rk(i), labelTeam(r.year, r.id), r.year, `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`, `<b>${valFn(r)}</b>`]));
const streakTable = list => table(['#', 'Manager', 'Games', 'From', 'To'], list.map((s, i) => [rk(i), `<b>${esc(nameOf(s.owner))}</b>`, `<b>${s.n}</b>${s.active ? ' <span class="tag live">active</span>' : ''}`, s.start, s.end]));

const h2hHtml = `<div class="scroll"><table class="h2h"><thead><tr><th>Row vs column</th>${ownerList.map(o => `<th>${esc(o.name.split(' ')[0])}</th>`).join('')}</tr></thead><tbody>${ownerList.map(a => `<tr><td><b>${esc(a.name)}</b></td>${ownerList.map(b => {
  if (a.key === b.key) return '<td class="x">—</td>';
  const r = (h2h[a.key] || {})[b.key] || { w: 0, l: 0 };
  const cls = r.w > r.l ? 'up' : r.w < r.l ? 'down' : '';
  return `<td class="${cls}">${r.w}-${r.l}</td>`;
}).join('')}</tr>`).join('')}</tbody></table></div>`;

const seasonSections = [...seasons].reverse().map(s => {
  const rows = Object.values(s.teams).map(t => ({ t, r: seasonTeam.find(x => x.year === s.year && x.id === t.id) }))
    .sort((a, b) => (s.complete ? a.t.rank - b.t.rank : a.t.seed - b.t.seed));
  return card(`${s.year}${s.complete ? '' : ' <span class="tag live">In progress</span>'}`, s.complete ? 'Sorted by final finish' : 'Sorted by playoff seed',
    table([s.complete ? 'Finish' : 'Seed', 'Team', 'Manager', 'Record', 'PF', 'PA', 'Seed'],
      rows.map(({ t, r }) => [s.complete ? (t.rank === 1 ? '🏆 1' : t.rank) : t.seed, `<b>${esc(t.name)}</b>`, esc(nameOf(t.owner)), `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`, f2(r.pf), f2(r.pa), t.seed])));
}).join('');

const leagueName = (seasons[0].d.settings.name || 'League').trim();
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(leagueName)} · Record Book</title>
<style>
:root{--bg:#0d1117;--card:#161b22;--line:#30363d;--text:#e6edf3;--mut:#8b949e;--acc:#e3342f;--gold:#f2c94c;--up:#2ea04355;--down:#f8514944}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 system-ui,Segoe UI,Roboto,sans-serif}
header{padding:36px 24px 20px;text-align:center;background:linear-gradient(180deg,#2a0d0d,var(--bg))}
header h1{margin:0;font-size:34px;letter-spacing:1px}header p{margin:6px 0 0;color:var(--mut)}
nav{position:sticky;top:0;z-index:5;background:#0d1117ee;border-bottom:1px solid var(--line);display:flex;gap:4px;flex-wrap:wrap;justify-content:center;padding:8px}
nav a{color:var(--text);text-decoration:none;padding:6px 12px;border-radius:999px;border:1px solid var(--line);font-size:13px}nav a:hover{border-color:var(--acc)}
main{max-width:1200px;margin:0 auto;padding:20px}
h2{margin:34px 0 12px;border-left:4px solid var(--acc);padding-left:10px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(520px,1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;overflow:auto}
.card h3{margin:0 0 4px}.sub{margin:0 0 8px;color:var(--mut);font-size:12px}
table{width:100%;border-collapse:collapse}th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.4px}
tr.top td{background:#f2c94c14}.rk{display:inline-block;width:22px;color:var(--mut)}
.own{display:block;color:var(--mut);font-size:12px}.gold{color:var(--gold)}
.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:999px;background:#30363d;color:var(--text)}.tag.live{background:var(--acc)}
.h2h td,.h2h th{text-align:center}.h2h td:first-child{text-align:left}.h2h td.up{background:var(--up)}.h2h td.down{background:var(--down)}.h2h td.x{color:var(--mut)}
.scroll{overflow:auto}footer{color:var(--mut);text-align:center;padding:30px;font-size:12px}
@media(max-width:600px){.grid{grid-template-columns:1fr}}
</style></head><body>
<header><h1>🏈 ${esc(leagueName)}</h1><p>Official Record Book · ${YEARS[0]}–${YEARS[YEARS.length - 1]} · ${games.length} games · ESPN League ${seasons[0].d.id}</p></header>
<nav><a href="#champs">Champions</a><a href="#alltime">All-time</a><a href="#weekly">Weekly</a><a href="#games">Games</a><a href="#seasons">Seasons</a><a href="#streaks">Streaks</a><a href="#h2h">Head to head</a><a href="#years">Year by year</a></nav>
<main>
<h2 id="champs">Champions</h2>${card('Hall of champions', '', champsHtml)}
<h2 id="alltime">All-time standings</h2>${card('Managers', 'Regular season record, PPG and playoff record. Playoff W-L counts winners bracket games only.', standingsHtml)}
<h2 id="weekly">Single-week scores</h2><div class="grid">
${card('Highest scores', 'One week, one team', weekTable(highWeeks))}
${card('Lowest scores', 'One week, one team', weekTable(lowWeeks))}</div>
<h2 id="games">Single-game records</h2><div class="grid">
${card('Biggest blowouts', '', gameTable(blowouts, g => f2(g.margin), 'Margin'))}
${card('Closest games', '', gameTable(closest, g => f2(g.margin), 'Margin'))}
${card('Highest combined score', '', gameTable(highCombined, g => f2(g.combined), 'Total'))}
${card('Lowest combined score', '', gameTable(lowCombined, g => f2(g.combined), 'Total'))}
${card('Highest score in a loss', 'Unlucky weeks', gameTable(highLoss, g => f2(g.lp), 'Loser pts'))}
${card('Lowest score in a win', 'Lucky weeks', gameTable(lowWin, g => f2(g.wp), 'Winner pts'))}</div>
<h2 id="seasons">Season records</h2><p class="sub">Full regular seasons only. Points use per-game average because season length changed from 13 to 14 weeks in 2024.</p><div class="grid">
${card('Most points per game', '', seasonTable(mostPF, r => f2(r.ppg), 'PPG'))}
${card('Fewest points per game', '', seasonTable(fewPF, r => f2(r.ppg), 'PPG'))}
${card('Best records', '', seasonTable(bestRec, r => (r.pct * 100).toFixed(1) + '%', 'Win %'))}
${card('Worst records', '', seasonTable(worstRec, r => (r.pct * 100).toFixed(1) + '%', 'Win %'))}
${card('Most points against per game', 'Toughest schedules', seasonTable(mostPA, r => f2(r.pa / r.gp), 'Opp PPG'))}</div>
<h2 id="streaks">Streaks</h2><p class="sub">Regular season and playoff games, carried across seasons.</p><div class="grid">
${card('Longest winning streaks', '', streakTable(winStreaks))}
${card('Longest losing streaks', '', streakTable(lossStreaks))}</div>
<h2 id="h2h">Head to head</h2>${card('All-time head to head', 'All games, playoffs included. Green = row manager leads.', h2hHtml)}
<h2 id="years">Year by year</h2><div class="grid">${seasonSections}</div>
</main><footer>Built from the ESPN Fantasy API on ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })} ET. Two-week playoff rounds count as one game; their weeks count separately in weekly records.</footer>
</body></html>`;

fs.writeFileSync(path.join(__dirname, 'index.html'), html);
console.log('ok', games.length, 'games', weekly.length, 'weekly scores');
console.log('champs', champRows.map(r => `${r.year}:${r.champ ? tName(r.year, r.champ.id) : 'TBD'}`).join(' | '));
