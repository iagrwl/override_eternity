// Override field in inches, origin at center. SVG's y axis points down.
const Field = (() => {
  const svg = document.getElementById('field');
  // Inches about the turning center, shared by replay and planner.
  const width = 12.6, length = 17.5;
  const footprint = `x="${-width / 2}" y="${-length / 2}" width="${width}" height="${length}"`;
  const red = '#fd6867', blue = '#5b9eff', yellow = '#ffd365';
  const mounts = {front: 5.25, right: 5.5, back: 3, left: 5.5};
  const current = {front: [4, 3.8], right: [4.3, -2.25], left: [4.3, 2.25]};
  let layout = '';
  for (let i = -72; i < 72; i += 24) {
    for (let j = -72; j < 72; j += 24) {
      const fill = (i + j) % 48 ? '#30373c' : '#343b40';
      layout += `<rect x="${i}" y="${j}" width="24" height="24" fill="${fill}" stroke="#20262a" stroke-width=".35"/>`;
    }
  }
  layout += `<path fill="none" stroke="#a5adb0" stroke-width=".65"
    d="M-60 60L-12 12 M12 -12L60 -60 M-60 -59L-12 -11 M-59 -60L-11 -12
       M12 11L60 59 M11 12L59 60 M-24 0L0 -24 24 0 0 24Z"/>
    <rect x="-72.7" y="-72.7" width="145.4" height="145.4" rx="1" stroke="#657077" stroke-width="1.4" fill="none"/>`;
  for (const side of [-1, 1]) {
    const color = side < 0 ? red : blue;
    layout += `<g transform="scale(${side} 1)" fill="none" stroke="${color}" stroke-width=".65">
      <path d="M72 -72V72 M60 -72V-48H72 M60 72V48H72"/>
      <path fill="#1d2226" d="M69 -64h6v8h-6Z M69 56h6v8h-6Z"/></g>`;
    for (const sign of [-1, 1]) {
      const fill = side === sign ? color : '#202529';
      for (const [x, y] of [[48, 24], [24, 48]]) {
        layout += `<g transform="translate(${side * x} ${-sign * y})">
          <rect x="-3.4" y="-3.4" width="6.8" height="6.8" rx="1.2" fill="${fill}" stroke="#ffffff50" stroke-width=".35"/>
          <circle r="1.65" fill="#12161a" opacity=".75"/></g>`;
      }
    }
  }
  layout += '<rect x="-4" y="-4" width="8" height="8" rx="1.5" fill="#191d20"/>';
  for (const angle of [0, 90, 180, 270]) {
    layout += `<g transform="rotate(${angle})"><rect x="-12" y="-75" width="24" height="2" rx=".6" fill="${yellow}"/>
      <circle cx="24" cy="-68.5" r="1.5" fill="${yellow}"/><circle cx="-24" cy="-68.5" r="1.5" fill="${yellow}"/></g>`;
  }
  for (const n of [-48, -24, 0, 24, 48]) {
    layout += `<g fill="#96a2ab" font-size="2.8" text-anchor="middle" font-family="monospace">
      <text x="${n}" y="79">${n}</text><text x="-78" y="${1 - n}">${n}</text></g>`;
  }
  const beams = Replay.sensors.map(n => `<g id="beam-${n}" style="color:var(--${n})">
    <line stroke="currentColor" stroke-width=".55" stroke-dasharray="1.2 .7"/><circle r=".95" fill="currentColor"/></g>`).join('');
  svg.innerHTML = '<g id="field-layout">' + layout + '</g>' + `
    <g fill="none" stroke-linejoin="round" stroke-linecap="round">
      <path id="route" stroke="#e0f3af" stroke-width=".75" opacity=".68"/>
      <path id="travelled" stroke="var(--accent)" stroke-width="1.15"/>
      <path id="ghost-trail" stroke="var(--ghost)" stroke-width=".6" stroke-dasharray="1.5 1.4"/>
    </g>
    <g id="beams">${beams}</g>
    <g id="robot" fill="none" stroke="var(--accent)" stroke-width=".7">
      <rect ${footprint}/>
      <path fill="var(--accent)" stroke="none" d="M0 -6L2.5 -1.6L0 -2.6L-2.5 -1.6Z"/>
      <circle cx="0" cy="0" r="1.05" fill="white" stroke="#101315" stroke-width=".55"/>
    </g>
    <g id="ghost" fill="none" stroke="var(--ghost)" stroke-width=".55">
      <rect ${footprint} stroke-dasharray="1.7 1"/>
      <path d="M0 -6L2.5 -1.6L0 -2.6L-2.5 -1.6Z" stroke-width=".35"/>
      <circle r="1.25" stroke-width=".4"/>
    </g>`;

  // Precompute path segments once. Split across odometry jumps and dropped samples.
  function trail(track) {
    let path = '';
    const ends = track.x.map((x, i) => {
      path += (!i || track.breaks.has(i) ? 'M' : 'L') + x.toFixed(2) + ' ' + (-track.y[i]).toFixed(2);
      return path.length;
    });
    return i => path.slice(0, ends[i]);
  }
  let recordedPath, ghostPath;
  function load(run) {
    recordedPath = trail(run);
    ghostPath = run.uncorrected && trail(run.uncorrected);
    svg.querySelector('#route').setAttribute('d', recordedPath(run.t.length - 1));
  }
  function show(run, i, reset, compare, zoom) {
    const x = run.x[i], y = -run.y[i];
    const ghost = svg.querySelector('#ghost'), ghostTrail = svg.querySelector('#ghost-trail');
    ghost.style.display = ghostTrail.style.display = compare ? '' : 'none';
    const gx = compare ? run.uncorrected.x[i] : x, gy = compare ? -run.uncorrected.y[i] : y;
    if (compare) {
      ghost.setAttribute('transform', `translate(${gx} ${gy}) rotate(${run.heading[i]})`);
      ghostTrail.setAttribute('d', ghostPath(i));
    }
    // Follow the midpoint and keep both rectangles in view when zoomed.
    const size = Math.max(38, Math.abs(x - gx) + 24, Math.abs(y - gy) + 24);
    svg.setAttribute('viewBox', zoom ? `${(x + gx - size) / 2} ${(y + gy - size) / 2} ${size} ${size}` : '-82 -78 160 160');
    svg.querySelector('#robot').setAttribute('transform', `translate(${x} ${y}) rotate(${run.heading[i]})`);
    svg.querySelector('#travelled').setAttribute('d', recordedPath(i));
    Replay.sensors.forEach((name, k) => {
      const beam = svg.querySelector('#beam-' + name);
      const reading = run.diagnostics?.[i][name];
      const mm = reading?.mm ?? run.ranges[name][i];
      beam.style.color = reading ? Replay.decisions[reading.status][1] : 'var(--' + name + ')';
      beam.classList.toggle('active', !!reset?.used.includes(name));
      beam.style.display = Replay.valid(mm) ? '' : 'none';
      if (!Replay.valid(mm)) return;
      const [start, side] = run.ekfEnabled !== null && current[name] || [mounts[name], 0];
      const end = start + mm / 25.4;
      beam.setAttribute('transform', `translate(${x} ${y}) rotate(${run.heading[i] + 90 * k}) translate(${side} 0)`);
      beam.firstElementChild.setAttribute('y1', -start);
      beam.firstElementChild.setAttribute('y2', -end);
      beam.lastElementChild.setAttribute('cy', -end);
    });
  }
  return {load, show, footprint};
})();
