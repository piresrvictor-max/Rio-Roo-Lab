// Shiva League live dashboard - page renderer. Polls /api/league every 30s.
(function () {
  const REFRESH_MS = 30000;
  const state = { data: null, err: null, open: new Set(), lastOk: null, mode: 'proj', myTeam: null };
  try { const m = +localStorage.getItem('shiva-team'); if (m) state.myTeam = m; } catch (e) {}
  try { if (localStorage.getItem('shiva-mode') === 'live') state.mode = 'live'; } catch (e) {}
  if (location.hash === '#live') state.mode = 'live';
  if (location.hash === '#projected') state.mode = 'proj';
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

  function chip(row, isOut) {
    const bye = row.clinchedBye ? ' · bye' : '';
    const proj = state.mode === 'proj';
    if (row.status === 'in' || row.status === 'out') {
      return isOut
        ? `<span class="chip out">○ ${proj ? 'Projected out' : 'Out right now'}</span>`
        : `<span class="chip in">● ${proj ? 'Projected in' : 'In right now'}</span>`;
    }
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
    const proj = state.mode === 'proj';
    const team = Object.fromEntries(d.teams.map((t) => [t.id, t]));
    const row = Object.fromEntries(race.table.map((r) => [r.id, r]));
    const gameOf = (id) => d.matchups.find((m) => m.home?.teamId === id || m.away?.teamId === id);
    // Mode-specific view of each team: seed, route in, PF and this week's score.
    const V = (r) => proj
      ? { seed: r.projSeed, via: r.projVia, pf: r.projPF }
      : { seed: r.nowSeed, via: r.nowVia, pf: r.nowPF };
    const order = proj ? race.standingsProj : race.standingsNow;
    const recordIds = new Set(proj ? race.recordIdsProj : race.recordIdsNow);
    const recordSeeds = recordIds.size;
    const lastId = proj ? race.lastProj : race.lastNow;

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
      ${state.err ? `<div class="banner">${esc(state.err)}</div>` : ''}
      <div class="tabs" role="tablist">
        <button role="tab" data-mode="proj" aria-selected="${proj}" class="${proj ? 'on' : ''}"><span class="rec-badge">Recommended</span>Projected finals<small>If every team hits ESPN's live projection</small></button>
        <button role="tab" data-mode="live" aria-selected="${!proj}" class="${!proj ? 'on' : ''}">Live scores<small>If every game ended right now</small></button>
      </div>`;

    // ---- standings
    const rows = [];
    const inIds = order.slice(0, league.playoffTeams);
    const outIds = order.slice(league.playoffTeams).sort((a, b) => (a === lastId) - (b === lastId) || row[b].playoffPct - row[a].playoffPct || V(row[b]).pf - V(row[a]).pf);
    [...inIds, ...outIds].forEach((id, i) => {
      const r = row[id], t = team[id], g = gameOf(id), v = V(r);
      if (i === recordSeeds) rows.push(`<tr class="cut"><td colspan="8"><div class="cutline"><span class="full">Seed ${recordSeeds + 1} · most points for among everyone below</span><span class="short">Seed ${recordSeeds + 1} · most points for</span></div></td></tr>`);
      if (i === league.playoffTeams) rows.push(`<tr class="cut"><td colspan="8"><div class="cutline out">Out of the playoffs</div></td></tr>`);
      let wk = '<span class="wk">–</span>';
      if (g && g.home && g.away) {
        const me = g.home.teamId === id ? g.home : g.away, op = g.home.teamId === id ? g.away : g.home;
        const a = proj ? me.proj : me.live, b = proj ? op.proj : op.live;
        const cls = a > b ? 'lead' : a < b ? 'trail' : '';
        wk = `<span class="wk num"><b class="${cls}">${f1(a)}</b>–${f1(b)}${proj && !g.final ? ' <span class="opp">proj</span>' : ''} <span class="opp">vs ${esc(team[op.teamId].name)}${g.final ? ' · Final' : ''}</span></span>`;
      }
      const isOut = v.seed == null;
      let rw = t.wins, rl = t.losses, rt = t.ties, changed = false;
      if (g && g.home && g.away && !g.decided) {
        const me = g.home.teamId === id ? g.home : g.away, op = g.home.teamId === id ? g.away : g.home;
        const a = proj ? me.proj : me.live, b = proj ? op.proj : op.live;
        if (a > b) { rw++; changed = true; } else if (a < b) { rl++; changed = true; } else if (proj) { rt++; changed = true; }
      }
      const recNow = `${rw}-${rl}${rt ? '-' + rt : ''}`;
      const ifs = r.ifWin != null && r.status !== 'clinched' && r.status !== 'eliminated'
        ? `<span class="ifs">W <b>${pct(r.ifWin)}</b> · L <b>${pct(r.ifLoss)}</b></span>` : '<span class="ifs">–</span>';
      const kz = id === lastId;
      rows.push(`<tr class="${v.via === 'points' ? 'pts' : ''} ${isOut ? 'outrow' : ''} ${kz ? 'karate' : ''}">
        <td class="seed num">${v.seed ?? ''}</td>
        <td class="team">${esc(t.name)}${v.via === 'points' ? '<small>Points seed</small>' : ''}${kz ? '<span class="kz-tag">🥋 Karate Zone</span>' : ''}<span class="chip-m">${chip(r, isOut)}</span></td>
        <td class="r num rec">${recNow}${changed ? `<small>was ${r.record}</small>` : ''}</td>
        <td class="r num pf">${fPF(v.pf)}</td>
        <td class="hide-sm">${wk}</td>
        <td class="r"><div class="pct num"><div class="bar"><i style="width:${(r.playoffPct * 100).toFixed(1)}%"></i></div><b>${pct(r.playoffPct)}</b></div></td>
        <td class="r hide-sm">${ifs}</td>
        <td class="r st">${chip(r, isOut)}</td>
      </tr>`);
    });
    const standings = `
      <section class="card">
        <h2>${proj ? 'Playoff picture on projected final scores' : 'Playoff picture if it ended right now'}</h2>
        <p class="sub">${proj
          ? "Every matchup decided by ESPN's live projected totals, which update as games are played."
          : 'Every matchup decided by the current live score.'} Seeds 1–${recordSeeds} by record (ties broken by points for). Seed ${recordSeeds + 1} goes to the most points for among everyone else. Playoff odds are the same on both tabs: ${race.sims.toLocaleString()} simulations of the rest of the week from the live scores and projections.</p>
        <table class="std">
          <thead><tr><th>#</th><th>Team</th><th class="r">Record</th><th class="r">${proj ? 'PF (proj.)' : 'PF'}</th><th class="hide-sm">${proj ? 'Projected final' : 'This week'}</th><th class="r">Playoff odds</th><th class="r hide-sm">If win / lose</th><th class="r st">Status</th></tr></thead>
          <tbody>${rows.join('')}</tbody>
        </table>
      </section>`;


    // ---- "What does my team need?" helper
    const needs = race.needs || {};
    const eligible = race.table.filter((r) => needs[r.id]).map((r) => r.id).sort((a, b) => team[a].name.localeCompare(team[b].name));
    const nm = (id) => `<b>${esc(team[id].name)}</b>`;
    const bulletText = (b) => {
      if (b.kind === 'final') return `Your game is final. You're at ${pct(b.pct)} — it's up to the other games now.`;
      if (b.kind === 'win') {
        if (b.ifWin >= 0.995 && b.ifLoss >= 0.995) return `You're in no matter what happens against ${nm(b.opp)}. Relax.`;
        // A loss that (nearly) ends it gets said plainly.
        const cooked = b.ifLoss != null && b.ifLoss < 0.05
          ? (b.ifLoss === 0 ? ` Lose and you're cooked. Sorry bud.` : ` Lose and you're basically cooked (${pct(b.ifLoss)} chance). Sorry bud.`)
          : null;
        if (b.ifWin >= 0.995) return `Beat ${nm(b.opp)} and you're in. That's it. (You have a ${pct(b.winPct)} chance to win.)${cooked || ''}`;
        if (b.ifWin < 0.005) return `Honestly, it would take a miracle: even beating ${nm(b.opp)} leaves you under 1%.`;
        if (cooked) return `Beat ${nm(b.opp)}: a win puts you at <b>${pct(b.ifWin)}</b>.${cooked}`;
        return `Beat ${nm(b.opp)}. A win puts you at <b>${pct(b.ifWin)}</b>; a loss drops you to <b>${pct(b.ifLoss)}</b>.`;
      }
      const pre = b.scenario === 'loss' ? 'If you lose, ' : b.scenario === 'win' ? 'Along with the win, ' : '';
      if (b.kind === 'points') {
        const riv = (b.rivals || []).map((x) => `${nm(x.id)} (${fPF(x.pf)} PF)`);
        const rivText = riv.length ? ` Teams to keep pace with or outscore: ${riv.length > 1 ? riv.slice(0, -1).join(', ') + ' and ' + riv[riv.length - 1] : riv[0]}.` : '';
        return `${pre}${pre ? 's' : 'S'}core about <b>${b.target}+ points</b> this week to stay in the points race (you have ${f1(b.live)}, ESPN projects ${f1(b.proj)}).${rivText}`;
      }
      if (b.kind === 'root') return `${pre}${pre ? 'r' : 'R'}oot for ${nm(b.rootFor)} to beat ${nm(b.against)} — that's <b>${pct(b.good)}</b> for you instead of ${pct(b.bad)}.`;
      return '';
    };
    let needBody;
    const mine = state.myTeam && team[state.myTeam] ? state.myTeam : null;
    if (!mine) needBody = '<p class="need-empty">Pick a team to see its path.</p>';
    else if (!needs[mine]) {
      const st = row[mine].status;
      needBody = `<p class="need-empty">${esc(team[mine].name)} ${st === 'clinched' ? 'has already clinched a playoff spot. Nothing to worry about.' : st === 'eliminated' ? 'has been eliminated. Focus on staying out of the Karate Zone.' : 'has no open path to show right now.'}</p>`;
    } else {
      const nd = needs[mine];
      needBody = `<div class="need-head"><span>${esc(team[mine].name)}</span><b class="num">${pct(nd.pct)}</b><small>to make the playoffs</small></div>
        <ul class="need-list">${nd.items.map((b) => `<li>${bulletText(b)}</li>`).join('')}</ul>`;
    }
    const needCard = `
      <section class="card need-card">
        <h2>What does my team need?</h2>
        <p class="sub">Not understanding the functionality? Historically have issues with concepts above elementary levels? Put your team below to see what you need to happen to make playoffs.</p>
        <select class="need-pick" aria-label="Pick your team">
          <option value="">Pick your team…</option>
          ${eligible.map((id) => `<option value="${id}" ${id === mine ? 'selected' : ''}>${esc(team[id].name)}</option>`).join('')}
        </select>
        ${needBody}
      </section>`;

    // ---- Karate Zone: last place takes three karate lessons
    const kzTeam = team[lastId], kzRow = row[lastId], kzGame = gameOf(lastId);
    let kzScore = '';
    if (kzGame && kzGame.home && kzGame.away) {
      const me = kzGame.home.teamId === lastId ? kzGame.home : kzGame.away, op = kzGame.home.teamId === lastId ? kzGame.away : kzGame.home;
      const a = proj ? me.proj : me.live, b = proj ? op.proj : op.live;
      kzScore = `<span class="num">${f1(a)}–${f1(b)}${proj && !kzGame.final ? ' projected' : kzGame.final ? ' final' : ' live'} vs ${esc(team[op.teamId].name)}</span>`;
    }
    const atRisk = race.table.filter((r) => r.lastPct >= 0.005 || r.id === lastId).sort((a, b) => b.lastPct - a.lastPct);
    const riskRows = atRisk.map((r) => {
      const t = team[r.id];
      const cond = r.lastIfWin != null && r.lastIfLoss != null && Math.abs(r.lastIfWin - r.lastIfLoss) >= 0.01
        ? `<span class="ifs">W <b>${pct(r.lastIfWin)}</b> · L <b>${pct(r.lastIfLoss)}</b></span>` : '<span class="ifs"></span>';
      return `<div class="kz-row ${r.id === lastId ? 'on' : ''}">
        <div class="nm">${esc(t.name)}<small class="num">${r.record} · ${fPF(V(r).pf)} PF${proj ? ' proj.' : ''}</small></div>
        <div class="kz-bar"><i style="width:${(r.lastPct * 100).toFixed(1)}%"></i></div>
        <b class="num">${pct(r.lastPct)}</b>
        ${cond}
      </div>`;
    }).join('');
    const karateCard = `
      <section class="card karate-card">
        <div class="kz-head">
          <div>
            <h2>🥋 Karate Zone</h2>
          </div>
        </div>
        <div class="kz-top">
          <div class="kz-left">
        <div class="kz-now">
          <div class="kz-label">${proj ? 'Projected to finish last' : 'In the Karate Zone right now'}</div>
          <div class="kz-team">${kzTeam.logo ? `<img src="${esc(kzTeam.logo)}" alt="" referrerpolicy="no-referrer" onerror="this.style.display='none'">` : ''}${esc(kzTeam.name)}</div>
          <div class="kz-meta">${kzRow.record} · ${fPF(V(kzRow).pf)} PF${proj ? ' proj.' : ''}${kzScore ? ' · ' + kzScore : ''}</div>
          <div class="kz-odds"><b class="num">${pct(kzRow.lastPct)}</b> chance they're still here when the week ends</div>
        </div>
        ${(() => {
          const k = race.dkk, happening = proj ? k.proj : k.now, top = k.byTeam[0];
          const who = top ? `Most likely kid: <b>${esc(team[top.id].name)}</b> (${pct(top.pct)})` : 'No team has a realistic path to doing both.';
          return `<div class="dkk ${happening ? 'live' : ''}">
            <div class="dkk-icon" aria-hidden="true">🥋💃</div>
            <div class="dkk-body">
              <div class="dkk-title">Dancing Karate Kid watch</div>
              <div class="dkk-text">Chance that last place still sneaks into the playoffs on points: <b class="num">${pct(k.pct)}</b>. ${who}.</div>
              <div class="dkk-status">${happening
                ? `It's happening ${proj ? 'on projections' : 'right now'}: ${esc(kzTeam.name)} is in last place <i>and</i> in the playoffs.`
                : `${proj ? 'On projections' : 'Right now'}: not happening.`}</div>
            </div>
            <div class="dkk-pct num">${pct(k.pct)}</div>
          </div>`;
        })()}
          </div>
          <figure class="kz-photo">
            <img src="/karate.jpg" alt="Three league members in karate gis and black belts, fists raised, in a dojo" loading="lazy">
            <figcaption>The contenders, battling to stay out of the Karate Zone</figcaption>
          </figure>
        </div>
        <div class="kz-list">
          <div class="kz-cols"><span>Chance of ending in the Karate Zone</span><span>If win / lose</span></div>
          ${riskRows}
        </div>
      </section>`;

    // ---- points race (dumbbell on a points-for axis; dot plot, so no zero baseline needed)
    const key = proj ? 'projPF' : 'pf';
    const pr = race.pointsRace.filter((p) => !recordIds.has(p.id)).sort((a, b) => b[key] - a[key]);
    let raceHtml = '<p class="sub">No points race this week.</p>';
    if (pr.length) {
      const lo = Math.min(...pr.map((p) => p.pf)), hi = Math.max(...pr.map((p) => Math.max(p.pf, p.projPF)));
      const pad = Math.max(10, (hi - lo) * 0.06);
      const min = Math.floor((lo - pad) / 25) * 25, max = Math.ceil((hi + pad) / 25) * 25;
      const x = (v) => ((v - min) / (max - min)) * 100;
      const leaderPF = pr[0][key];
      const step = [25, 50, 100, 200, 500].find((st) => (max - min) / st <= 6) || 1000;
      const ticks = [];
      for (let v = Math.ceil(min / step) * step; v <= max; v += step) ticks.push(`<span style="left:${x(v)}%">${v.toLocaleString()}</span>`);
      raceHtml = `
        <div class="legend"><span><i class="k now"></i>Points for now</span><span><i class="k proj"></i>Projected after this week</span><span><i class="k cut"></i>${proj ? 'Projected leader' : 'Current leader'}</span></div>
        ${pr.map((p, i) => {
          const t = team[p.id];
          const gap = p[key] - leaderPF;
          const sub = i === 0 ? (proj ? 'Projected to lead' : 'Leads the race') : `${fPF(Math.abs(gap))} back${proj ? ' on projections' : ''}`;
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
        <p class="sub">Everyone outside the top ${recordSeeds} on record ${proj ? 'on projections' : 'right now'}, ranked by season points for including this week's ${proj ? 'projected' : 'live'} points. The percentage is each team's chance of getting in through the points seed.</p>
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
      return `<div class="mu ${swing ? 'stakes' : ''}">
        ${lines}
        <div class="wp"><i style="flex:${Math.max(wpH, 0.001)}"></i><i style="flex:${Math.max(1 - wpH, 0.001)}"></i></div>
        <div class="wpl num"><span>${m.final ? '' : pct(wpH) + ' to win'}</span><span>${m.final ? 'Final' : `Yet to play ${m.home.yetToPlay}–${m.away.yetToPlay} · playing ${m.home.playing}–${m.away.playing}`}</span><span>${m.final ? '' : pct(1 - wpH)}</span></div>
        ${tags ? `<div class="tags">${tags}</div>` : ''}
        
      </div>`;
    }).join('');
    const matchupsCard = `<section class="card"><h2>Week ${league.week} matchups</h2><p class="sub">Win chances come from the same simulation as the playoff odds. A highlighted border means the result moves someone's playoff odds.</p><div class="mgrid">${mcards}</div></section>`;


    const foot = `<p class="foot"><b>House rule:</b> ESPN seeds the whole bracket by record, but in this league seed ${recordSeeds + 1} goes to the team with the most points for among everyone outside the top ${recordSeeds}. This page applies that rule live. Seeds 1–${race.byes} get first-round byes. Last place (worst record, then fewest points for) takes three karate lessons. Data comes from ESPN's fantasy API and is refreshed about every 20 seconds.</p>`;

    root.innerHTML = header + standings + needCard + karateCard + pointsCard + matchupsCard + foot;
  }

  // interactions
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('.tabs button');
    if (tab) {
      state.mode = tab.dataset.mode;
      try { localStorage.setItem('shiva-mode', state.mode); } catch (err) {}
      history.replaceState(null, '', state.mode === 'proj' ? '#projected' : '#live');
      render();
      return;
    }

  });
  document.addEventListener('change', (e) => {
    if (!e.target.matches('.need-pick')) return;
    state.myTeam = +e.target.value || null;
    try { localStorage.setItem('shiva-team', state.myTeam || ''); } catch (err) {}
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
