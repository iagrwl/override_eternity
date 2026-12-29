// Run with node --test route_sim/replay.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Replay = require('./src/replay');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const extendedHeader = read('src/util/telemetry.cpp').match(/"(elapsed_ms,.*?)\\n"/)[1];
const currentHeader = extendedHeader.split(',ekf_tick_ms')[0];
const recorderHeader = currentHeader.split(',raw_x_in')[0];
const header = recorderHeader.replace(',reset_dx_in,reset_dy_in', '');
const first = '0,-61.5,0,90,100,9999,2147483647,400,0';

test('filter decisions use their own readings and preserve repeated ticks', () => {
  const tail = ',0,0,-61.5,0,1,120,0.45,0.32,used_y,105,4.5,0.12,65,50,outlier,722,55,0,20,45,turn,9999,23,0,-1,-1';
  const log = [extendedHeader, first + tail, '10' + first.slice(1) + tail].join('\n');
  const run = Replay.parse(log);
  assert.equal(run.ranges.front[0], 100);
  assert.equal(run.diagnostics[0].front.mm, 105);
  assert.equal(run.diagnostics[0].front.gain, 0.12);
  assert.equal(run.diagnostics[0].right.status, 'outlier');
  assert.equal(run.diagnostics[0].left.status, 'turn');
  assert.deepEqual(run.diagnostics[0], run.diagnostics[1]);
  for (const bad of ['bad', '0', '']) assert.throws(() => Replay.parse(log.replace('used_y', bad)));
  assert.throws(() => Replay.parse(log.replace('0.12,65', '1.2,65')));
  assert.throws(() => Replay.parse(log.replace('ekf_front_gain', 'lost')));
  assert.equal(Replay.parse(currentHeader + '\n' + first + ',0,0,-61.5,0,1').diagnostics, null);
});

test('recorded raw coordinates already exclude manual and EKF corrections', () => {
  const log = [currentHeader, first + ',0,0,-61.5,0,1',
    '10,-57,2,90,100,500,-1,400,1,3,1,-61,0,1'].join('\n');
  const run = Replay.parse(log);
  assert.equal(run.ekfEnabled, true);
  assert.deepEqual(run.uncorrected.x, [-61.5,-61]);
  assert.equal(run.uncorrected.y[1], 0);
  assert.equal(run.resets.length, 1);
  assert.equal(Replay.parse(currentHeader + '\n' + first + ',0,0,-61.5,0,0').ekfEnabled, false);
  assert.throws(() => Replay.parse(log.replace(',-61,0,1', ',,0,1')));
  assert.throws(() => Replay.parse(log.replace(',raw_x_in', '')));
});

test('recorder header, units, orientation, sensor order and missing returns', () => {
  const run = Replay.parse('\ufeff' + recorderHeader + '\r\n' + first + ',0,0\r\n');
  assert.equal(run.heading[0], 90);
  assert.equal(run.x[0], -61.5);
  assert.deepEqual(Replay.sensors.map(n => run.ranges[n][0]), [100, 9999, 2147483647, 400]);
  assert.deepEqual([100, 9999, 2147483647, 0, -1].map(Replay.valid), [true, false, false, false, false]);
});

test('timestamp lookup and discontinuities use recorded time and position', () => {
  const run = Replay.parse([header, first, '11,-61,0,359,1,2,3,4,0',
    '24,0,0,0,1,2,3,4,0', '110,1,0,0,1,2,3,4,0'].join('\n'));
  assert.deepEqual([0, 10, 11, 23, 24, 109, 110].map(t => Replay.indexAt(run.t, t)), [0, 0, 1, 1, 2, 2, 3]);
  assert.deepEqual([...run.breaks], [2, 3]);
  assert.deepEqual(run.resets, []);
});

test('old files have no reset information and malformed flags are rejected', () => {
  const old = Replay.parse('elapsed_ms,x_in,y_in,theta_deg,front_mm,right_mm,back_mm,left_mm\n0,0,0,90,1,2,3,4');
  assert.equal(old.hasResetData, false);
  assert.equal(old.uncorrected, null);
  assert.equal(Replay.parse(header + '\n' + first).uncorrected, null);
  assert.deepEqual(old.resets, []);
  for (const mask of ['32', '-1', '', '1.2', 'bad'])
    assert.throws(() => Replay.parse(header + '\n' + first.slice(0,-1) + mask), /mask/);
});

test('comparison preserves motion on a reset tick and carries the signed correction through turns', () => {
  const run = Replay.parse([recorderHeader, '0,0,0,0,1,2,3,4,0,0,0',
    '10,6,1,0,1,2,3,4,2,6,0', '20,6,1,90,1,2,3,4,0,0,0',
    '30,5,4,90,1,2,3,4,9,-2,3', '40,6,4,90,1,2,3,4,0,0,0'].join('\n'));
  assert.deepEqual(run.uncorrected.x, [0, 0, 0, 1, 2]);
  assert.deepEqual(run.uncorrected.y, [0, 1, 1, 1, 1]);
  assert.deepEqual([...run.breaks], [1]);
  assert.equal(run.uncorrected.breaks.size, 0);
  assert.throws(() => Replay.parse(header + ',reset_dx_in\n' + first + ',1'));
  assert.throws(() => Replay.parse(recorderHeader + '\n' + first + ',0,NaN'));
});

test('distinguish a saved front reference from a live reading', () => {
  const run = Replay.parse(header + '\n' + first.slice(0, -1) + '16');
  assert.deepEqual(run.resets[0].used, []);
  assert.match(run.resets[0].label, /Front reference/);
});

test('invalid logs cannot silently shift channels or corrupt playback', () => {
  for (const csv of ['time,x,y,theta', header, header + '\n0,1,2', header + '\n' + first + '\n' + first,
    header + '\n' + first.replace('-61.5', ''), header + '\n' + first.replace('90', 'NaN')])
    assert.throws(() => Replay.parse(csv));
});

test('a full buffer is playable through the last sample', () => {
  const csv = Array.from({length: 12001}, (_, i) => i * 10 + ',1,2,3,4,5,6,7,0,0,0');
  const run = Replay.parse([recorderHeader, ...csv].join('\n'));
  assert.equal(run.duration, 120000);
  assert.equal(Replay.indexAt(run.t, run.duration), 12000);
});

test('three_pin_C samples cover the match cutoff, full route and injected faults', () => {
  const sample = suffix => Replay.parse(read('route_sim/samples/synthetic_three_pin_C_red_' + suffix + '.csv'));
  const match = sample('match'), full = sample('full'), drift = sample('drift');
  assert.equal(match.duration, 15000);
  assert.equal(match.t.length, 1501);
  assert.equal(match.breaks.size, 0);
  assert.equal(match.uncorrected.x[0], match.x[0]);
  assert.equal(match.uncorrected.y[0], match.y[0]);
  assert.equal(match.uncorrected.x[840].toFixed(2), '-43.04');
  assert.equal(match.uncorrected.y[840].toFixed(2), '-22.10');
  assert.deepEqual([...drift.uncorrected.breaks], [...drift.breaks]);
  assert.deepEqual(match.resets.map(e => e.ms), [530, 570, 2690, 8400]);
  assert.deepEqual(full.resets, match.resets);
  assert.deepEqual(drift.resets.map(e => e.ms), [530, 570, 2680, 8350]);
  assert.equal(Replay.activeReset(match, 529), undefined);
  assert.deepEqual(Replay.activeReset(match, 530).used, ['right', 'left']);
  assert.deepEqual(Replay.activeReset(match, 570).used, ['back']);
  assert.deepEqual(Replay.activeReset(match, 2690).used, ['right']);
  assert.deepEqual(Replay.activeReset(match, 8400).used, ['front', 'left']);
  assert.equal(Replay.activeReset(match, 9000), undefined);
  assert.ok(full.duration > match.duration);
  for (const key of ['t', 'x', 'y', 'heading']) assert.deepEqual(full[key].slice(0, match.t.length), match[key]);
  for (const n of Replay.sensors) assert.deepEqual(full.ranges[n].slice(0, match.t.length), match.ranges[n]);
  assert.equal(drift.ranges.right[Replay.indexAt(drift.t, 3000)], 2147483647);
  assert.deepEqual([...drift.breaks].map(i => drift.t[i]), [10100]);
});

test('offline demo matches the three_pin_C red match log', () => {
  const embedded = read('route_sim/samples/demo.js').split('`')[1];
  assert.deepEqual(Replay.parse(embedded), Replay.parse(read('route_sim/samples/synthetic_three_pin_C_red_match.csv')));
});
