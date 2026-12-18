// Route simulator page: field renderer, playback, code view, system map and file map.
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const DATA = JSON.parse($('repo-data').textContent);
const F = Engine.FIELD, D2R = Math.PI / 180;
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const C = {hi: css('--hi'), turn: css('--turn'), red: css('--red'), blue: css('--blue'), skills: css('--skills'),
  good: css('--good'), warn: css('--warn'), bad: css('--bad'), text: css('--text'), soft: css('--soft'), muted: css('--muted')};
const PIN = {yellow: '#F5D90A', red: '#E5484D', blue: '#3E9BF0'};
const ALLY = {Red: C.red, Blue: C.blue, Skills: C.skills, Any: C.soft};
const LIMIT = {Red: 15, Blue: 15, Skills: 60};

let project = Engine.buildProject(DATA.files);
const state = {route: 0, t: 0, playing: false, speed: 1, targets: true, sensors: false, tab: 'code', viewFile: null};
const overrides = {};
let R = null, summaries = [], world = null, worldN = -1, lineFirst = {}, timeline = [];

// ------------------------------------------------------------------ simulate
function optsFor(i) {
  const o = overrides[project.autons[i].name];
  if (!o) return {};
  return {start: {x: o.x, y: o.y, theta: o.theta}, driftPct: o.drift, imuPct: o.imu};
}
function summarise() {
  summaries = project.autons.map((a, i) => {
    const r = Engine.simulate(project, a, optsFor(i));
    return {dur: r.duration, placed: r.placed, error: r.error, motions: r.segments.length};
  });
}
function isLive(a) {
  const c = project.autonomousCall;
  if (!c) return false;
  const norm = s => s.replace(/\s+/g, '');
  return norm(c.text) === norm(a.call);
}

function renderRoutes() {
  const picker = project.autonomousCall && /runSelectedAuton/.test(project.autonomousCall.fn);
  $('routes').innerHTML = project.autons.map((a, i) => {
    const s = summaries[i], lim = LIMIT[a.alliance];
    const over = lim && s.dur / 1000 > lim;
    const tag = isLive(a) ? '<span class="live" title="autonomous() in src/main.cpp calls this route">RUNS NOW</span>'
      : picker && a.name === project.defaultAuton ? '<span class="live" title="default pick on the brain">DEFAULT</span>' : '';
    const meta = s.error ? `<span class="bad">stops at line ${s.error.line}</span>`
      : `${(s.dur / 1000).toFixed(1)} s${lim ? ` <span class="${over ? 'bad' : ''}">/ ${lim}</span>` : ''} · ${s.placed} pin${s.placed === 1 ? '' : 's'}`;
    return `<button class="route" type="button" data-i="${i}" aria-pressed="${i === state.route}" title="${esc(a.desc)} — ${esc(a.call)}">
      <span class="nm"><span class="dot" style="background:${ALLY[a.alliance] || C.soft}"></span>${esc(a.name)} ${tag}</span>
      <span class="meta">${meta}</span></button>`;
  }).join('');
}
$('routes').addEventListener('click', e => { const b = e.target.closest('.route'); if (b) selectRoute(+b.dataset.i); });

function selectRoute(i, keepTime) {
  state.route = i;
  const a = project.autons[i];
  R = Engine.simulate(project, a, optsFor(i));
  summaries[i] = {dur: R.duration, placed: R.placed, error: R.error, motions: R.segments.length};
  if (!keepTime) state.t = 0;
  state.t = Math.min(state.t, R.duration);
  worldN = -1;
  lineFirst = {};
  for (let k = 0; k < R.line.length; k++) { const l = R.line[k]; if (lineFirst[l] === undefined) lineFirst[l] = R.t[k]; }
  R.segments.forEach(s => { if (lineFirst[s.line] === undefined || s.t0 < lineFirst[s.line]) lineFirst[s.line] = s.t0; });
  R.maxOdomErr = 0;
  for (let k = 0; k < R.x.length; k += 5) R.maxOdomErr = Math.max(R.maxOdomErr, Math.hypot(R.x[k] - R.ox[k], R.y[k] - R.oy[k]));
  timeline = R.events.filter(e => e.kind !== 'claw' && e.kind !== 'lift').map(e => ({t: e.t, kind: e.kind, text: e.text}))
    .concat(R.log.map(l => ({t: l.t, kind: 'print', text: l.text}))).sort((p, q) => p.t - q.t);
  renderRoutes(); buildTimeline(); renderCode(); renderMotions(); renderResets(); renderLog(); renderSetup();
  updateSysCounts(); renderTree();
  if (!state.viewFile || /src\/auton\/(skills|match_routes)\//.test(state.viewFile)) showFile(R.file || 'src/main.cpp');
  const b = $('banner');
  if (R.error) { b.hidden = false; b.textContent = `Simulation stopped at line ${R.error.line}: ${R.error.msg}`; }
  else if (R.cutoff) { b.hidden = false; b.textContent = 'Stopped after 120 s: the route never finishes.'; }
  else b.hidden = true;
  frame();
}

// ------------------------------------------------------------------ world state at time t (pins, goals, toggles)
function worldAt(t) {
  let n = 0;
  while (n < R.events.length && R.events[n].t <= t) n++;
  if (n === worldN) return world;
  const pins = new Map(R.pins.map(p => [p.id, p]));
  const goals = {}; F.goals.forEach(g => { goals[g.id] = {n: g.pre, top: g.pre ? {a: 'yellow', b: 'yellow'} : null}; });
  const toggles = {W: 'yellow', E: 'yellow', N: 'yellow', S: 'yellow'};
  let held = R.entry.alliance === 'Any' ? null : {a: R.entry.alliance === 'Blue' ? 'blue' : 'red', b: 'yellow'};
  let placed = 0;
  for (let i = 0; i < n; i++) {
    const e = R.events[i];
    if (e.kind === 'pickup') { if (e.pin) { const p = pins.get(e.pin); held = p ? {a: p.a, b: p.b} : held; pins.delete(e.pin); } else held = {a: e.pinDef.a, b: e.pinDef.b}; }
    else if (e.kind === 'place') { goals[e.goal].n++; goals[e.goal].top = e.pinDef; held = null; placed++; }
    else if (e.kind === 'drop') { pins.set('d' + i, {id: 'd' + i, x: e.x, y: e.y, a: e.pinDef.a, b: e.pinDef.b, floor: true}); held = null; }
    else if (e.kind === 'toggle' && e.toggle) toggles[e.toggle] = e.color;
  }
  world = {pins, goals, toggles, held, placed}; worldN = n;
  return world;
}

// ------------------------------------------------------------------ field canvas
const cv = $('field'), ctx = cv.getContext('2d');
const VIEW = 79;
let W = 0, S = 1, staticLayer = null, dpr = 1;
const X = x => (x + VIEW) * S, Y = y => (VIEW - y) * S;
function resize() {
  const r = cv.getBoundingClientRect();
  if (!r.width) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.width * dpr);
  W = r.width; S = W / (2 * VIEW); staticLayer = null;
  draw();
}
function line(c, x0, y0, x1, y1) { c.beginPath(); c.moveTo(X(x0), Y(y0)); c.lineTo(X(x1), Y(y1)); c.stroke(); }
function rrect(c, x, y, w, h, r) { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); }

function drawStatic() {
  const o = document.createElement('canvas');
  o.width = cv.width; o.height = cv.height;
  const c = o.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  // foam tiles
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    c.fillStyle = (i + j) % 2 ? '#232427' : '#26272B';
    c.fillRect(X(-72 + i * 24), Y(72 - j * 24), 24 * S + 0.5, 24 * S + 0.5);
  }
  c.strokeStyle = '#161618'; c.lineWidth = 1;
  for (let k = -48; k <= 48; k += 24) { line(c, k, -72, k, 72); line(c, -72, k, 72, k); }
  // white tape: two diagonals (one doubled) that stop at the midfield diamond
  c.strokeStyle = 'rgba(250,250,250,.8)'; c.lineWidth = Math.max(1.3, 0.75 * S); c.lineCap = 'butt';
  line(c, -60, -60, -12, -12); line(c, 12, 12, 60, 60);
  const off = 0.85 * Math.SQRT1_2;
  [[-60, 60, -12, 12], [12, -12, 60, -60]].forEach(([x0, y0, x1, y1]) => {
    line(c, x0 + off, y0 + off, x1 + off, y1 + off); line(c, x0 - off, y0 - off, x1 - off, y1 - off);
  });
  c.beginPath(); c.moveTo(X(-24), Y(0)); c.lineTo(X(0), Y(24)); c.lineTo(X(24), Y(0)); c.lineTo(X(0), Y(-24)); c.closePath(); c.stroke();
  // loader zones in the corners
  const zone = (sx, col) => { c.strokeStyle = col; [1, -1].forEach(sy => { c.beginPath(); c.moveTo(X(sx * 72), Y(sy * 48)); c.lineTo(X(sx * 60), Y(sy * 48)); c.lineTo(X(sx * 60), Y(sy * 72)); c.stroke(); }); };
  zone(-1, '#E5484D'); zone(1, '#3E9BF0');
  // walls
  c.strokeStyle = '#3B3C42'; c.lineWidth = 1.7 * S;
  c.strokeRect(X(-72.85), Y(72.85), 145.7 * S, 145.7 * S);
  c.lineWidth = Math.max(1, 0.35 * S);
  c.strokeStyle = 'rgba(229,72,77,.75)'; line(c, -72, -72, -72, 72);
  c.strokeStyle = 'rgba(62,155,240,.75)'; line(c, 72, -72, 72, 72);
  // loaders
  F.loaders.forEach(L => {
    const sx = Math.sign(L.x);
    c.fillStyle = '#17171A'; c.strokeStyle = L.side === 'red' ? '#B4383C' : '#2E78BD'; c.lineWidth = Math.max(1.2, 0.45 * S);
    c.beginPath(); c.rect(X(sx > 0 ? 69.5 : -75.5), Y(L.y + 4), 6 * S, 8 * S); c.fill(); c.stroke();
  });
  // cup stacks on the walls
  F.wallStacks.forEach(([x, y]) => {
    const along = Math.abs(x) > Math.abs(y) ? [0, 1] : [1, 0];
    [-3.1, 3.1].forEach(k => { c.beginPath(); c.arc(X(x + along[0] * k), Y(y + along[1] * k), 1.55 * S, 0, 7); c.fillStyle = '#4A4B52'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 1; c.stroke(); });
    c.beginPath(); c.arc(X(x), Y(y), 1.9 * S, 0, 7); c.fillStyle = '#34353B'; c.fill();
  });
  // posts: under each standing pin and at the centre of each four-pin cross
  R.pins.forEach(p => { if (p.lying === undefined && !p.wall) { c.beginPath(); c.arc(X(p.x), Y(p.y), 2.3 * S, 0, 7); c.fillStyle = '#121214'; c.fill(); } });
  F.clusters.forEach(([x, y]) => {
    c.beginPath(); c.arc(X(x), Y(y), 1.7 * S, 0, 7); c.fillStyle = '#121214'; c.fill();
    c.beginPath(); c.arc(X(x), Y(y), 2.1 * S, 0, 7); c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 1; c.stroke();
  });
  // coordinates along the edges
  c.fillStyle = '#6B6B76'; c.font = `${Math.max(8.5, 2.6 * S)}px ${css('--mono')}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let k = -48; k <= 48; k += 24) { c.fillText(String(k), X(k), Y(-76.6)); c.fillText(String(k), X(-76.4), Y(k)); }
  return o;
}

function drawPin(p, x, y, scale) {
  const r = 1.75 * S * (scale || 1);
  if (p.lying !== undefined) { // lying on its side: yellow half toward the centre, coloured tip outward
    ctx.save(); ctx.translate(X(p.x), Y(p.y)); ctx.rotate(-p.lying);
    ctx.fillStyle = PIN[p.b]; ctx.fillRect(-3.3 * S, -1.05 * S, 3.3 * S, 2.1 * S);
    ctx.fillStyle = PIN[p.a]; ctx.beginPath(); ctx.moveTo(0, -1.5 * S); ctx.lineTo(3.4 * S, -0.75 * S); ctx.lineTo(3.4 * S, 0.75 * S); ctx.lineTo(0, 1.5 * S); ctx.closePath(); ctx.fill();
    ctx.restore(); return;
  }
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = PIN[p.b] || PIN.yellow; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r * 0.62, 0, 7); ctx.fillStyle = PIN[p.a] || PIN.yellow; ctx.fill();
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
}

function sensorRay(name, x, y, th, measuredMm) {
  const m = Engine.SENSOR_MOUNT[name], a = th + m.ang * D2R, dx = Math.sin(a), dy = Math.cos(a);
  const sx = x + m.off * dx, sy = y + m.off * dy, Wl = F.wall;
  let d = Infinity;
  if (dx > 1e-9) d = Math.min(d, (Wl - sx) / dx); else if (dx < -1e-9) d = Math.min(d, (-Wl - sx) / dx);
  if (dy > 1e-9) d = Math.min(d, (Wl - sy) / dy); else if (dy < -1e-9) d = Math.min(d, (-Wl - sy) / dy);
  if (measuredMm !== undefined) d = measuredMm / 25.4;
  return {x0: sx, y0: sy, x1: sx + dx * d, y1: sy + dy * d, d};
}

function robotShape(x, y, th, ghost) {
  ctx.save(); ctx.translate(X(x), Y(y)); ctx.rotate(th);
  ctx.beginPath();
  Engine.OUTLINE.forEach(([px, py], i) => (i ? ctx.lineTo(px * S, -py * S) : ctx.moveTo(px * S, -py * S)));
  ctx.closePath();
  if (ghost) { ctx.setLineDash([4, 3]); ctx.strokeStyle = C.hi; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]); }
  else {
    ctx.fillStyle = 'rgba(250,250,250,.16)'; ctx.fill(); ctx.strokeStyle = C.text; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.lineWidth = 1.3; ctx.strokeStyle = 'rgba(250,250,250,.75)';
    Engine.CLAW_ARMS.forEach(([p, q]) => { ctx.beginPath(); ctx.moveTo(p[0] * S, -p[1] * S); ctx.lineTo(q[0] * S, -q[1] * S); ctx.stroke(); });
    ctx.fillStyle = C.text; ctx.beginPath(); ctx.moveTo(0, -1.2 * S); ctx.lineTo(-2 * S, 1.6 * S); ctx.lineTo(2 * S, 1.6 * S); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function sampleIndex() {
  return R.ranges ? Replay.indexAt(R.t, state.t) : Math.min(R.t.length - 1, Math.round(state.t / 10));
}

function trail(end, color, width) {
  ctx.beginPath();
  for (let k = 0; k <= end; k++) {
    if (!k || R.breaks?.has(k)) ctx.moveTo(X(R.x[k]), Y(R.y[k]));
    else ctx.lineTo(X(R.x[k]), Y(R.y[k]));
  }
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}

function draw() {
  if (!R || !W) return;
  if (!staticLayer) staticLayer = drawStatic();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(staticLayer, 0, 0);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const i = sampleIndex();
  const w = worldAt(state.t);
  const x = R.x[i], y = R.y[i], th = R.th[i];

  // toggles: three-faced bars at the middle of each wall
  F.toggles.forEach(tg => {
    const col = PIN[w.toggles[tg.id]], len = 24, thick = 2.4;
    ctx.fillStyle = col; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1;
    if (tg.horiz) rrect(ctx, X(-len / 2), Y(tg.y > 0 ? 76.6 : -74.2), len * S, thick * S, 2);
    else rrect(ctx, X(tg.x > 0 ? 74.2 : -76.6), Y(len / 2), thick * S, len * S, 2);
    ctx.fill(); ctx.stroke();
  });

  // path: whole route faint, driven part bright
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  trail(R.x.length - 1, 'rgba(250,250,250,.22)', 1.2);
  if (R.maxOdomErr > 0.4) {
    ctx.beginPath();
    for (let k = 0; k <= i; k += 2) (k ? ctx.lineTo(X(R.ox[k]), Y(R.oy[k])) : ctx.moveTo(X(R.ox[k]), Y(R.oy[k])));
    ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(196,181,253,.8)'; ctx.lineWidth = 1.1; ctx.stroke(); ctx.setLineDash([]);
  }
  trail(i, C.hi, 2.2);

  // goals
  F.goals.forEach(g => {
    const sz = (g.type === 'center' ? 8 : 6.4) * S, gx = X(g.x), gy = Y(g.y), gs = w.goals[g.id];
    ctx.fillStyle = g.type === 'red' ? '#C7363B' : g.type === 'blue' ? '#2F84D6' : '#0B0B0D';
    ctx.strokeStyle = g.type === 'red' || g.type === 'blue' ? 'rgba(0,0,0,.5)' : '#55565E'; ctx.lineWidth = 1.2;
    rrect(ctx, gx - sz / 2, gy - sz / 2, sz, sz, sz * 0.26); ctx.fill(); ctx.stroke();
    if (gs.n > 0) drawPin(gs.top, gx, gy, 1.02);
    else { ctx.beginPath(); ctx.arc(gx, gy, 1.5 * S, 0, 7); ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fill(); }
    if (gs.n > 1 || (gs.n === 1 && !g.pre)) {
      const label = '×' + gs.n;
      ctx.font = `700 ${Math.max(9, 3 * S)}px ${css('--mono')}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0,0,0,.75)'; const tw = ctx.measureText(label).width;
      rrect(ctx, gx + sz / 2 + 1, gy - sz / 2 - 2, tw + 6, Math.max(12, 3.9 * S), 3); ctx.fill();
      ctx.fillStyle = C.skills; ctx.fillText(label, gx + sz / 2 + 4, gy - sz / 2 - 2 + Math.max(12, 3.9 * S) / 2 + 0.5);
    }
  });

  // pins on the field
  w.pins.forEach(p => drawPin(p, X(p.x), Y(p.y)));

  // targets
  if (state.targets && !R.ranges) {
    const segI = R.seg[i], seg = segI >= 0 ? R.segments[segI] : null;
    R.segments.forEach(s => {
      if (!s.type.startsWith('move')) return;
      const cur = s === seg, px = X(s.target.x), py = Y(s.target.y);
      ctx.strokeStyle = cur ? C.text : 'rgba(250,250,250,.4)'; ctx.lineWidth = cur ? 1.6 : 1;
      ctx.beginPath(); ctx.arc(px, py, cur ? 5 : 3, 0, 7); ctx.stroke();
      if (s.target.theta !== undefined) { const a = s.target.theta * D2R; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.sin(a) * 11, py - Math.cos(a) * 11); ctx.stroke(); }
    });
    if (seg) {
      ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
      if (seg.type.startsWith('move')) {
        ctx.strokeStyle = 'rgba(250,250,250,.7)'; ctx.beginPath(); ctx.moveTo(X(R.ox[i]), Y(R.oy[i])); ctx.lineTo(X(seg.target.x), Y(seg.target.y)); ctx.stroke();
        if (seg.carrot && seg.carrot.length) {
          let cpt = seg.carrot[0]; for (const q of seg.carrot) { if (q[0] <= state.t) cpt = q; else break; }
          ctx.setLineDash([]); ctx.strokeStyle = C.warn; ctx.lineWidth = 1.6;
          const cx = X(cpt[1]), cy = Y(cpt[2]);
          ctx.beginPath(); ctx.moveTo(cx - 4, cy - 4); ctx.lineTo(cx + 4, cy + 4); ctx.moveTo(cx + 4, cy - 4); ctx.lineTo(cx - 4, cy + 4); ctx.stroke();
        }
      } else if (seg.target.px !== undefined) {
        ctx.strokeStyle = C.turn; ctx.beginPath(); ctx.moveTo(X(x), Y(y)); ctx.lineTo(X(seg.target.px), Y(seg.target.py)); ctx.stroke();
      } else if (seg.target.theta !== undefined) {
        const a = seg.target.theta * D2R; ctx.strokeStyle = C.turn;
        ctx.beginPath(); ctx.moveTo(X(x), Y(y)); ctx.lineTo(X(x + Math.sin(a) * 20), Y(y + Math.cos(a) * 20)); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }

  // distance sensors
  if (state.sensors) {
    for (const n of Replay.sensors) {
      const mm = R.ranges?.[n][i];
      if (R.ranges && !Replay.valid(mm)) continue;
      const r = sensorRay(n, x, y, th, mm);
      if (!R.ranges && r.d * 25.4 > 2000) continue;
      ctx.lineWidth = R.ranges ? 1.8 : 1;
      ctx.strokeStyle = R.ranges ? beamColor[n] : 'rgba(74,222,128,.45)';
      line(ctx, r.x0, r.y0, r.x1, r.y1);
      if (R.ranges) {
        ctx.fillStyle = beamColor[n]; ctx.beginPath(); ctx.arc(X(r.x1), Y(r.y1), 3, 0, 7); ctx.fill();
      }
    }
  }
  R.events.forEach(e => {
    if (e.kind !== 'reset' || e.t > state.t + 60 || e.t < state.t - 900) return;
    const k = 1 - Math.max(0, state.t - e.t) / 900;
    ctx.strokeStyle = `rgba(74,222,128,${0.25 + 0.75 * k})`; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(X(e.ray.from.x), Y(e.ray.from.y)); ctx.lineTo(X(e.ray.to.x), Y(e.ray.to.y)); ctx.stroke();
    if (e.ray2) { ctx.beginPath(); ctx.moveTo(X(e.ray2.from.x), Y(e.ray2.from.y)); ctx.lineTo(X(e.ray2.to.x), Y(e.ray2.to.y)); ctx.stroke(); }
    ctx.fillStyle = `rgba(74,222,128,${0.4 + 0.6 * k})`; ctx.font = `600 ${Math.max(10, 2.9 * S)}px ${css('--mono')}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const mx = (X(e.ray.from.x) + X(e.ray.to.x)) / 2, my = (Y(e.ray.from.y) + Y(e.ray.to.y)) / 2;
    ctx.fillText(`${e.sensor} → ${e.axis} ${e.delta >= 0 ? '+' : ''}${e.delta.toFixed(2)}`, Math.min(W - 60, Math.max(60, mx)), Math.max(14, my - 4));
  });

  // robot
  const oerr = Math.hypot(x - R.ox[i], y - R.oy[i]);
  if (oerr > 0.3) robotShape(R.ox[i], R.oy[i], R.oth[i] * D2R, true);
  robotShape(x, y, th, false);
  if (R.ranges) return;
  const cx = x + Engine.CLAW_FWD * Math.sin(th), cy = y + Engine.CLAW_FWD * Math.cos(th);
  if (w.held && R.held[i]) drawPin(w.held, X(cx), Y(cy), 1.05);
  const lift = R.lift[i];
  if (lift > 1) { ctx.beginPath(); ctx.arc(X(cx), Y(cy), 3.1 * S, -Math.PI / 2, -Math.PI / 2 + Math.min(1, lift / 100) * 2 * Math.PI); ctx.strokeStyle = C.hi; ctx.lineWidth = 2; ctx.stroke(); }
  const cl = R.claw[i];
  if (cl !== 0) { ctx.beginPath(); ctx.arc(X(cx), Y(cy), 4.3 * S, 0, 7); ctx.setLineDash(cl < 0 ? [] : [2, 3]); ctx.strokeStyle = cl < 0 ? 'rgba(250,250,250,.5)' : C.warn; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]); }
}

// ------------------------------------------------------------------ timeline
function buildTimeline() {
  const el = $('tl'), dur = R.duration || 1, lim = LIMIT[R.entry.alliance];
  let h = '';
  if (R.ranges) for (const i of R.breaks)
    h += `<div class="ev" style="left:${R.t[i] / dur * 100}%" title="Jump or gap at ${R.t[i]} ms"></div>`;
  if (lim && lim * 1000 < dur) h += `<div class="over" style="left:${lim * 1000 / dur * 100}%"></div><div class="limit" style="left:${lim * 1000 / dur * 100}%" title="${lim} s limit"></div>`;
  R.segments.forEach(s => {
    const cls = s.type.startsWith('move') ? (s.backwards ? 'back' : 'move') : 'turn';
    h += `<div class="blk ${cls}${s.exit === 'timeout' ? ' tmo' : ''}" data-s="${s.i}" style="left:${s.t0 / dur * 100}%;width:${Math.max(0.15, (s.t1 - s.t0) / dur * 100)}%" title="L${s.line} ${esc(s.label)} · ${s.exit}"></div>`;
  });
  R.events.forEach(e => { if (['reset', 'place', 'pickup', 'drop', 'resetfail'].includes(e.kind)) h += `<div class="ev ${e.kind}" style="left:${e.t / dur * 100}%" title="${esc(e.text)}"></div>`; });
  h += '<div class="head" id="head"></div>';
  el.innerHTML = h;
}
function seek(t, opts) {
  state.t = Math.max(0, Math.min(R.duration, t));
  if (opts && opts.pause) setPlaying(false);
  frame(true);
}
(() => {
  const el = $('tl');
  let drag = false;
  const at = e => { const r = el.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * R.duration); };
  el.addEventListener('pointerdown', e => { drag = true; el.setPointerCapture(e.pointerId); at(e); });
  el.addEventListener('pointermove', e => { if (drag) at(e); });
  el.addEventListener('pointerup', () => { drag = false; });
  el.addEventListener('pointercancel', () => { drag = false; });
  el.addEventListener('keydown', e => { if (R.ranges) return; if (e.key === 'ArrowLeft') { seek(state.t - 250); e.preventDefault(); e.stopPropagation(); } if (e.key === 'ArrowRight') { seek(state.t + 250); e.preventDefault(); e.stopPropagation(); } });
})();

// ------------------------------------------------------------------ source code
function hl(text) {
  const re = /("(?:[^"\\]|\\.)*")|(\/\/.*$)|\b(\d+\.?\d*f?)\b|\b(if|else|return|void|float|double|bool|int|const|static|true|false|for|while|auto)\b|\b(moveToPointCurve|moveToPoseCurve|moveToPoint|moveToPose|turnToHeading|turnToPoint|swingToHeading|swingToPoint|setPose|resetPosBetweenSides|resetPos|toggleUntil|delay|speedCurve|endCurve|liftTarget)\b/g;
  let out = '', last = 0, m;
  while ((m = re.exec(text))) {
    out += esc(text.slice(last, m.index));
    const cls = m[1] ? 'c-str' : m[2] ? 'c-com' : m[3] ? 'c-num' : m[4] ? 'c-kw' : 'c-fn';
    out += `<span class="${cls}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}
function sourceHtml(path, live) {
  const f = DATA.files[path];
  if (f === undefined) return '<div class="empty">This file is not embedded in the page.</div>';
  const lines = f.replace(/\n$/, '').split('\n');
  let h = `<div class="filehead"><span>${esc(path)}</span><span>${lines.length} lines</span></div><div class="code">`;
  lines.forEach((t, k) => {
    const n = k + 1;
    let cls = 'ln';
    if (live) {
      if (n < R.fnLine || n > R.fnEndLine) cls += ' dim';
      if (lineFirst[n] !== undefined && n >= R.fnLine && n <= R.fnEndLine) cls += ' has';
      if (R.error && R.error.line === n) cls += ' err';
    }
    h += `<div class="${cls}" data-l="${n}"><span class="no">${n}</span><span class="tx">${hl(t) || ' '}</span></div>`;
  });
  return h + '</div>';
}
let codeRun = null, codePc = null;
function renderCode() {
  const p = $('pane-code');
  p.innerHTML = R.file ? sourceHtml(R.file, true) : '<div class="empty">Route function not found.</div>';
  codeRun = codePc = null;
  const first = p.querySelector(`.ln[data-l="${R.fnLine}"]`);
  if (first) p.scrollTop = Math.max(0, first.offsetTop - 40);
}
$('pane-code').addEventListener('click', e => {
  const ln = e.target.closest('.ln.has');
  if (ln) seek(lineFirst[+ln.dataset.l], {pause: true});
});
function markCode(runLine, pcLine, follow) {
  const p = $('pane-code');
  if (runLine !== codeRun) {
    const old = p.querySelector('.ln.run'); if (old) old.classList.remove('run');
    const el = p.querySelector(`.ln[data-l="${runLine}"]`);
    if (el) {
      el.classList.add('run');
      if (follow && state.tab === 'code') { const top = el.offsetTop - p.scrollTop; if (top < 60 || top > p.clientHeight - 60) p.scrollTop = el.offsetTop - p.clientHeight * 0.4; }
    }
    codeRun = runLine;
  }
  if (pcLine !== codePc) {
    const old = p.querySelector('.ln.pc'); if (old) old.classList.remove('pc');
    const el = p.querySelector(`.ln[data-l="${pcLine}"]`); if (el) el.classList.add('pc');
    codePc = pcLine;
  }
}

// ------------------------------------------------------------------ tables
const fmtErr = s => (s.endErr === undefined ? '' : s.type.startsWith('move') ? s.endErr.toFixed(1) + ' in' : s.endErr.toFixed(1) + '°');
function renderMotions() {
  $('n-motions').textContent = R.segments.length;
  if (!R.segments.length) { $('pane-motions').innerHTML = '<div class="empty">This route has no chassis motions.</div>'; return; }
  $('pane-motions').innerHTML = `<table><thead><tr><th class="r">Line</th><th>Call</th><th class="r">Start</th><th class="r">Took</th><th>Ended</th><th class="r">Short by</th></tr></thead><tbody>` +
    R.segments.map(s => `<tr data-s="${s.i}"><td class="r">${s.line}</td><td><span class="call">${esc(s.label)}</span>${s.blocked > 150 ? `<br><span style="color:var(--warn)">pushing on a goal for ${(s.blocked / 1000).toFixed(1)} s</span>` : ''}</td>
      <td class="r">${(s.t0 / 1000).toFixed(2)}</td><td class="r">${s.t1 - s.t0} ms</td><td><span class="pill ${s.exit}">${s.exit === 'chained' ? 'early exit' : s.exit}</span></td><td class="r">${fmtErr(s)}</td></tr>`).join('') + '</tbody></table>';
}
$('pane-motions').addEventListener('click', e => { const tr = e.target.closest('tr[data-s]'); if (tr) seek(R.segments[+tr.dataset.s].t0, {pause: true}); });
let motionCur = -2;
function markMotion(i) {
  if (i === motionCur) return;
  const p = $('pane-motions');
  const old = p.querySelector('tr.cur'); if (old) old.classList.remove('cur');
  const tl = $('tl'), ob = tl.querySelector('.blk.cur'); if (ob) ob.classList.remove('cur');
  if (i >= 0) {
    const tr = p.querySelector(`tr[data-s="${i}"]`);
    if (tr) { tr.classList.add('cur'); if (state.tab === 'motions' && state.playing) { const top = tr.offsetTop - p.scrollTop; if (top < 40 || top > p.clientHeight - 50) p.scrollTop = tr.offsetTop - p.clientHeight * 0.4; } }
    const b = tl.querySelector(`.blk[data-s="${i}"]`); if (b) b.classList.add('cur');
  }
  motionCur = i;
}
function renderResets() {
  const ev = R.events.filter(e => ['start', 'reset', 'resetfail', 'setpose'].includes(e.kind));
  $('n-resets').textContent = ev.filter(e => e.kind !== 'start').length;
  const intro = `<div class="empty" style="padding-bottom:10px">Every time the code overwrites its own position. <b style="color:var(--text)">Off by</b> is how far the code's pose is from the simulated real pose just after. With no drift it should be near 0; a bigger number means the reset maths or the sensor offsets disagree with the simulator's sensor model.</div>`;
  $('pane-resets').innerHTML = intro + `<table><thead><tr><th class="r">Time</th><th class="r">Line</th><th>What happened</th><th class="r">Off by</th></tr></thead><tbody>` +
    ev.map(e => `<tr data-t="${e.t}"><td class="r">${(e.t / 1000).toFixed(2)}</td><td class="r">${e.line}</td><td><span class="call">${esc(e.text)}</span></td>
      <td class="r">${e.err === undefined ? '' : `<span class="pill ${e.err > 0.5 ? 'bad' : 'settled'}">${e.err.toFixed(2)} in</span>`}</td></tr>`).join('') + '</tbody></table>';
}
$('pane-resets').addEventListener('click', e => { const tr = e.target.closest('tr[data-t]'); if (tr) seek(+tr.dataset.t, {pause: true}); });
function renderLog() {
  $('pane-log').innerHTML = timeline.length ? timeline.map((l, k) => `<div class="logline kind-${l.kind}" data-k="${k}" data-t="${l.t}"><span class="t">${(l.t / 1000).toFixed(2)}</span><span class="m">${l.kind === 'print' ? '' : '· '}${esc(l.text)}</span></div>`).join('')
    : '<div class="empty">Nothing printed and no events.</div>';
  logN = -1;
}
let logN = -1;
function markLog() {
  let n = 0; while (n < timeline.length && timeline[n].t <= state.t) n++;
  if (n === logN) return;
  const p = $('pane-log'), rows = p.children;
  for (let k = 0; k < rows.length; k++) rows[k].classList.toggle('future', k >= n);
  if (state.tab === 'log' && n > 0 && rows[n - 1]) { const el = rows[n - 1]; const top = el.offsetTop - p.scrollTop; if (top < 20 || top > p.clientHeight - 40) p.scrollTop = el.offsetTop - p.clientHeight * 0.6; }
  logN = n;
}
$('pane-log').addEventListener('click', e => { const r = e.target.closest('.logline'); if (r) seek(+r.dataset.t, {pause: true}); });

['code', 'motions', 'resets', 'log'].forEach(t => $('tab-' + t).addEventListener('click', () => {
  state.tab = t;
  ['code', 'motions', 'resets', 'log'].forEach(u => { $('tab-' + u).setAttribute('aria-selected', u === t); $('pane-' + u).hidden = u !== t; });
  codeRun = null; logN = -1; frame(true);
}));

// ------------------------------------------------------------------ setup inputs
function renderSetup() {
  const a = project.autons[state.route], o = overrides[a.name], sp = o || R.startPose;
  $('s-x').value = +(+sp.x).toFixed(2); $('s-y').value = +(+sp.y).toFixed(2); $('s-th').value = +(+sp.theta).toFixed(1);
  $('s-drift').value = o ? o.drift : 0; $('s-imu').value = o ? o.imu : 0;
  const note = R.assumed.length
    ? `<b>Start ${R.assumed.join(' and ')} assumed to be 0.</b> This route works its start pose out from a distance sensor, so the code does not say where the robot really sits. Set the real start here.`
    : `The robot really starts where the first <code>setPose()</code> says. Move it, or add drift, to watch the wall resets pull the code's pose (dashed outline) back onto the robot.`;
  $('s-note').innerHTML = note;
}
function readSetup() {
  const a = project.autons[state.route];
  const v = id => { const n = parseFloat($(id).value); return Number.isFinite(n) ? n : 0; };
  overrides[a.name] = {x: v('s-x'), y: v('s-y'), theta: v('s-th'), drift: v('s-drift'), imu: v('s-imu')};
  selectRoute(state.route);
}
['s-x', 's-y', 's-th', 's-drift', 's-imu'].forEach(id => $(id).addEventListener('change', readSetup));
$('s-reset').addEventListener('click', () => { delete overrides[project.autons[state.route].name]; selectRoute(state.route); });

// ------------------------------------------------------------------ system map
function dev(name) {
  const d = project.setup.devices.find(q => q.name === name);
  if (!d) return '?';
  const b = /\{[^}]*\}/.exec(d.args);
  return b ? b[0].replace(/\s+/g, ' ') : d.args.split(',')[0].trim();
}
function buildSysmap() {
  const box = (id, x, y, w, h, t1, t2, cls) => `<g class="node ${cls || ''}" id="${id}"><rect class="box" x="${x}" y="${y}" width="${w}" height="${h}" rx="5"/><text class="t1" x="${x + 12}" y="${y + 21}">${esc(t1)}</text><text x="${x + 12}" y="${y + 38}">${esc(t2 || '')}</text><text class="cnt" id="${id}-c" x="${x + w - 10}" y="${y + 21}" text-anchor="end"></text></g>`;
  const arrow = (id, d, label, lx, ly) => `<path class="wire" id="${id}" d="${d}" marker-end="url(#ah)"/>${label ? `<text class="lbl" x="${lx}" y="${ly}">${esc(label)}</text>` : ''}`;
  const rows = [118, 186, 254, 322, 390], H = 52;
  let s = `<svg id="sysmap" viewBox="0 0 1100 470" role="img" aria-label="autonomous() calls one route function, which commands the chassis, lift, claw and toggle and corrects its position from the distance sensors">
  <defs><marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="#5a5a66"/></marker></defs>
  <text class="lbl" x="20" y="18" style="letter-spacing:.14em">BOOT · initialize() in src/main.cpp</text>`;
  const boot = [['ui::init()', 'route list → brain picker'], ['initLift()', 'home lift, zero rotation'], ['chassis.calibrate()', 'IMU ' + dev('imu') + ' + tracking wheels'], ['liftPID task', 'starts with PID off']];
  boot.forEach((b, k) => {
    const x = 20 + k * 216;
    s += box('b' + k, x, 28, 196, H, b[0], b[1], 'bg');
    if (k) s += arrow('', `M${x - 20} ${28 + H / 2} H${x - 2}`);
  });
  s += `<text class="lbl" x="20" y="108" style="letter-spacing:.14em">AUTONOMOUS PERIOD</text>`;
  s += box('n-auto', 20, 226, 168, H, 'autonomous()', 'src/main.cpp');
  s += box('n-route', 250, 226, 236, H, '', '');
  s += arrow('', `M188 252 H248`, 'calls', 203, 244);
  const sub = [['n-chassis', 'chassis · LemLib', 'moveTo… turnTo… swingTo…'], ['n-lift', 'liftTarget → liftPID', '10 ms loop holds the angle'], ['n-claw', 'claw.move()', '− intake · + release'],
    ['n-toggle', 'toggleUntil()', 'spin until colour is seen'], ['n-reset', 'resetPos()', 'wall distance → setPose']];
  const hw = [['Drivetrain', `L ${dev('left_dt')}  R ${dev('right_dt')}`], ['Lift motors ' + dev('lift'), 'rotation sensor ' + dev('liftRot')], ['Claw motor ' + dev('claw'), ''],
    ['Toggle motor ' + dev('toggleMotor'), 'optical sensor ' + dev('toggleColor')], ['Distance sensors', `F${dev('frontDistance')} R${dev('rightDistance')} B${dev('backDistance')} L${dev('leftDistance')}`]];
  const wl = ['power', 'volts', 'power', 'power', 'reads mm'];
  sub.forEach((b, k) => {
    const y = rows[k];
    s += box(b[0], 560, y, 236, H, b[1], b[2]);
    s += arrow(b[0] + '-w', `M486 252 H522 V${y + H / 2} H558`);
    s += box(b[0] + '-hw', 870, y, 210, H, hw[k][0], hw[k][1]);
    s += k === 4 ? arrow(b[0] + '-h', `M868 ${y + H / 2} H798`, wl[k], 808, y + H / 2 - 6) : arrow(b[0] + '-h', `M796 ${y + H / 2} H868`, wl[k], 812, y + H / 2 - 6);
  });
  s += `<path class="wire" id="n-set" d="M560 ${rows[4] + 16} H538 V${rows[0] + 36} H558" marker-end="url(#ah)"/><text class="lbl" x="528" y="${rows[4] + 44}" text-anchor="end">setPose</text>`;
  s += `<text class="lbl" x="870" y="${rows[0] - 8}">odometry: IMU ${dev('imu')}, rotation ${dev('verticalEnc')} + ${dev('horizontalEnc')}</text>`;
  s += `</svg>`;
  $('sysmap-holder').innerHTML = s;
}
function updateSysCounts() {
  const c = R.counts, n = k => c[k] || 0;
  const route = document.querySelector('#n-route .t1'); if (route) route.textContent = R.entry.call;
  const rf = document.querySelectorAll('#n-route text')[1]; if (rf) rf.textContent = (R.file || '').replace('src/auton/', '');
  const moves = R.segments.length;
  const set = (id, v) => { const el = document.getElementById(id + '-c'); if (el) el.textContent = v ? '×' + v : '—'; };
  set('n-chassis', moves); set('n-lift', n('liftTarget')); set('n-claw', n('claw.move')); set('n-toggle', n('toggleUntil')); set('n-reset', n('resetPos'));
  const live = project.autonomousCall ? project.autonomousCall.text : '?';
  $('sysmap-cap').innerHTML = `Right now <code>autonomous()</code> in src/main.cpp calls <code>${esc(live)}</code>${isLive(R.entry) ? ', the route shown here' : `; you are viewing <code>${esc(R.entry.call)}</code>`}. A route is one function that runs top to bottom: it queues chassis motions, sets <code>liftTarget</code> for the lift task, drives the claw, and now and then calls <code>resetPos()</code> to replace its x or y with a wall distance. This route makes ${moves} motion${moves === 1 ? '' : 's'} and ${n('resetPos')} sensor reset${n('resetPos') === 1 ? '' : 's'}.`;
}
const sysOn = {};
function markSys(i) {
  const t = state.t;
  const near = (kind, before, after) => R.events.some(e => e.kind === kind && e.t >= t - before && e.t <= t + after);
  const on = {
    'n-route': t < R.codeEnd, 'n-auto': t < R.codeEnd,
    'n-chassis': R.seg[i] >= 0, 'n-lift': Math.abs(R.lift[i] - R.liftT[i]) > 1.5, 'n-claw': R.claw[i] !== 0,
    'n-toggle': near('toggle', 0, 350), 'n-reset': near('reset', 250, 60), 'n-set': near('reset', 250, 60) || near('setpose', 250, 0),
  };
  for (const id in on) {
    if (sysOn[id] === on[id]) continue;
    sysOn[id] = on[id];
    [id, id + '-w', id + '-h', id + '-hw'].forEach(q => { const el = document.getElementById(q); if (el) el.classList.toggle('on', on[id]); });
  }
}

// ------------------------------------------------------------------ file map
const ROLES = {
  'src/main.cpp': 'Entry points. autonomous() picks which route runs.',
  'src/auton/auton_list.cpp': 'The routes shown on the brain\'s AUTON page and in this simulator.',
  'src/auton/skills/simpleSkills.cpp': 'Skills route.',
  'src/auton/skills/advancedSkills.cpp': 'Skills route with the extra center-goal cycles.',
  'src/auton/match_routes/three_pin.cpp': 'three_pin_C (close side) and three_pin_F (far side).',
  'src/auton/match_routes/five_pin.cpp': 'Older five pin match route.',
  'src/auton/match_routes/soloAWP.cpp': 'Empty placeholder for a solo win point route.',
  'src/auton/match_routes/dummy.cpp': 'Drives 6 in forward. Default pick on the brain.',
  'src/op_control/lift.cpp': 'Lift homing, the liftPID task that chases liftTarget, driver lift controls.',
  'src/op_control/claw.cpp': 'Driver claw toggle on L1.',
  'src/op_control/drivetrainControls.cpp': 'Arcade drive for driver control.',
  'src/op_control/toggle.cpp': 'Driver control of the toggle motor.',
  'src/util/distSensorReset.cpp': 'resetPos(): one distance sensor snaps x or y to the wall. resetPosBetweenSides(): left + right together, rejected if they do not add up to the field width.',
  'src/util/autoToggle.cpp': 'toggleUntil(): spins the toggle until the optical sensor sees the colour.',
  'src/util/curveChassis.cpp': 'moveToPoseCurve() and moveToPointCurve(): LemLib motions whose speed cap follows a speedCurve() (inches travelled) or endCurve() (inches left).',
  'src/util/dynamicRelease.cpp': 'dynamicRelease(): lowers the lift until it stalls on a goal, then lets go.',
  'src/util/telemetry.cpp': 'Captures pose and four distance readings in RAM every 10 ms, then saves a run CSV to the SD card.',
  'include/main.h': 'Pulls setup, op_control, autons and util into every .cpp.',
  'include/eternity_template/setup.hpp': 'Every device and port, the LemLib drivetrain, PID gains and the chassis object.',
  'include/eternity_template/auton/autons.hpp': 'Includes the three route headers.',
  'include/eternity_template/auton/skills.hpp': 'Declares the skills routes.',
  'include/eternity_template/auton/match_routes.hpp': 'Declares the match routes.',
  'include/eternity_template/auton/tests.hpp': 'Declares the tuning tests.',
  'include/eternity_template/util/util.hpp': 'Includes every util header.',
  'include/eternity_template/util/curveChassis.hpp': 'CurveChassis: lemlib::Chassis plus moveToPoseCurve and moveToPointCurve.',
  'include/eternity_template/util/distSensorReset.hpp': 'Declares resetPos(), resetPosBetweenSides() and wallDistance().',
  'include/eternity_template/util/autoToggle.hpp': 'Declares toggleUntil().',
  'include/eternity_template/op_control/lift.hpp': 'liftTarget, liftPidOn and the lift functions.',
  'UI_GUIDE.md': 'How to edit and preview the brain UI.', 'README.md': 'Clone instructions.',
};
const FOLDER_ROLES = [
  ['src/auton/tests/', 'Tuning test. Not on the brain\'s route list.'], ['src/ui/', 'Brain screen UI.'], ['sim/', 'Desktop simulator for the brain UI (not robot motion).'],
  ['telemetry_analysis/', 'Python script for analysing logged telemetry.'], ['include/eternity_template/ui/', 'Brain UI settings and API.'],
  ['include/lemlib/', 'LemLib headers (vendored).'], ['include/pros/', 'PROS kernel headers (vendored).'], ['include/liblvgl/', 'LVGL graphics headers (vendored).'],
  ['include/robodash/', 'robodash headers (vendored).'], ['firmware/', 'Prebuilt libraries: LemLib.a, libpros and friends.'], ['bin/', 'Build output.'],
  ['route_sim/', 'This simulator. Run python3 route_sim/build.py to rebuild it.'], ['include/eternity_template/', 'Header.'],
];
const DIR_ORDER = ['src/', 'src/auton/', 'src/auton/skills/', 'src/auton/match_routes/', 'src/auton/tests/', 'src/util/', 'src/op_control/', 'include/', 'include/eternity_template/',
  'include/eternity_template/auton/', 'include/eternity_template/util/', 'include/eternity_template/op_control/'];
function usedFiles() {
  const used = new Set(['src/main.cpp', 'src/auton/auton_list.cpp', 'include/main.h', 'include/eternity_template/setup.hpp', 'include/eternity_template/auton/autons.hpp']);
  if (!R.file) return used;
  used.add(R.file);
  used.add(/skills\//.test(R.file) ? 'include/eternity_template/auton/skills.hpp' : 'include/eternity_template/auton/match_routes.hpp');
  const body = (DATA.files[R.file] || '').split('\n').slice(R.fnLine - 1, R.fnEndLine).join('\n').replace(/\/\/[^\n]*/g, '');
  const dep = [[/resetPos\w*\s*\(/, 'src/util/distSensorReset.cpp'], [/toggleUntil\s*\(/, 'src/util/autoToggle.cpp'], [/liftTarget|liftPidOn|liftPos|liftToAngle/, 'src/op_control/lift.cpp'],
    [/dynamicRelease\s*\(/, 'src/util/dynamicRelease.cpp'], [/printPose|telemetry\s*\(/, 'src/util/telemetry.cpp'], [/moveTo\w+Curve|speedCurve|endCurve/, 'src/util/curveChassis.cpp']];
  dep.forEach(([re, f]) => { if (re.test(body)) { used.add(f); used.add(f.replace('src/util/', 'include/eternity_template/util/').replace('src/op_control/', 'include/eternity_template/op_control/').replace('.cpp', '.hpp')); } });
  return used;
}
function renderTree() {
  const used = usedFiles(), groups = new Map();
  DATA.tree.forEach(f => {
    const dir = f.folder ? '(libraries and build output)' : (f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/') + 1) : './');
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(f);
  });
  const rank = d => { const k = DIR_ORDER.indexOf(d); return d.startsWith('(') ? 999 : d === './' ? 900 : k >= 0 ? k : 100; };
  const dirs = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const routeFiles = new Set(project.autons.map(a => (project.fnIndex[a.fn] || {}).file));
  let h = '';
  dirs.forEach(d => {
    h += `<div class="dir">${esc(d)}</div>`;
    groups.get(d).forEach(f => {
      const name = f.folder ? f.path : f.path.slice(f.path.lastIndexOf('/') + 1);
      const role = ROLES[f.path] || (FOLDER_ROLES.find(([p]) => f.path.startsWith(p)) || [])[1] || '';
      const isUsed = used.has(f.path);
      const tags = (routeFiles.has(f.path) ? '<span class="tag route">route</span>' : '') + (f.path === R.file ? '<span class="tag">showing</span>' : '');
      h += `<button class="f${isUsed ? ' used' : ''}" type="button" data-p="${esc(f.path)}" ${f.embedded ? '' : 'disabled'} aria-current="${state.viewFile === f.path}">
        <span class="fn">${esc(name)}${tags}</span><span class="lc">${f.folder ? f.count + ' files' : f.lines + ' lines'}</span>${role ? `<span class="ro">${esc(role)}</span>` : ''}</button>`;
    });
  });
  $('tree').innerHTML = h;
}
function showFile(path) {
  state.viewFile = path;
  $('viewer').innerHTML = sourceHtml(path, false);
  $('viewer').scrollTop = 0;
  document.querySelectorAll('#tree button.f').forEach(b => b.setAttribute('aria-current', b.dataset.p === path));
}
$('tree').addEventListener('click', e => { const b = e.target.closest('button.f'); if (b && !b.disabled) showFile(b.dataset.p); });

function renderAssumptions() {
  const s = project.setup;
  const cards = [
    ['Motion control', `LemLib 0.5.5 <code>moveToPoint</code>, <code>moveToPose</code>, <code>turnTo…</code> and <code>swingTo…</code> are rebuilt step for step from its source, plus your <code>moveToPoseCurve</code> and <code>moveToPointCurve</code> with <code>speedCurve</code> / <code>endCurve</code>. Gains come from setup.hpp: lateral kP ${s.lat.kP} / kD ${s.lat.kD}, angular kP ${s.ang.kP} / kD ${s.ang.kD}.`],
    ['Drivetrain', `Top speed ${(s.rpm / 60 * Math.PI * s.wheel).toFixed(0)} in/s from ${s.rpm} rpm on ${s.wheel} in wheels, ${s.track} in track. Speed follows motor power with a 0.13 s lag and a traction limit. No wheel slip, battery sag or pin weight.`],
    ['Robot shape', `A 14 in wide chassis with the claw 5 in ahead of the tracking centre. This is a guess: the real dimensions are not in the code. Goals stop the chassis; pins, cups, loaders and wall stacks do not. Edit <code>BODY</code> and <code>CLAW_FWD</code> in route_sim/src/engine.js.`],
    ['Distance sensors', `They see only the four walls at ±71 in, from the mounts <code>resetPos()</code> uses (front 5.25, sides 5.5, back 3 in). Past 2000 mm they return 9999, like the real sensor. Field elements never block them.`],
    ['Game objects', `Layout traced from the official Override field drawings; element sizes are approximate. A pin is picked up when the claw is intaking within 6.5 in and placed when released within 10 in of a goal. Loaders never run out. The robot starts with a preload.`],
    ['Timing guesses', `<code>toggleUntil()</code> always takes 0.35 s. The lift follows <code>liftTarget</code> at up to 180°/s. <code>liftPos()</code> and <code>lift.move()</code> are logged but not animated accurately.`],
  ];
  $('assume').innerHTML = cards.map(([t, p]) => `<div><h3>${t}</h3><p>${p}</p></div>`).join('');
}

// ------------------------------------------------------------------ per-frame UI
let lastNow = '';
// ------------------------------------------------------------------ SD replay
const beamColor = {front: C.good, right: C.turn, back: C.warn, left: C.hi};
let simSensors = false;
function buildPlots() {
  let scale = 2000;
  for (const values of Object.values(R.ranges))
    for (const mm of values) if (Replay.valid(mm)) scale = Math.max(scale, mm);
  $('plot-note').textContent = `Each plot spans the full run. The vertical scale is 0–${scale} mm. Gaps indicate missing readings or breaks in the trail. Drag a plot to seek.`;
  $('plots').innerHTML = Replay.sensors.map(n => {
    let path = '', pen = false;
    R.ranges[n].forEach((mm, i) => {
      if (!Replay.valid(mm)) { pen = false; return; }
      const x = (R.t[i] * 1000 / (R.duration || 1)).toFixed(2);
      const y = (100 - 100 * mm / scale).toFixed(2);
      path += (pen && !R.breaks.has(i) ? 'L' : 'M') + x + ' ' + y;
      pen = true;
    });
    return `<div class="plot"><header style="color:${beamColor[n]}">${n}<output id="value-${n}"></output></header>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-label="${n} distance over time">
      <path d="${path}" fill="none" stroke="${beamColor[n]}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
      <line id="marker-${n}" y2="100" stroke="white" vector-effect="non-scaling-stroke"/></svg></div>`;
  }).join('');
  for (const plot of $('plots').querySelectorAll('svg')) {
    const scrub = e => {
      const r = plot.getBoundingClientRect();
      seek(R.duration * (e.clientX - r.left) / r.width, {pause: true});
    };
    plot.onpointerdown = e => { plot.setPointerCapture(e.pointerId); scrub(e); };
    plot.onpointermove = e => { if (plot.hasPointerCapture(e.pointerId)) scrub(e); };
  }
}

function replayFrame(i, fraction) {
  $('tl').style.setProperty('--played', fraction * 100 + '%');
  $('rx').textContent = R.x[i].toFixed(2);
  $('ry').textContent = R.y[i].toFixed(2);
  $('rth').textContent = R.oth[i].toFixed(2) + '°';
  $('rtime').textContent = R.t[i];
  $('sample-info').textContent = `Sample ${i + 1} / ${R.t.length} · Δt ${i ? R.t[i] - R.t[i - 1] : 0} ms · ${R.breaks.size} trail breaks`;
  for (const n of Replay.sensors) {
    const mm = R.ranges[n][i];
    $('value-' + n).textContent = Replay.valid(mm) ? `${mm} mm · ${(mm / 25.4).toFixed(2)} in` :
      mm === 9999 ? 'No return' : 'Sensor error';
    $('marker-' + n).setAttribute('transform', `translate(${fraction * 1000} 0)`);
  }
}

function replayMode(active) {
  document.body.classList.toggle('replaying', active);
  $('prev').textContent = active ? '◀ Sample' : '◀ Motion';
  $('next').textContent = active ? 'Sample ▶' : 'Motion ▶';
  $('prev').title = active ? 'Previous sample (left arrow)' : 'Previous motion (left arrow)';
  $('next').title = active ? 'Next sample (right arrow)' : 'Next motion (right arrow)';
  state.sensors = active || simSensors;
  $('tgl-sensors').setAttribute('aria-pressed', state.sensors);
  $('load-error').textContent = '';
  state.t = 0;
  setPlaying(false);
}

async function loadRun(file) {
  let run;
  try {
    if (file.size > 8 * 1024 * 1024) throw Error('Choose a single route CSV under 8 MB.');
    run = Replay.parse(await file.text());
  } catch (err) {
    $('load-error').textContent = file.name + ' — ' + err.message;
    return;
  }
  if (!R.ranges) simSensors = state.sensors;
  R = {...run, entry: {alliance: 'Any'}, pins: Engine.initialPins(), events: [], segments: []};
  worldN = -1;
  replayMode(true);
  $('run-name').textContent = file.name;
  $('banner').hidden = true;
  buildTimeline(); buildPlots(); resize(); frame();
}
$('load-replay').onclick = () => $('run-file').click();
$('run-file').onchange = e => {
  const file = e.target.files[0];
  if (file) loadRun(file);
  e.target.value = '';
};
$('exit-replay').onclick = () => {
  replayMode(false);
  selectRoute(state.route);
  resize();
};

function frame(follow) {
  if (!R) return;
  const i = sampleIndex();
  draw();
  const fraction = state.t / (R.duration || 1);
  const head = $('head'); if (head) head.style.left = `calc(${fraction * 100}% - 1px)`;
  const lim = LIMIT[R.entry.alliance];
  $('clock').innerHTML = `${(state.t / 1000).toFixed(2)} s <small>/ ${(R.duration / 1000).toFixed(2)} s${lim ? ` · limit ${lim} s` : ''}</small>`;
  if (R.ranges) return replayFrame(i, fraction);
  $('t-x').textContent = R.ox[i].toFixed(1); $('t-y').textContent = R.oy[i].toFixed(1);
  $('t-th').innerHTML = `${R.oth[i].toFixed(1)}<small>°</small>`;
  $('t-v').innerHTML = `${Math.abs(R.v[i]).toFixed(0)} <small>in/s</small>`;
  $('t-pw').textContent = `${Math.round(R.cl[i])} / ${Math.round(R.cr[i])}`;
  $('t-lift').innerHTML = `${R.lift[i].toFixed(0)}<small>° → ${R.liftT[i]}°</small>`;
  $('liftfill').style.width = Math.min(100, R.lift[i]) + '%'; $('liftmark').style.left = Math.min(100, R.liftT[i]) + '%';
  const cl = R.claw[i], w = worldAt(state.t);
  $('t-claw').innerHTML = (cl < 0 ? 'intake' : cl > 0 ? 'release' : 'off') + (R.held[i] ? '<small> +pin</small>' : '');
  $('t-pins').innerHTML = `${w.placed}<small> of ${R.placed}</small>`;
  const segI = R.seg[i], seg = segI >= 0 ? R.segments[segI] : null, pc = R.line[i];
  const src = R.file ? (DATA.files[R.file] || '').split('\n') : [];
  let now;
  if (seg) now = `▶ L${seg.line}  ${esc(seg.label)} <span>· ${((state.t - seg.t0) / 1000).toFixed(2)} s in, ends by ${seg.exit === 'chained' ? 'early exit' : seg.exit}${seg.curve ? ' · speed curve' : ''}</span>`;
  else now = state.t >= R.codeEnd ? '<span>route finished</span>' : `<span>L${pc}  ${esc((src[pc - 1] || '').trim())}</span>`;
  if (seg && pc !== seg.line && state.t < R.codeEnd) now += `<br><span>code is at L${pc}  ${esc((src[pc - 1] || '').trim().slice(0, 90))}</span>`;
  if (now !== lastNow) { $('now').innerHTML = now; lastNow = now; }
  markCode(seg ? seg.line : pc, pc, follow || state.playing);
  markMotion(segI); markLog(); markSys(i);
}

// ------------------------------------------------------------------ playback
let lastTs = 0;
function tick(ts) {
  if (state.playing) {
    const dt = Math.min(100, ts - lastTs);
    state.t += dt * state.speed;
    if (state.t >= R.duration) { state.t = R.duration; setPlaying(false); }
    frame();
  }
  lastTs = ts;
  requestAnimationFrame(tick);
}
function setPlaying(p) {
  state.playing = p;
  $('play').textContent = p ? 'Pause' : state.t >= R.duration ? 'Replay' : 'Play';
}
$('play').addEventListener('click', () => { if (!state.playing && state.t >= R.duration) state.t = 0; setPlaying(!state.playing); frame(true); });
function stepMotion(dir) {
  if (R.ranges) {
    const i = sampleIndex();
    const next = dir < 0 && state.t > R.t[i] ? i : i + dir;
    return seek(R.t[Math.max(0, Math.min(next, R.t.length - 1))], {pause: true});
  }
  const ts = R.segments.map(s => s.t0);
  let t;
  if (dir > 0) t = ts.find(v => v > state.t + 5); else t = [...ts].reverse().find(v => v < state.t - 250);
  seek(t === undefined ? (dir > 0 ? R.duration : 0) : t, {pause: true});
}
$('prev').addEventListener('click', () => stepMotion(-1));
$('next').addEventListener('click', () => stepMotion(1));
$('speeds').innerHTML = [0.25, 0.5, 1, 2, 4].map(v => `<button type="button" data-v="${v}" aria-pressed="${v === 1}">${v}×</button>`).join('');
$('speeds').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.speed = +b.dataset.v; $('speeds').querySelectorAll('button').forEach(q => q.setAttribute('aria-pressed', q === b)); });
$('tgl-targets').addEventListener('click', e => { state.targets = !state.targets; e.currentTarget.setAttribute('aria-pressed', state.targets); draw(); });
$('tgl-sensors').addEventListener('click', e => { state.sensors = !state.sensors; e.currentTarget.setAttribute('aria-pressed', state.sensors); draw(); });
document.addEventListener('keydown', e => {
  if (e.target.closest('input, select, textarea')) return;
  if (e.key === ' ') { e.preventDefault(); $('play').click(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); stepMotion(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); stepMotion(-1); }
  else if (e.key === 'Home') { e.preventDefault(); seek(0, {pause: true}); }
});

// field pointer: live coordinates, click the path to jump there
cv.addEventListener('pointermove', e => {
  const r = cv.getBoundingClientRect(), fx = (e.clientX - r.left) / S - VIEW, fy = VIEW - (e.clientY - r.top) / S;
  $('cursor').textContent = Math.abs(fx) <= 72 && Math.abs(fy) <= 72 ? `x ${fx.toFixed(1)}  y ${fy.toFixed(1)}` : 'x —  y —';
});
cv.addEventListener('pointerleave', () => { $('cursor').textContent = 'x —  y —'; });
cv.addEventListener('click', e => {
  const r = cv.getBoundingClientRect(), fx = (e.clientX - r.left) / S - VIEW, fy = VIEW - (e.clientY - r.top) / S;
  let best = -1, bd = 7;
  for (let k = 0; k < R.x.length; k += 2) { const d = Math.hypot(R.x[k] - fx, R.y[k] - fy) + Math.abs(R.t[k] - state.t) * 1e-5; if (d < bd) { bd = d; best = k; } }
  if (best >= 0) seek(R.t[best], {pause: true});
});

// drop a .cpp / .hpp from the repo onto the page to re-run with your edits
document.addEventListener('dragover', e => { e.preventDefault(); });
document.addEventListener('drop', async e => {
  e.preventDefault();
  const csv = [...e.dataTransfer.files].find(f => /\.csv$/i.test(f.name));
  if (csv) return loadRun(csv);
  if (R.ranges) return;
  const names = [];
  for (const f of e.dataTransfer.files) {
    const key = Object.keys(DATA.files).find(p => p.endsWith('/' + f.name) || p === f.name);
    if (!key) continue;
    DATA.files[key] = await f.text(); names.push(f.name);
  }
  if (!names.length) return;
  project = Engine.buildProject(DATA.files);
  summarise(); buildSysmap(); renderAssumptions();
  selectRoute(Math.min(state.route, project.autons.length - 1));
  stamp(`loaded ${names.join(', ')} from disk`);
});

function stamp(extra) {
  const d = DATA.dirty || [];
  $('stamp').innerHTML = `<b>${esc(DATA.branch || '')} @ ${esc(DATA.commit || '?')}</b>${d.length ? ` + ${d.length} uncommitted file${d.length === 1 ? '' : 's'}` : ''} · built ${esc(DATA.generated)}<br>${extra || liveNote ? `<b>${esc(extra || liveNote)}</b>` : 'drop a route .cpp on the page to re-run it with your edits'}`;
}

// ------------------------------------------------------------------ live mode (python3 route_sim)
// Served by build.py --watch, the page re-runs the route in place every time a source file is saved.
let liveNote = null;
const LIVE_KEY = 'route-sim-live';
function applyData(next, note) {
  const name = project.autons[state.route] ? project.autons[state.route].name : null;
  const wasPlaying = state.playing, t = state.t;
  let np;
  try { np = Engine.buildProject(next.files); } catch (err) { stamp('live · could not read the new code: ' + err.message); return; }
  Object.keys(DATA).forEach(k => delete DATA[k]);
  Object.assign(DATA, next);
  project = np;
  if (!project.autons.length) { $('banner').hidden = false; $('banner').textContent = 'No routes found in src/auton/auton_list.cpp.'; stamp(note); return; }
  summarise(); buildSysmap(); renderAssumptions();
  let i = project.autons.findIndex(a => a.name === name);
  if (i < 0) i = Math.min(state.route, project.autons.length - 1);
  if (R.ranges) { state.route = i; stamp(note); return; }
  state.t = t;
  selectRoute(i, true);
  if (state.viewFile && DATA.files[state.viewFile] !== undefined && state.viewFile !== R.file) showFile(state.viewFile);
  setPlaying(wasPlaying && state.t < R.duration);
  stamp(note);
}
(async function live() {
  if (location.protocol !== 'http:' || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const idle = 'live · re-runs every time you save a file';
  let cur;
  try { const r = await fetch('/__live'); if (!r.ok) return; cur = await r.json(); } catch (e) { return; }
  if (!cur || typeof cur.id !== 'number') return;
  liveNote = idle; stamp();
  let fails = 0;
  for (;;) {
    let next;
    try {
      const r = await fetch('/__live?since=' + cur.id);
      if (!r.ok) throw new Error('bad answer');
      next = await r.json();
      if (fails) { fails = 0; liveNote = idle; stamp(); }
    } catch (e) {
      fails++;
      if (fails === 2) { liveNote = 'live mode stopped · run python3 route_sim again'; stamp(); }
      await sleep(Math.min(4000, 400 * fails));
      continue;
    }
    if (next.id === cur.id) continue;
    if (next.app !== cur.app) {
      try { sessionStorage.setItem(LIVE_KEY, JSON.stringify({route: project.autons[state.route] ? project.autons[state.route].name : null, t: state.t})); } catch (e) { /* private mode */ }
      location.reload();
      return;
    }
    cur = next;
    if (next.error) { stamp('live · build failed: ' + next.error); continue; }
    try {
      const d = await (await fetch('/__data')).json();
      const names = (next.changed || []).map(p => p.split('/').pop());
      const what = names.length ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '') : 'code';
      applyData(d, `live · re-ran with ${what} at ${new Date().toLocaleTimeString()}`);
    } catch (e) { /* next save tries again */ }
  }
})();

// ------------------------------------------------------------------ boot
function start(saved) {
  stamp();
  if (!project.autons.length) { $('banner').hidden = false; $('banner').textContent = 'No routes found in src/auton/auton_list.cpp.'; return; }
  summarise(); buildSysmap(); renderAssumptions();
  let first = project.autons.findIndex(isLive);
  if (first < 0) first = Math.max(0, project.autons.findIndex(a => a.name === project.defaultAuton));
  if (saved && typeof saved.route === 'string') { const k = project.autons.findIndex(a => a.name === saved.route); if (k >= 0) first = k; }
  selectRoute(first);
  if (saved && typeof saved.t === 'number') seek(saved.t);
  new ResizeObserver(resize).observe(cv);
  resize(); setPlaying(false);
  requestAnimationFrame(tick);
}
const hot = window.claude && window.claude.hot;
if (hot && hot.snapshot) hot.snapshot(() => ({route: project.autons[state.route] ? project.autons[state.route].name : null, t: state.t}));
let resumed = null;
try { resumed = JSON.parse(sessionStorage.getItem(LIVE_KEY) || 'null'); sessionStorage.removeItem(LIVE_KEY); } catch (e) { /* no storage */ }
if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || resumed || {});
})();
