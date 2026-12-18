// Run node route_sim/generate_samples.js from the project root.
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('./src/engine');
const Replay = require('./src/replay');
const files = {};
for (const file of ['src/main.cpp', 'include/eternity_template/setup.hpp', 'src/auton/auton_list.cpp',
                    'src/auton/match_routes/three_pin.cpp']) {
  files[file] = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
}
const project = Engine.buildProject(files);
const route = project.autons.find(a => a.call === 'three_pin_C(true)');
if (!route) throw Error('Expected the red three_pin_C entry in auton_list.cpp');
const dir = path.join(__dirname, 'samples');
fs.mkdirSync(dir, {recursive: true});

function generate(suffix, drift = false) {
  const rows = [];
  const run = Engine.simulate(project, route, {
    driftPct: drift ? 2 : 0, imuPct: drift ? 0.5 : 0,
    onSample(t, x, y, theta, read) {
      // Inject a logger stall and a missing right sensor only in the exported log.
      if (drift && t > 10000 && t < 10100) return;
      const ranges = Replay.sensors.map(name =>
        drift && name === 'right' && t >= 3000 && t < 3500 ? 2147483647 : read(name));
      rows.push([t, ...[x, y, theta].map(n => n.toFixed(5)), ...ranges]);
    },
  });
  if (run.error || run.cutoff) throw Error(run.error?.msg || 'Simulation timed out');
  // Stop at the last queued motion, excluding the viewer's 700 ms settling tail.
  const end = Math.max(run.codeEnd, ...run.segments.map(s => s.t1));
  const cutoff = suffix === 'full' ? end : Math.min(15000, end);
  const header = 'elapsed_ms,x_in,y_in,theta_deg,front_mm,right_mm,back_mm,left_mm';
  const csv = [header, ...rows.filter(row => row[0] <= cutoff).map(row => row.join(','))].join('\n') + '\n';
  const parsed = Replay.parse(csv);
  const filename = 'synthetic_three_pin_C_red_' + suffix + '.csv';
  fs.writeFileSync(path.join(dir, filename), csv);
  console.log(filename, parsed.t.length, 'samples,', parsed.duration, 'ms,', parsed.breaks.size, 'breaks');
}

generate('match');
generate('full');
generate('drift', true);
