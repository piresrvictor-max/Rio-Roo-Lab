// Shiva League live dashboard - core engine.
// Pure functions shared by the API function (server) and tests.
// Input: raw ESPN JSON. Output: one slim payload the page renders.
//
// House rule: seeds 1-5 go by record (ties broken by points for, ESPN's
// TOTAL_POINTS_SCORED rule). Seed 6 goes to the team with the most points for
// among everyone not already in the top 5, regardless of record.

const SLOT = { 0: 'QB', 2: 'RB', 4: 'WR', 6: 'TE', 16: 'D/ST', 17: 'K', 23: 'FLEX', 20: 'BE', 21: 'IR' };
const SLOT_ORDER = [0, 2, 4, 6, 23, 16, 17];
const POS = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' };
const BENCH = new Set([20, 21]);

export const RULES = {
  recordSeeds: 5,          // seeds decided by record
  pointsSeeds: 1,          // seeds decided by points for, among the rest
  sims: 20000,
  // sd of remaining points ~ K * sqrt(remaining projected points).
  // K=3 gives ~33 pts of uncertainty for a full 120-pt projection.
  K: 3.0,
};

const round2 = (x) => Math.round(x * 100) / 100;

// ---------- transform ----------

export function nflGameMap(nfl) {
  const map = {};
  for (const e of nfl?.events || []) {
    const c = e.competitions?.[0];
    if (!c) continue;
    const st = e.status?.type || {};
    const teams = c.competitors.map((t) => ({ id: +t.team.id, abbr: t.team.abbreviation, score: +t.score || 0, home: t.homeAway === 'home' }));
    for (const t of teams) {
      const opp = teams.find((o) => o.id !== t.id);
      map[t.id] = {
        state: st.state || 'pre',           // pre | in | post
        detail: st.shortDetail || '',
        start: e.date,
        abbr: t.abbr,
        opp: opp ? (t.home ? 'vs ' : '@ ') + opp.abbr : '',
        score: opp ? `${t.score}-${opp.score}` : '',
      };
    }
  }
  return map;
}

function sideFromRaw(side, scoringPeriodId, games) {
  if (!side) return null;
  const entries = side.rosterForCurrentScoringPeriod?.entries || [];
  const players = entries
    .filter((e) => !BENCH.has(e.lineupSlotId))
    .map((e) => {
      const p = e.playerPoolEntry?.player || {};
      const proj = (p.stats || []).find((s) => s.statSourceId === 1 && s.scoringPeriodId === scoringPeriodId);
      const g = games[p.proTeamId];
      return {
        name: p.fullName,
        slot: SLOT[e.lineupSlotId] || String(e.lineupSlotId),
        slotId: e.lineupSlotId,
        pos: POS[p.defaultPositionId] || '',
        pts: round2(e.playerPoolEntry?.appliedStatTotal || 0),
        proj: round2(proj?.appliedTotal || 0),
        team: g?.abbr || '',
        game: g ? { state: g.state, detail: g.detail, opp: g.opp, score: g.score } : { state: 'bye', detail: 'BYE', opp: '', score: '' },
        injury: e.injuryStatus && e.injuryStatus !== 'ACTIVE' && e.injuryStatus !== 'NORMAL' ? e.injuryStatus : null,
      };
    })
    .sort((a, b) => SLOT_ORDER.indexOf(a.slotId) - SLOT_ORDER.indexOf(b.slotId));
  const live = side.totalPointsLive ?? side.totalPoints ?? 0;
  const proj = side.totalProjectedPointsLive ?? side.totalProjectedPoints ?? live;
  return {
    teamId: side.teamId,
    live: round2(live),
    proj: round2(Math.max(proj, live)),
    espnWinProb: side.winProbability ?? null,
    yetToPlay: players.filter((p) => p.game.state === 'pre').length,
    playing: players.filter((p) => p.game.state === 'in').length,
    players,
  };
}

export function transform({ league, scoreboard, nfl }) {
  const ss = league.settings.scheduleSettings;
  const week = league.status.currentMatchupPeriod;
  const scoringPeriodId = league.status.latestScoringPeriod;
  const games = nflGameMap(nfl);

  const teams = league.teams.map((t) => {
    const o = t.record?.overall || {};
    return {
      id: t.id,
      name: (t.name || `${t.location || ''} ${t.nickname || ''}`).trim(),
      abbrev: t.abbrev,
      logo: t.logo || null,
      wins: o.wins || 0, losses: o.losses || 0, ties: o.ties || 0,
      pf: round2(o.pointsFor || 0),
      espnSeed: t.playoffSeed ?? null,
    };
  });

  const matchups = (scoreboard.schedule || [])
    .filter((m) => m.matchupPeriodId === week)
    .map((m) => ({
      id: m.id,
      decided: m.winner && m.winner !== 'UNDECIDED',
      home: sideFromRaw(m.home, scoringPeriodId, games),
      away: sideFromRaw(m.away, scoringPeriodId, games),
    }));

  // Is every starter's NFL game over? (live scores then final, even before ESPN marks winner)
  for (const m of matchups) {
    const sides = [m.home, m.away].filter(Boolean);
    m.final = m.decided || sides.every((s) => s.players.every((p) => p.game.state === 'post' || p.game.state === 'bye'));
    for (const s of sides) s.remaining = m.final ? 0 : round2(Math.max(0, s.proj - s.live));
    // Player rows are only needed to work out game status; keep the payload light.
    for (const s of sides) delete s.players;
  }

  return {
    league: {
      id: league.id,
      name: league.settings.name,
      season: league.seasonId,
      week,
      regSeasonWeeks: ss.matchupPeriodCount,
      playoffTeams: ss.playoffTeamCount,
      tiebreak: ss.playoffSeedingRule,
    },
    teams,
    matchups,
  };
}

function summarizeNfl(nfl) {
  return (nfl?.events || []).map((e) => {
    const c = e.competitions[0];
    const home = c.competitors.find((t) => t.homeAway === 'home') || c.competitors[0];
    const away = c.competitors.find((t) => t.homeAway === 'away') || c.competitors[1];
    return { start: e.date, state: e.status.type.state, detail: e.status.type.shortDetail, away: `${away.team.abbreviation} ${away.score}`, home: `${home.team.abbreviation} ${home.score}` };
  });
}

// ---------- seeding ----------

// teams: [{id, w (wins incl. 0.5 ties), pf}] -> ordered array of {id, seed, via}
export function seedTeams(teams, playoffTeams) {
  const byRecord = [...teams].sort((a, b) => b.w - a.w || b.pf - a.pf || a.id - b.id);
  const recordSeeds = Math.min(RULES.recordSeeds, playoffTeams);
  const top = byRecord.slice(0, recordSeeds).map((t, i) => ({ ...t, seed: i + 1, via: 'record' }));
  const rest = byRecord.slice(recordSeeds).sort((a, b) => b.pf - a.pf || a.id - b.id);
  const pointsSeeds = Math.max(0, playoffTeams - recordSeeds);
  const pts = rest.slice(0, pointsSeeds).map((t, i) => ({ ...t, seed: recordSeeds + i + 1, via: 'points' }));
  const out = rest.slice(pointsSeeds).sort((a, b) => b.w - a.w || b.pf - a.pf || a.id - b.id).map((t) => ({ ...t, seed: null, via: null }));
  return [...top, ...pts, ...out];
}

// Last place (the Karate Zone): worst record, ties go to fewer points for.
export function lastPlace(teams) {
  return [...teams].sort((a, b) => a.w - b.w || a.pf - b.pf || b.id - a.id)[0].id;
}

// ---------- race ----------

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rng) {
  let u = 0; while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

export function computeRace(p) {
  const { teams, matchups, league } = p;
  const P = league.playoffTeams;
  const byes = Math.max(0, 2 ** Math.ceil(Math.log2(P)) - P);
  const raceLive = league.week <= league.regSeasonWeeks;
  // Only this week's games are simulated: the race is exact in the final week.
  const isFinalWeek = league.week === league.regSeasonWeeks;

  const idx = Object.fromEntries(teams.map((t, i) => [t.id, i]));
  const baseW = teams.map((t) => t.wins + 0.5 * t.ties);
  const basePF = teams.map((t) => t.pf);
  // ESPN updates records once a matchup is processed; don't double count.
  const games = raceLive ? matchups.filter((m) => m.home && m.away && !m.decided) : [];

  const outcome = (liveA, liveB) => (liveA > liveB ? 1 : liveA < liveB ? 0 : 0.5);

  // "As it stands": current live scores
  const nowW = [...baseW], nowPF = [...basePF];
  const projW = [...baseW], projPF = [...basePF];
  for (const g of games) {
    const a = idx[g.home.teamId], b = idx[g.away.teamId];
    // Level scores (e.g. 0-0 before kickoff) count as no result yet, not a tie.
    if (g.home.live !== g.away.live) { const r = outcome(g.home.live, g.away.live); nowW[a] += r; nowW[b] += 1 - r; }
    nowPF[a] += g.home.live; nowPF[b] += g.away.live;
    const rp = outcome(g.home.proj, g.away.proj);
    projW[a] += rp; projW[b] += 1 - rp; projPF[a] += g.home.proj; projPF[b] += g.away.proj;
  }
  const mk = (W, PF) => teams.map((t, i) => ({ id: t.id, w: W[i], pf: round2(PF[i]) }));
  const now = seedTeams(mk(nowW, nowPF), P);
  const proj = seedTeams(mk(projW, projPF), P);

  // Monte Carlo
  const N = RULES.sims;
  const rng = mulberry32(12345);
  const n = teams.length;
  const inCount = new Array(n).fill(0);
  const byeCount = new Array(n).fill(0);
  const ptsSpotCount = new Array(n).fill(0);
  const seedCount = teams.map(() => new Array(P + 1).fill(0));
  const winCount = new Array(n).fill(0);
  const inIfWin = new Array(n).fill(0), inIfLoss = new Array(n).fill(0), lossCount = new Array(n).fill(0);
  const dkkCount = new Array(n).fill(0);
  const lastCount = new Array(n).fill(0), lastIfWin = new Array(n).fill(0), lastIfLoss = new Array(n).fill(0);
  const W = new Array(n), PF = new Array(n), won = new Array(n);
  // Per-sim record for the "what do I need?" helper.
  const recordSeedsN = Math.min(RULES.recordSeeds, P);
  const G = games.length;
  const simScore = new Float32Array(N * n), simIn = new Uint8Array(N * n), simHomeWin = new Uint8Array(N * G);
  const simW = new Float32Array(N * n), simPtsSeed = new Int8Array(N).fill(-1), simLastRec = new Int8Array(N).fill(-1);

  for (let s = 0; s < N; s++) {
    for (let i = 0; i < n; i++) { W[i] = baseW[i]; PF[i] = basePF[i]; won[i] = null; }
    for (const g of games) {
      const a = idx[g.home.teamId], b = idx[g.away.teamId];
      const fa = g.home.live + g.home.remaining + (g.home.remaining > 0 ? RULES.K * Math.sqrt(g.home.remaining) * gauss(rng) : 0);
      const fb = g.away.live + g.away.remaining + (g.away.remaining > 0 ? RULES.K * Math.sqrt(g.away.remaining) * gauss(rng) : 0);
      const A = Math.max(fa, g.home.live - 5), B = Math.max(fb, g.away.live - 5);
      const r = outcome(A, B);
      W[a] += r; W[b] += 1 - r; PF[a] += A; PF[b] += B;
      won[a] = r === 1; won[b] = r === 0;
      simScore[s * n + a] = A; simScore[s * n + b] = B;
      simHomeWin[s * G + games.indexOf(g)] = r === 1 ? 1 : 0;
    }
    const simTeams = teams.map((t, i) => ({ id: t.id, w: W[i], pf: PF[i] }));
    const seeded = seedTeams(simTeams, P);
    const li = idx[lastPlace(simTeams)];
    lastCount[li]++;
    if (won[li] === true) lastIfWin[li]++; else if (won[li] === false) lastIfLoss[li]++;
    const inSet = new Set();
    for (const t of seeded) {
      if (t.seed == null) continue;
      const i = idx[t.id];
      inSet.add(i); inCount[i]++; seedCount[i][t.seed]++;
      if (t.seed <= byes) byeCount[i]++;
      if (t.via === 'points') ptsSpotCount[i]++;
    }
    // Dancing Karate Kid: last place still makes the playoffs (via the points seed).
    if (inSet.has(li)) dkkCount[li]++;
    for (const i of inSet) simIn[s * n + i] = 1;
    for (let i = 0; i < n; i++) simW[s * n + i] = W[i];
    for (const t of seeded) {
      if (t.via === 'points') simPtsSeed[s] = idx[t.id];
      if (t.seed === recordSeedsN) simLastRec[s] = idx[t.id];
    }
    for (let i = 0; i < n; i++) {
      if (won[i] === true) { winCount[i]++; if (inSet.has(i)) inIfWin[i]++; }
      else if (won[i] === false) { lossCount[i]++; if (inSet.has(i)) inIfLoss[i]++; }
    }
  }

  // Certainty (not just simulation): top-5 by record locked, or everything final.
  const allFinal = games.every((g) => g.final);
  const minW = [...baseW], maxW = [...baseW];
  for (const g of games) {
    for (const s of [g.home, g.away]) {
      const i = idx[s.teamId];
      if (g.final) {
        const other = s === g.home ? g.away : g.home;
        const r = outcome(s.live, other.live);
        minW[i] += r; maxW[i] += r;
      } else maxW[i] += 1;
    }
  }
  const recordSeeds = Math.min(RULES.recordSeeds, P);
  const locks = teams.map((t, i) => {
    const rivalsAtOrAbove = teams.filter((_, j) => j !== i && maxW[j] >= minW[i]).length;
    const rivalsSurelyAbove = teams.filter((_, j) => j !== i && minW[j] > maxW[i]).length;
    return {
      clinchedTop: rivalsAtOrAbove < recordSeeds,     // guaranteed a record seed
      clinchedBye: rivalsAtOrAbove < byes,
      outOfRecord: rivalsSurelyAbove >= recordSeeds,  // can only get in via points
    };
  });

  const nowSeed = Object.fromEntries(now.map((t) => [t.id, t]));
  const projSeed = Object.fromEntries(proj.map((t) => [t.id, t]));

  const table = teams.map((t, i) => {
    const pct = inCount[i] / N;
    const lock = locks[i];
    let status;
    if (lock.clinchedTop || (allFinal && pct === 1)) status = 'clinched';
    else if (allFinal && pct === 0) status = 'eliminated';
    else if (pct >= 0.995) status = 'lock';
    else if (pct <= 0.005) status = 'longshot';
    else status = nowSeed[t.id].seed ? 'in' : 'out';
    const game = games.find((g) => g.home.teamId === t.id || g.away.teamId === t.id);
    return {
      id: t.id,
      record: `${t.wins}-${t.losses}${t.ties ? '-' + t.ties : ''}`,
      pfBase: t.pf,
      nowW: nowW[i], nowPF: round2(nowPF[i]), nowSeed: nowSeed[t.id].seed, nowVia: nowSeed[t.id].via,
      projW: projW[i], projPF: round2(projPF[i]), projSeed: projSeed[t.id].seed, projVia: projSeed[t.id].via,
      playoffPct: pct,
      byePct: byeCount[i] / N,
      pointsSpotPct: ptsSpotCount[i] / N,
      winPct: game && !game.final ? winCount[i] / N : null,
      ifWin: winCount[i] ? inIfWin[i] / winCount[i] : null,
      ifLoss: lossCount[i] ? inIfLoss[i] / lossCount[i] : null,
      seedPct: seedCount[i].slice(1).map((c) => c / N),
      lastPct: lastCount[i] / N,
      lastIfWin: winCount[i] ? lastIfWin[i] / winCount[i] : null,
      lastIfLoss: lossCount[i] ? lastIfLoss[i] / lossCount[i] : null,
      clinchedBye: lock.clinchedBye,
      outOfRecord: lock.outOfRecord,
      status,
    };
  });

  // "What do I need?": up to three plain-English conditions per team still in the hunt.
  const needs = {};
  for (const r of table) {
    if (r.status === 'clinched' || r.status === 'eliminated') continue;
    const i = idx[r.id];
    const gi = games.findIndex((g) => g.home.teamId === r.id || g.away.teamId === r.id);
    const list = [];
    if (gi < 0 || games[gi].final) { needs[r.id] = { pct: r.playoffPct, items: [{ kind: 'final', pct: r.playoffPct }] }; continue; }
    const g = games[gi], isHome = g.home.teamId === r.id, opp = isHome ? g.away.teamId : g.home.teamId, side = isHome ? g.home : g.away;
    const iWon = (sIdx) => simHomeWin[sIdx * G + gi] === (isHome ? 1 : 0);
    // 1. Own matchup
    list.push({ kind: 'win', opp, ifWin: r.ifWin, ifLoss: r.ifLoss, winPct: r.winPct });
    // Bullets 2-3 are conditioned on the result that still leaves something to say:
    // after a win normally, or after a loss when a win already locks it up (the backup plan).
    const winLocks = (r.ifWin ?? 0) >= 0.995;
    const needWin = !winLocks && (r.ifWin ?? 0) >= (r.ifLoss ?? 0);
    const scenario = winLocks ? 'loss' : needWin ? 'win' : 'any';
    const cond = [];
    for (let k = 0; k < N; k++) {
      const w = iWon(k);
      if (scenario === 'any' || (scenario === 'win' && w) || (scenario === 'loss' && !w)) cond.push(k);
    }
    const base = cond.length ? cond.reduce((acc, k) => acc + simIn[k * n + i], 0) / cond.length : 0;
    // 2. Points target: lowest 10-pt score band where they make it at least half the time.
    if (cond.length > 200 && base > 0.02 && base < 0.98) {
      const sc = cond.map((k) => [simScore[k * n + i], simIn[k * n + i]]).sort((x, y) => x[0] - y[0]);
      const q = Math.floor(sc.length / 4);
      const lowRate = sc.slice(0, q).reduce((acc, x) => acc + x[1], 0) / q;
      const highRate = sc.slice(-q).reduce((acc, x) => acc + x[1], 0) / q;
      if (highRate - lowRate > 0.2) {
        let target = null;
        for (let t = Math.floor(sc[0][0] / 5) * 5; t <= sc[sc.length - 1][0]; t += 5) {
          const band = sc.filter((x) => x[0] >= t && x[0] < t + 10);
          if (band.length >= 30 && band.reduce((acc, x) => acc + x[1], 0) / band.length >= 0.5) { target = t; break; }
        }
        if (target != null) {
          // Who takes the spot when they miss: the points-seed team, or a same-record team
          // that beats them on points for to the last record seed.
          const tally = new Map(); let misses = 0;
          for (const k of cond) {
            if (simIn[k * n + i]) continue;
            misses++;
            const ps = simPtsSeed[k], lr = simLastRec[k];
            if (ps >= 0 && ps !== i) tally.set(ps, (tally.get(ps) || 0) + 1);
            if (lr >= 0 && lr !== i && simW[k * n + lr] === simW[k * n + i]) tally.set(lr, (tally.get(lr) || 0) + 1);
          }
          // Only rivals they can realistically catch: they finish ahead on points for in 5%+ of these outcomes.
          const catchable = (j) => {
            let ahead = 0;
            for (const k of cond) if (basePF[i] + simScore[k * n + i] > basePF[j] + simScore[k * n + j]) ahead++;
            return ahead / cond.length >= 0.05;
          };
          const rivals = [...tally.entries()].filter(([j, c]) => misses && c / misses >= 0.1 && catchable(j))
            .sort((x, y) => y[1] - x[1]).slice(0, 3).map(([j]) => ({ id: teams[j].id, pf: round2(nowPF[j]) }));
          list.push({ kind: 'points', target, live: side.live, proj: side.proj, scenario, rivals });
        }
      }
    }
    // 3. The other game that swings their odds the most (in the same scenario).
    let best = null;
    if (base < 0.995) games.forEach((og, j) => {
      if (j === gi || og.final) return;
      let hw = 0, hwIn = 0, aw = 0, awIn = 0;
      for (const k of cond) { if (simHomeWin[k * G + j]) { hw++; hwIn += simIn[k * n + i]; } else { aw++; awIn += simIn[k * n + i]; } }
      if (hw < 50 || aw < 50) return;
      const ph = hwIn / hw, pa = awIn / aw, swing = Math.abs(ph - pa);
      if (!best || swing > best.swing) best = { swing, rootFor: ph > pa ? og.home.teamId : og.away.teamId, against: ph > pa ? og.away.teamId : og.home.teamId, good: Math.max(ph, pa), bad: Math.min(ph, pa) };
    });
    if (best && best.swing >= 0.08) list.push({ kind: 'root', rootFor: best.rootFor, against: best.against, good: best.good, bad: best.bad, scenario });
    needs[r.id] = { pct: r.playoffPct, items: list.slice(0, 3) };
  }

  // Points race for the last seed: every team with its live and projected PF.
  // The page filters to teams outside the record seeds for the view it shows.
  const pointsRace = table.map((r) => {
    const g = games.find((x) => x.home.teamId === r.id || x.away.teamId === r.id);
    const side = g ? (g.home.teamId === r.id ? g.home : g.away) : null;
    return { id: r.id, pf: r.nowPF, live: side?.live ?? 0, remaining: side?.remaining ?? 0, projPF: r.projPF, pointsSpotPct: r.pointsSpotPct, playoffPct: r.playoffPct };
  });
  const recordIds = (list) => list.filter((t) => t.via === 'record').map((t) => t.id);

  return {
    byes, allFinal, isFinalWeek, raceLive, sims: N, table, pointsRace,
    standingsNow: now.map((t) => t.id), standingsProj: proj.map((t) => t.id),
    needs,
    recordIdsNow: recordIds(now), recordIdsProj: recordIds(proj),
    lastNow: lastPlace(mk(nowW, nowPF)), lastProj: lastPlace(mk(projW, projPF)),
    dkk: {
      pct: dkkCount.reduce((a, c) => a + c, 0) / N,
      byTeam: teams.map((t, i) => ({ id: t.id, pct: dkkCount[i] / N })).filter((x) => x.pct > 0).sort((a, b) => b.pct - a.pct),
      now: now.some((t) => t.id === lastPlace(mk(nowW, nowPF)) && t.seed != null),
      proj: proj.some((t) => t.id === lastPlace(mk(projW, projPF)) && t.seed != null),
    },
  };
}

export function buildPayload(raw) {
  const p = transform(raw);
  p.race = computeRace(p);
  p.generatedAt = new Date().toISOString();
  return p;
}
