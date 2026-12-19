// Downloads every season of the league from the ESPN Fantasy API into ./data
// Needs env vars ESPN_S2 and SWID (from your logged-in ESPN cookies).
const fs = require('fs');
const path = require('path');

const LEAGUE_ID = process.env.LEAGUE_ID || '11205550';
const FIRST_YEAR = +(process.env.FIRST_YEAR || 2020);
const { ESPN_S2, SWID } = process.env;
if (!ESPN_S2 || !SWID) { console.error('Set ESPN_S2 and SWID environment variables.'); process.exit(1); }

const DATA = path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
const VIEWS = ['mTeam', 'mMatchupScore', 'mSettings', 'mStandings', 'mNav'].map(v => `view=${v}`).join('&');
const BASE = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl';
const headers = { Cookie: `espn_s2=${ESPN_S2}; SWID=${SWID}`, 'User-Agent': 'Mozilla/5.0' };

async function get(url) {
  const r = await fetch(url, { headers });
  if (!r.ok) return null;
  const j = await r.json();
  const d = Array.isArray(j) ? j[0] : j;
  return d && d.schedule ? d : null;
}

(async () => {
  const thisYear = new Date().getFullYear();
  let failed = 0;
  for (let y = FIRST_YEAR; y <= thisYear; y++) {
    const d = await get(`${BASE}/seasons/${y}/segments/0/leagues/${LEAGUE_ID}?${VIEWS}`)
      || await get(`${BASE}/leagueHistory/${LEAGUE_ID}?seasonId=${y}&${VIEWS}`);
    const file = path.join(DATA, `${y}.json`);
    if (d) { fs.writeFileSync(file, JSON.stringify(d)); console.log(y, 'saved'); }
    else if (fs.existsSync(file)) { console.log(y, 'not reachable, kept old copy'); failed++; }
    else console.log(y, 'no season');
  }
  // Old seasons that suddenly fail usually mean the cookies expired.
  if (failed >= 2) { console.error('Several seasons failed. Your ESPN cookies may have expired.'); process.exit(1); }
})();
