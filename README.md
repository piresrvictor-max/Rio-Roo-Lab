# Shiva League live playoff dashboard

Live Week 14 playoff race for ESPN league 383422, deployed on Vercel.

- `api/league.js` fetches ESPN (cookies from the `ESPN_S2` and `SWID` environment variables), builds the payload, CDN-caches it for 20s.
- `engine.js` holds the seeding rules and playoff-odds simulation. House rule: seeds 1-5 by record (points-for tiebreak), seed 6 = most points for among everyone else.
- `index.html`, `app.js` and `styles.css` make up the page, which polls `/api/league` every 30s.

Optional env vars: `LEAGUE_ID` (default 383422), `SEASON` (default 2026).
