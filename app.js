// Shiva League live dashboard - page renderer. Polls /api/league every 30s.
(function () {
  const REFRESH_MS = 30000;
  const state = { data: null, err: null, open: new Set(), lastOk: null };
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const f1 = (x) => (x == null ? '–' : Number(x).toFixed(1));
  const fPF = (x) => Number(x).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const pct = (x) => {
    if (x == null) return '–';
    if (x >= 0.9995) return '100%';
    if (x <= 0.0005) return '0%';
    if (x > 0.995) return '>99%';
    if (x < 0.005) return '<1%';
    return Math.round(x * 100) + '%';
  };

  function chip(row, byes) {
    const bye = row.clinchedBye ? ' · bye' : '';
    switch (row.status) {
      case 'clinched': return `<span class="chip clinched">✓ Clinched${bye}</span>`;
      case 'lock': return `<span class="chip lock">✓ Virtually in</span>`;
      case 'in': return `<span class="chip in">● In right now</span>`;
      case 'out': return `<span class="chip out">○ Out right now</span>`;
      case 'longshot': return `<span class="chip longshot">Long shot</span>`;
      case 'eliminated': return `<span class="chip eliminated">✕ Eliminated</span>`;
      default: return '';
    }
  }

  function render() {
    const root = $('#app');
    const d = state.data;
    if (!d) {
      root.innerHTML = `<div class="skeleton">${state.err ? esc(state.err) : 'Loading live scores…'}</div>`;
      return;
    }
    const { league, race } = d;
    const team = Object.fromEntries(d.teams.map((t) => [t.id, t]));
    const row = Object.fromEntries(race.table.map((r) => [r.id, r]));
    const gameOf = (id) => d.matchups.find((m) => m.home?.teamId === id || m.away?.teamId === id);
    const recordSeeds = race.table.filter((r) => r.nowVia === 'record').length;

    const updated = new Date(d.generatedAt);
    const header = `
      <div class="top">
        <div>
          <div class="eyebrow">${esc(league.name)} · ${league.season} · Week ${league.week}${race.isFinalWeek ? ' · Final week of the regular season' : ''}</div>
          <h1>Playoff race, live</h1>
        </div>
        <div class="live"><span class="dot ${state.err ? 'stale' : ''}"></span>
          <span>${state.err ? 'Reconnecting… showing data from ' : 'Updated '}${updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })} · refreshes every 30s</span></div>
      </div>
      ${state.err ? `<div class="banner">${esc(state.err)}</div>` : ''}`;

    // ---- standings
    const rows = [];
    const inIds = race.standingsNow.slice(0, league.playoffTeams);
    const outIds = race.standingsNow.slice(league.playoffTeams).sort((a, b) => row[b].playoffPct - row[a].playoffPct || row[b].nowPF - row[a].nowPF);
    [...inIds, ...outIds].forEach((id, i) => {
      const r = row[id], t = team[id], g = gameOf(id);
      if (i === recordSeeds) rows.push(`<tr class="cut"><td colspan="7"><div class="cutline">Seed ${recordSeeds + 1} · most points for among everyone below</div></td></tr>`);
      if (i === league.playoffTeams) rows.push(`<tr class="cut"><td colspan="7"><div class="cutline out">Out of the playoffs</div></td></tr>`);
      let wk = '<span class="wk">–</span>';
      if (g && g.home && g.away) {
        const me = g.home.teamId === id ? g.home : g.away, op = g.home.teamId === id ? g.away : g.home;
        const cls = me.live > op.live ? 'lead' : me.live < op.live ? 'trail' : '';
        wk = `<span class="wk num"><b class="${cls}">${f1(me.live)}</b>–${f1(op.live)} <span class="opp">vs ${esc(team[op.teamId].name)}${g.final ? ' · Final' : ''}</span></span>`;
      }
      const isOut = r.nowSeed == null;
      const ifs = r.ifWin != null && r.status !== 'clinched' && r.status !== 'eliminated'
        ? `<span class="ifs">W <b>${pct(r.ifWin)}</b> · L <b>${pct(r.ifLoss)}</b></span>` : '<span class="ifs">–</span>';
      rows.push(`<tr class="${r.nowVia === 'points' ? 'pts' : ''} ${isOut ? 'outrow' : ''}">
        <td class="seed num">${r.nowSeed ?? ''}</td>
        <td class="team">${esc(t.name)}<small class="num">${r.record} · ${fPF(r.nowPF)} PF${r.nowVia === 'points' ? ' · points seed' : ''}</small></td>
        <td class="hide-sm">${wk}</td>
        <td class="r"><div class="pct num"><div class="bar"><i style="width:${(r.playoffPct * 100).toFixed(1)}%"></i></div><b>${pct(r.playoffPct)}</b></div></td>
        <td class="r hide-sm">${ifs}</td>
        <td class="r">${chip(r)}</td>
      </tr>`);
    });
    const standings = `
      <section class="card">
        <h2>Playoff picture if it ended right now</h2>
        <p class="sub">Seeds 1–${recordSeeds} by record (ties broken by points for). Seed ${recordSeeds + 1} goes to the most points for among everyone else. Odds come from ${race.sims.toLocaleString()} simulations of the rest of the week using ESPN's live projections.</p>
        <table class="std">
          <thead><tr><th>#</th><th>Team</th><th class="hide-sm">This week</th><th class="r">Playoff odds</th><th class="r hide-sm">If win / lose</th><th class="r">Status</th></tr></thead>
          <tbody>${rows.join('')}</tbody>
        </table>
      </section>`;

    // ---- points race (dumbbell on a points-for axis; dot plot, so no zero baseline needed)
    const pr = race.pointsRace;
    let raceHtml = '<p class="sub">No points race this week.</p>';
    if (pr.length) {
      const lo = Math.min(...pr.map((p) => p.pf)), hi = Math.max(...pr.map((p) => Math.max(p.pf, p.projPF)));
      const pad = Math.max(10, (hi - lo) * 0.06);
      const min = Math.floor((lo - pad) / 25) * 25, max = Math.ceil((hi + pad) / 25) * 25;
      const x = (v) => ((v - min) / (max - min)) * 100;
      const leaderPF = pr[0].pf;
      const step = [25, 50, 100, 200, 500].find((st) => (max - min) / st <= 6) || 1000;
      const ticks = [];
      for (let v = Math.ceil(min / step) * step; v <= max; v += step) ticks.push(`<span style="left:${x(v)}%">${v.toLocaleString()}</span>`);
      raceHtml = `
        <div class="legend"><span><i class="k now"></i>Points for now</span><span><i class="k proj"></i>Projected after this week</span><span><i class="k cut"></i>Current leader</span></div>
        ${pr.map((p, i) => {
          const t = team[p.id];
          const gap = p.pf - leaderPF;
          const sub = i === 0 ? 'Leads the race' : `${fPF(Math.abs(gap))} back`;
          const a = Math.min(p.pf, p.projPF), b = Math.max(p.pf, p.projPF);
          return `<div class="race-row ${i === 0 ? 'leader' : ''}">
            <div class="nm">${esc(t.name)}<small class="num">${sub}${p.remaining > 0 ? ` · ${f1(p.remaining)} proj. left` : ''}</small></div>
            <div class="track">
              <div class="line6" style="left:${x(leaderPF)}%"></div>
              <div class="seg" style="left:${x(a)}%;width:${x(b) - x(a)}%"></div>
              <div class="d proj" style="left:${x(p.projPF)}%" data-tip="${esc(t.name)} · projected ${fPF(p.projPF)}"></div>
              <div class="d now" style="left:${x(p.pf)}%" data-tip="${esc(t.name)} · ${fPF(p.pf)} now (${f1(p.live)} this week)"></div>
            </div>
            <div class="odds num">${pct(p.pointsSpotPct)}<small>via points</small></div>
          </div>`;
        }).join('')}
        <div class="axis"><span></span><div class="ticks num">${ticks.join('')}</div><span></span></div>`;
    }
    const pointsCard = `
      <section class="card">
        <h2>Race for seed ${recordSeeds + 1}: most points for</h2>
        <p class="sub">Everyone outside the top ${recordSeeds} on record, ranked by season points for including this week's live points. The percentage is each team's chance of getting in through the points seed.</p>
        ${raceHtml}
      </section>`;

    // ---- matchups
    const mcards = d.matchups.filter((m) => m.home && m.away).map((m) => {
      const sides = [m.home, m.away];
      const swing = sides.some((s) => { const r = row[s.teamId]; return r.ifWin != null && r.ifWin - r.ifLoss > 0.1; });
      const rH = row[m.home.teamId];
      const wpH = m.final ? (m.home.live > m.away.live ? 1 : 0) : (rH.winPct ?? 0.5);
      const lines = sides.map((s) => {
        const t = team[s.teamId], o = s === m.home ? m.away : m.home;
        const cls = s.live > o.live ? 'winning' : s.live < o.live ? 'losing' : '';
        return `<div class="row ${cls}">
          <div class="nm">${t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'">` : ''}<span>${esc(t.name)}</span><small class="num">${row[s.teamId].record}</small></div>
          <div class="sc num">${f1(s.live)}<small>${m.final ? 'Final' : `proj ${f1(s.proj)}`}</small></div>
        </div>`;
      }).join('');
      const tags = sides.map((s) => {
        const r = row[s.teamId], t = team[s.teamId];
        if (r.status === 'clinched' || r.status === 'eliminated' || r.ifWin == null) return '';
        if (r.ifWin >= 0.995 && r.ifLoss < 0.995) return `<span class="tag"><b>${esc(t.name)}</b>: win and in · lose ${pct(r.ifLoss)}</span>`;
        if (Math.abs(r.ifWin - r.ifLoss) < 0.01) return '';
        return `<span class="tag"><b>${esc(t.name)}</b>: win ${pct(r.ifWin)} · lose ${pct(r.ifLoss)}</span>`;
      }).join('');
      const open = state.open.has(m.id);
      const roster = open ? `<div class="roster">${sides.map((s) => `<table>${s.players.map((p) => {
        const g = p.game;
        const gl = g.state === 'pre' ? `${g.opp} · ${g.detail.replace(/^\d+\/\d+ - /, '')}` : g.state === 'in' ? `${g.opp} · ${g.detail}` : g.state === 'post' ? `${g.opp} · Final ${g.score}` : 'Bye';
        return `<tr><td class="s">${esc(p.slot)}</td><td>${esc(p.name)}${p.injury ? `<span class="inj">${esc(p.injury.slice(0, 1))}</span>` : ''}<span class="g ${g.state}">${esc(gl)}</span></td><td class="p num">${f1(p.pts)}<span class="g">${f1(p.proj)}</span></td></tr>`;
      }).join('')}</table>`).join('')}</div>` : '';
      return `<div class="mu ${swing ? 'stakes' : ''}">
        ${lines}
        <div class="wp"><i style="flex:${Math.max(wpH, 0.001)}"></i><i style="flex:${Math.max(1 - wpH, 0.001)}"></i></div>
        <div class="wpl num"><span>${m.final ? '' : pct(wpH) + ' to win'}</span><span>${m.final ? 'Final' : `Yet to play ${m.home.yetToPlay}–${m.away.yetToPlay} · playing ${m.home.playing}–${m.away.playing}`}</span><span>${m.final ? '' : pct(1 - wpH)}</span></div>
        ${tags ? `<div class="tags">${tags}</div>` : ''}
        <button class="more" data-mid="${m.id}">${open ? 'Hide lineups' : 'Show lineups'}</button>
        ${roster}
      </div>`;
    }).join('');
    const matchupsCard = `<section class="card"><h2>Week ${league.week} matchups</h2><p class="sub">Win chances come from the same simulation as the playoff odds. A highlighted border means the result moves someone's playoff odds.</p><div class="mgrid">${mcards}</div></section>`;

    const nfl = (d.nflGames || []).slice().sort((a, b) => a.start.localeCompare(b.start)).map((g) =>
      `<div class="${g.state}"><span class="num">${esc(g.away)} @ ${esc(g.home)}</span><small>${esc(g.detail)}</small></div>`).join('');
    const nflCard = nfl ? `<section class="card"><h2>NFL games</h2><p class="sub">Every player's game status comes from ESPN's NFL scoreboard.</p><div class="nfl">${nfl}</div></section>` : '';

    const foot = `<p class="foot"><b>House rule:</b> ESPN seeds the whole bracket by record, but in this league seed ${recordSeeds + 1} goes to the team with the most points for among everyone outside the top ${recordSeeds}. This page applies that rule live. Seeds 1–${race.byes} get first-round byes. Data comes from ESPN's fantasy API and is refreshed about every 20 seconds.</p>`;

    root.innerHTML = header + standings + pointsCard + matchupsCard + nflCard + foot;
  }

  // interactions
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button.more');
    if (!b) return;
    const id = +b.dataset.mid;
    state.open.has(id) ? state.open.delete(id) : state.open.add(id);
    render();
  });
  const tip = document.createElement('div'); tip.id = 'tip'; document.body.appendChild(tip);
  document.addEventListener('mousemove', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) { tip.style.opacity = 0; return; }
    tip.textContent = t.dataset.tip; tip.style.opacity = 1;
    tip.style.left = Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = e.clientY + 14 + 'px';
  });

  async function load() {
    try {
      let data;
      if (window.DASH_LOADER) data = await window.DASH_LOADER();
      else {
        const r = await fetch(window.DASH_API || '/api/league', { cache: 'no-store' });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
        data = j;
      }
      state.data = data; state.err = null;
    } catch (e) {
      state.err = e.message || 'Could not load live data';
    }
    render();
  }
  let timer;
  function schedule() { clearInterval(timer); timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS); }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  window.DASH_RENDER = render;
  window.DASH_LOAD = load;
  load(); schedule();
})();
