// GET /api/league -> slim live payload for the dashboard.
// ESPN private-league cookies come from environment variables (never the page).
import { buildPayload } from '../engine.js';

const LEAGUE_ID = process.env.LEAGUE_ID || '383422';
const SEASON = process.env.SEASON || '2026';
const BASE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}`;
const NFL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';

function espnHeaders(extra = {}) {
  const h = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (shiva-dashboard)', ...extra };
  const s2 = process.env.ESPN_S2, swid = process.env.SWID;
  if (s2 && swid) h.Cookie = `espn_s2=${s2}; SWID=${swid}`;
  return h;
}

async function getJson(url, headers) {
  const r = await fetch(url, { headers, cache: 'no-store' });
  if (!r.ok) {
    const err = new Error(`${r.status} from ${new URL(url).hostname}`);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

export default async function handler(req, res) {
  try {
    const league = await getJson(`${BASE}?view=mSettings&view=mTeam&view=mStatus`, espnHeaders());
    const week = league.status.currentMatchupPeriod;
    const sp = league.status.latestScoringPeriod;
    const filter = JSON.stringify({ schedule: { filterMatchupPeriodIds: { value: [week] } } });
    const [scoreboard, nfl] = await Promise.all([
      getJson(`${BASE}?view=mMatchupScore&view=mScoreboard&scoringPeriodId=${sp}`, espnHeaders({ 'X-Fantasy-Filter': filter })),
      getJson(NFL, { Accept: 'application/json' }).catch(() => null),
    ]);
    const payload = buildPayload({ league, scoreboard, nfl });
    // CDN caches for 20s: however many people have the page open, ESPN sees ~3 requests/min.
    res.setHeader('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=60');
    res.status(200).json(payload);
  } catch (e) {
    const auth = e.status === 401 || e.status === 403;
    res.setHeader('Cache-Control', 'no-store');
    res.status(auth ? 401 : 502).json({
      error: auth ? 'ESPN rejected the login. Check the ESPN_S2 and SWID environment variables in Vercel (the espn_s2 cookie expires every so often).' : `Could not reach ESPN: ${e.message}`,
    });
  }
}
