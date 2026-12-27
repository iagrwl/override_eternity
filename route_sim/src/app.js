'use strict';
const $ = id => document.getElementById(id);
let run, time, index, lastTick, animation, playing = false;
const seconds = ms => (ms / 1000).toFixed(2) + ' s';

function buildSensors() {
  $('sensors').replaceChildren();
  for (const name of Replay.sensors) {
    const row = document.createElement('div');
    row.className = 'sensor';
    row.style.color = 'var(--' + name + ')';
    // All four traces use the same time axis and a 0–2000 mm scale.
    let trace = '', connected = false;
    run.ranges[name].forEach((mm, i) => {
      if (!Replay.valid(mm)) { connected = false; return; }
      const x = 1000 * run.t[i] / (run.duration || 1);
      trace += (connected && !run.breaks.has(i) ? 'L' : 'M') + x.toFixed(2) + ' ' + (100 - mm / 20);
      connected = true;
    });
    row.innerHTML = `<span>${name[0].toUpperCase() + name.slice(1)}</span>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-label="${name} distance over time">
        <path d="${trace}" stroke="currentColor" fill="none" stroke-width="1.4" vector-effect="non-scaling-stroke"/>
        <line id="${name}-cursor" y2="100" stroke="white" vector-effect="non-scaling-stroke"/>
      </svg><output id="${name}"></output>`;
    const graph = row.querySelector('svg');
    function scrub(event) {
      const box = graph.getBoundingClientRect();
      seek((event.clientX - box.left) / box.width * run.duration);
    }
    graph.onpointerdown = e => { graph.setPointerCapture(e.pointerId); scrub(e); };
    graph.onpointermove = e => { if (graph.hasPointerCapture(e.pointerId)) scrub(e); };
    $('sensors').append(row);
  }
}

function buildResets() {
  const menu = $('resets');
  menu.disabled = !run.resets.length;
  menu.replaceChildren(new Option('', ''));
  menu.options[0].disabled = true;
  for (const event of run.resets) {
    menu.add(new Option(event.label, event.ms));
    const mark = document.createElement('b');
    mark.style.left = 100 * event.ms / (run.duration || 1) + '%';
    $('marks').append(mark);
  }
}
$('resets').onchange = e => {
  const ms = Number(e.target.value);
  e.target.selectedIndex = 0;
  e.target.blur();
  seek(ms);
};

function render(ms) {
  time = Math.max(0, Math.min(ms, run.duration));
  $('seek').value = time;
  const i = Replay.indexAt(run.t, time);
  if (index === i) return;
  index = i;
  const reset = Replay.activeReset(run, run.t[i]);
  $('reset-row').classList.toggle('active', !!reset);
  $('resets').options[0].text = reset ? reset.label : run.resets.length ? 'Jump to reset (' + run.resets.length + ')' :
    run.hasResetData ? 'No resets' : 'No reset data';
  const compare = run.uncorrected && $('compare').checked;
  Field.show(run, i, reset, compare, $('zoom').checked);
  $('raw-pose').hidden = !compare || run.ekfEnabled === null;
  if (!$('raw-pose').hidden) {
    const raw = run.uncorrected;
    $('raw-pose').textContent = 'Raw X ' + raw.x[i].toFixed(2) + ' · Y ' + raw.y[i].toFixed(2) + ' in';
  }
  $('gap').textContent = compare ? 'Gap ' + Math.hypot(run.x[i] - run.uncorrected.x[i],
    run.y[i] - run.uncorrected.y[i]).toFixed(2) + ' in' : '';
  $('x').textContent = run.x[i].toFixed(2);
  $('y').textContent = run.y[i].toFixed(2);
  $('heading').textContent = run.heading[i].toFixed(2) + '°';
  $('time').textContent = seconds(run.t[i]);
  $('sample').textContent = 'Sample ' + (i + 1) + ' / ' + run.t.length + ' · ' + run.t[i] + ' ms';
  for (const name of Replay.sensors) {
    const mm = run.ranges[name][i];
    $(name).parentElement.classList.toggle('active', !!reset?.used.includes(name));
    $(name).classList.toggle('missing', !Replay.valid(mm));
    $(name).textContent = name === 'back' && mm === -1 && run.ekfEnabled !== null ? 'Not fitted' :
      Replay.valid(mm) ? mm + ' mm' : mm === 9999 ? 'No return' : 'Sensor error';
    $(name + '-cursor').setAttribute('transform', 'translate(' + 1000 * run.t[i] / (run.duration || 1) + ' 0)');
  }
}

function setPlaying(active) {
  cancelAnimationFrame(animation);
  playing = active;
  $('symbol').setAttribute('d', playing ? 'M5 4h5v16H5z M14 4h5v16h-5z' : 'M7 4v16l13-8Z');
  $('play').title = playing ? 'Pause' : 'Play';
  $('play').setAttribute('aria-label', $('play').title);
  lastTick = performance.now();
}
function frame(now) {
  if (!playing) return;
  render(time + Math.max(0, now - lastTick) * Number($('speed').value));
  lastTick = now;
  if (time >= run.duration) setPlaying(false);
  else animation = requestAnimationFrame(frame);
}
function seek(ms) { setPlaying(false); render(ms); }
function step(delta) {
  seek(run.t[Math.max(0, Math.min(index + delta, run.t.length - 1))]);
}
$('play').onclick = () => {
  if (playing) return setPlaying(false);
  if (time >= run.duration) render(0);
  setPlaying(true);
  animation = requestAnimationFrame(frame);
};
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('seek').oninput = e => seek(Number(e.target.value));
$('rays').onchange = e => $('beams').style.display = e.target.checked ? '' : 'none';
for (const id of ['compare', 'zoom']) {
  $(id).onchange = () => { index = -1; render(time); };
}
document.addEventListener('keydown', e => {
  if (e.target.matches('select, input[type=checkbox]') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === ' ') $('play').click();
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'Home') seek(0);
  else if (e.key === 'End') seek(run.duration);
  else return;
  e.preventDefault();
});

function load(csv, filename) {
  run = Replay.parse(csv);
  $('recorded').textContent = run.ekfEnabled === null ? 'Recorded pose' :
    run.ekfEnabled ? 'EKF pose' : 'EKF off';
  $('comparison-label').textContent = run.ekfEnabled === null ? 'Without resets' : 'Raw odometry';
  $('compare').disabled = !run.uncorrected;
  $('compare').checked = !!run.uncorrected;
  $('compare-note').hidden = !!run.uncorrected;
  $('error').textContent = '';
  $('source').textContent = filename ? 'Recorded run' : 'Sample run';
  $('name').textContent = filename || 'Three pin C · Red';
  $('demo').hidden = !filename;
  const breaks = run.breaks.size;
  $('info').textContent = run.t.length.toLocaleString('en-US') + ' samples · ' + seconds(run.duration)
    + ' · ' + breaks + (breaks === 1 ? ' trail break' : ' trail breaks');
  $('duration').textContent = '/ ' + seconds(run.duration);
  $('seek').max = run.duration;
  $('marks').replaceChildren();
  for (const i of run.breaks) {
    const mark = document.createElement('i');
    mark.style.left = 100 * run.t[i] / run.duration + '%';
    $('marks').append(mark);
  }
  Field.load(run);
  buildSensors();
  buildResets();
  index = -1;
  seek(0);
}
async function openFile(file) {
  if (!file) return;
  setPlaying(false);
  try {
    if (file.size > 8 * 1024 * 1024) throw Error('Choose a run CSV smaller than 8 MB.');
    load(await file.text(), file.name);
  } catch (err) {
    $('error').textContent = file.name + ' — ' + err.message;
  }
}
$('open').onclick = () => $('file').click();
$('file').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
document.ondragover = e => e.preventDefault();
document.ondrop = e => { e.preventDefault(); openFile(e.dataTransfer.files[0]); };
$('demo').onclick = () => load(demoCSV);
$('ekf-demo').onclick = () => {
  // Illustrative northbound drive with accumulating lateral drift.
  const rows = ['elapsed_ms,x_in,y_in,theta_deg,front_mm,right_mm,back_mm,left_mm,raw_x_in,raw_y_in,ekf_enabled'];
  for (let i = 0; i <= 400; i++) {
    const t = i / 400, y = -36 * Math.cos(Math.PI * t);
    const drift = 8 * t * t;
    const x = drift - 7 * Math.floor(i / 4) ** 2 / 10000;
    const front = y < -11 ? -1 : Math.round((67 - y) * 25.4);
    rows.push([i * 20, x, y, 0, front, 1694, -1, 1694, drift, y, 1].join(','));
  }
  load(rows.join('\n'), 'Lateral drift');
  $('source').textContent = 'Synthetic EKF demo';
  $('play').click();
};
load(demoCSV);
