// Recorded samples use the brain clock. Never resample a pose reset or fill in a missing return.
const Replay = (() => {
  'use strict';
  const sensors = ['front', 'right', 'back', 'left'];
  const tracked = ['front', 'right', 'left'];
  const decisions = {
    used_x: ['Used X', '#6befa6'], used_y: ['Used Y', '#6befa6'],
    outlier: ['Outlier', '#ff746e'], turn: ['Turning', '#ffcf68'],
    small: ['Small object', '#ef9aff'],
    motion: ['Moving along beam', '#ffcf68'], angle: ['Off angle', '#ffcf68'],
    corner: ['Corner', '#b4bec7'], range: ['Out of range', '#b4bec7'],
    error: ['Sensor error', '#ff746e'], no_return: ['No return', '#b4bec7'],
    pending: ['Waiting', '#b4bec7']
  };
  const diagnosticColumns = ['ekf_tick_ms', 'ekf_sd_x_in', 'ekf_sd_y_in',
    ...tracked.flatMap(n => ['status','mm','expected_in','gain','size','confidence'].map(k => 'ekf_' + n + '_' + k))];
  function readFrame(cells, indices, line) {
    const invalid = () => { throw Error('Invalid EKF diagnostics on CSV line ' + line); };
    const fields = indices.map(k => cells[k].trim());
    const number = k => {
      if (!fields[k] || !Number.isFinite(+fields[k])) invalid();
      return +fields[k];
    };
    const frame = {tick: number(0), sdX: number(1), sdY: number(2)};
    if (!Number.isSafeInteger(frame.tick) || frame.tick < 0 || frame.sdX < 0 || frame.sdY < 0) invalid();
    tracked.forEach((name, i) => {
      const k = 3 + i * 6, status = fields[k];
      const mm = number(k+1), expected = number(k+2), gain = number(k+3);
      const size = number(k+4), confidence = number(k+5);
      if (!Object.hasOwn(decisions, status) || gain < 0 || gain > 1 ||
          ![mm,size,confidence].every(Number.isInteger)) invalid();
      frame[name] = {status, mm, expected, gain, size, confidence};
    });
    return frame;
  }
  const columns = ['elapsed_ms', 'x_in', 'y_in', 'theta_deg', ...sensors.map(s => s + '_mm')];
  function parse(text) {
    const lines = text.trim().split(/\r?\n/);
    const header = lines.shift().split(',').map(s => s.trim());
    const idx = columns.map(c => header.indexOf(c));
    const diagnosticIndices = diagnosticColumns.map(c => header.indexOf(c));
    const diagnostics = diagnosticIndices.some(k => k >= 0) ? [] : null;
    if (diagnostics && diagnosticIndices.includes(-1)) throw Error('Incomplete EKF diagnostics.');
    const resetColumn = header.indexOf('reset_mask');
    const dx = header.indexOf('reset_dx_in'), dy = header.indexOf('reset_dy_in');
    if ((dx >= 0) !== (dy >= 0)) throw Error('Both X and Y reset corrections are required.');
    const raw = ['raw_x_in', 'raw_y_in', 'ekf_enabled'].map(k => header.indexOf(k));
    const hasRaw = raw.some(k => k >= 0);
    if (hasRaw && raw.includes(-1)) throw Error('Incomplete raw odometry columns.');
    let ekfEnabled = null;
    const uncorrected = hasRaw || dx >= 0 ? {x: [], y: [], breaks: new Set()} : null;
    let shiftX = 0, shiftY = 0;
    const resets = [];
    if (idx.includes(-1)) throw Error('Expected a route log with columns ' + columns.join(', '));
    const t = [], x = [], y = [], heading = [], breaks = new Set();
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
      if (diagnostics) diagnostics.push(readFrame(cells, diagnosticIndices, i + 2));
      if (dx >= 0) {
        // Wall resets translate the field pose without rotating it. Keep all
        // movement between samples, even on ticks with multiple corrections.
        const moveX = Number(cells[dx]), moveY = Number(cells[dy]);
        if (!cells[dx].trim() || !cells[dy].trim() || !Number.isFinite(moveX) || !Number.isFinite(moveY))
          throw Error('Invalid reset correction on CSV line ' + (i + 2));
        shiftX += moveX; shiftY += moveY;
      }
      if (uncorrected) {
        let ux = px - shiftX, uy = py - shiftY;
        if (hasRaw) {
          const [rx, ry, mode] = raw.map(k => cells[k].trim() ? Number(cells[k]) : NaN);
          if (![rx, ry].every(Number.isFinite) || ![0, 1].includes(mode) ||
              (i && ekfEnabled !== Boolean(mode))) throw Error('Invalid odometry on CSV line ' + (i + 2));
          ekfEnabled = Boolean(mode);
          ux = rx; uy = ry;
        }
        if (i && (ms - t[i - 1] > 50 || Math.hypot(ux - uncorrected.x[i - 1], uy - uncorrected.y[i - 1]) > 4))
          uncorrected.breaks.add(i);
        uncorrected.x.push(ux); uncorrected.y.push(uy);
      }
      if (resetColumn >= 0) {
        const mask = Number(cells[resetColumn]);
        if (!cells[resetColumn].trim() || !Number.isInteger(mask) || mask < 0 || mask > 31)
          throw Error('Invalid reset mask on CSV line ' + (i + 2));
        if (mask) {
          const used = sensors.filter((_, bit) => mask & (1 << bit));
          const names = used.map(n => n[0].toUpperCase() + n.slice(1));
          if (mask & 16) names.push('Front reference');
          resets.push({ms, used, label: (ms / 1000).toFixed(3) + ' s · ' + names.join(' + ')});
        }
      }
      // A new setPose or a sampling gap should not look like a long drive.
      if (i && (ms - t[i - 1] > 50 || Math.hypot(px - x[i - 1], py - y[i - 1]) > 4)) breaks.add(i);
      t.push(ms); x.push(px); y.push(py); heading.push(deg);
      sensors.forEach((s, j) => ranges[s].push(mm[j]));
    }
    return {t, x, y, heading, ranges, breaks, uncorrected, ekfEnabled, diagnostics, duration: t.at(-1), resets, hasResetData: resetColumn >= 0};
  }

  // Use replay time so pausing and seeking keep the same highlight.
  function activeReset(run, ms) {
    return run.resets.findLast(event => event.ms <= ms && ms - event.ms < 600);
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
  return {parse, sensors, valid, indexAt, activeReset, tracked, decisions, diagnosticColumns};
})();
if (typeof module !== 'undefined') module.exports = Replay;
