// Run with node --test route_sim/replay.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Replay = require('./src/replay');
const Engine = require('./src/engine');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const header = read('src/util/telemetry.cpp').match(/"(elapsed_ms,.*?)\\n"/)[1];
const first = '0,-61.5,0,90,100,9999,2147483647,400';

test('recorder header, units, orientation, sensor order and missing returns', () => {
  const run = Replay.parse('\ufeff' + header + '\r\n' + first + '\r\n');
  assert.equal(run.th[0], Math.PI / 2);
  assert.equal(run.oth[0], 90);
  assert.equal(run.x[0], -61.5);
  assert.deepEqual(Replay.sensors.map(n => run.ranges[n][0]), [100, 9999, 2147483647, 400]);
  assert.deepEqual([100, 9999, 2147483647, 0, -1].map(Replay.valid), [true, false, false, false, false]);
});

test('timestamp lookup and discontinuities use recorded time and position', () => {
  const run = Replay.parse([header, first, '11,-61,0,359,1,2,3,4',
    '24,0,0,0,1,2,3,4', '110,1,0,0,1,2,3,4'].join('\n'));
  assert.deepEqual([0, 10, 11, 23, 24, 109, 110].map(t => Replay.indexAt(run.t, t)), [0, 0, 1, 1, 2, 2, 3]);
  assert.deepEqual([...run.breaks], [2, 3]);
});

test('invalid logs cannot silently shift channels or corrupt playback', () => {
  for (const csv of ['time,x,y,theta', header, header + '\n0,1,2', header + '\n' + first + '\n' + first,
    header + '\n' + first.replace('-61.5', ''), header + '\n' + first.replace('90', 'NaN')])
    assert.throws(() => Replay.parse(csv));
});

test('a full buffer is playable through the last sample', () => {
  const csv = Array.from({length: 12001}, (_, i) => i * 10 + ',1,2,3,4,5,6,7');
  const run = Replay.parse([header, ...csv].join('\n'));
  assert.equal(run.duration, 120000);
  assert.equal(Replay.indexAt(run.t, run.duration), 12000);
});

test('three_pin_C samples cover the match cutoff, full route and injected faults', () => {
  const sample = suffix => Replay.parse(read('route_sim/samples/synthetic_three_pin_C_red_' + suffix + '.csv'));
  const match = sample('match'), full = sample('full'), drift = sample('drift');
  assert.equal(match.duration, 15000);
  assert.equal(match.t.length, 1501);
  assert.equal(match.breaks.size, 0);
  assert.ok(full.duration > match.duration);
  for (const key of ['t', 'x', 'y', 'oth']) assert.deepEqual(full[key].slice(0, match.t.length), match[key]);
  for (const n of Replay.sensors) assert.deepEqual(full.ranges[n].slice(0, match.t.length), match.ranges[n]);
  assert.equal(drift.ranges.right[Replay.indexAt(drift.t, 3000)], 2147483647);
  assert.deepEqual([...drift.breaks].map(i => drift.t[i]), [10100]);
});

test('simulator still finds the active autonomous through recorder hooks', () => {
  const files = {};
  for (const p of ['src/main.cpp', 'src/auton/auton_list.cpp', 'include/eternity_template/setup.hpp'])
    files[p] = read(p);
  const project = Engine.buildProject(files);
  assert.ok(project.autons.some(a => a.call === project.autonomousCall.text));
});
