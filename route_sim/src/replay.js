// Recorded samples use the brain clock. Never resample a pose reset or fill in a missing return.
const Replay = (() => {
  'use strict';
  const sensors = ['front', 'right', 'back', 'left'];
  const columns = ['elapsed_ms', 'x_in', 'y_in', 'theta_deg', ...sensors.map(s => s + '_mm')];
  function parse(text) {
    const lines = text.trim().split(/\r?\n/);
    const header = lines.shift().split(',').map(s => s.trim());
    const idx = columns.map(c => header.indexOf(c));
    if (idx.includes(-1)) throw Error('Expected a route log with columns ' + columns.join(', '));
    const t = [], x = [], y = [], th = [], oth = [], breaks = new Set();
    const ranges = Object.fromEntries(sensors.map(s => [s, []]));
    if (!lines.length) throw Error('No recorded samples in this file.');
    for (const [i, line] of lines.entries()) {
      const cells = line.split(',');
      const values = idx.map(k => cells[k]?.trim() ? Number(cells[k]) : NaN);
      const [ms, px, py, deg, ...mm] = values;
      if (cells.length !== header.length || !values.every(Number.isFinite) ||
          !Number.isSafeInteger(ms) || ms < 0 || !mm.every(Number.isInteger))
        throw Error('Invalid sample on CSV line ' + (i + 2));
      if (i && ms <= t[i - 1]) throw Error('Time must increase on CSV line ' + (i + 2));
      // A new setPose or a sampling gap should not look like a long drive.
      if (i && (ms - t[i - 1] > 50 || Math.hypot(px - x[i - 1], py - y[i - 1]) > 4)) breaks.add(i);
      t.push(ms); x.push(px); y.push(py); oth.push(deg); th.push(deg * Math.PI / 180);
      sensors.forEach((s, j) => ranges[s].push(mm[j]));
    }
    return {t, x, y, th, oth, ox: x, oy: y, ranges, breaks, duration: t.at(-1)};
  }

  function indexAt(times, ms) {
    let lo = 0, hi = times.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= ms) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  const valid = mm => mm > 0 && mm < 9999;
  return {parse, sensors, valid, indexAt};
})();
if (typeof module !== 'undefined') module.exports = Replay;
