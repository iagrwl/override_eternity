// Route simulator engine.
//  1. a small interpreter for the C++ subset the route files use
//  2. a model of LemLib 0.5.x motions (moveToPoint, moveToPose, turnTo*, swingTo*)
//  3. a simple drivetrain, lift, claw and distance-sensor model on the Override field
// Runs in the browser (inlined into index.html by build.py) and in node (for testing).
const Engine = (() => {
'use strict';

// ------------------------------------------------------------------ field (inches, +x right, +y far side)
const FIELD = {
  wall: 71, // inside wall face the robot code assumes (distSensorReset.cpp)
  goals: [
    {id: 'gC', x: 0, y: 0, type: 'center', pre: 1},
    {id: 'gR1', x: -48, y: -24, type: 'red', pre: 0},
    {id: 'gR2', x: -24, y: -48, type: 'red', pre: 0},
    {id: 'gB1', x: 48, y: 24, type: 'blue', pre: 0},
    {id: 'gB2', x: 24, y: 48, type: 'blue', pre: 0},
    {id: 'gN1', x: -24, y: 48, type: 'neutral', pre: 1},
    {id: 'gN2', x: -48, y: 24, type: 'neutral', pre: 1},
    {id: 'gN3', x: 48, y: -24, type: 'neutral', pre: 1},
    {id: 'gN4', x: 24, y: -48, type: 'neutral', pre: 1},
  ],
  toggles: [
    {id: 'W', x: -72, y: 0, horiz: false}, {id: 'E', x: 72, y: 0, horiz: false},
    {id: 'N', x: 0, y: 72, horiz: true}, {id: 'S', x: 0, y: -72, horiz: true},
  ],
  loaders: [
    {id: 'LR1', x: -70.5, y: -60, side: 'red'}, {id: 'LR2', x: -70.5, y: 60, side: 'red'},
    {id: 'LB1', x: 70.5, y: -60, side: 'blue'}, {id: 'LB2', x: 70.5, y: 60, side: 'blue'},
  ],
  clusters: [[-48, 48], [-24, 24], [24, -24], [48, -48]],
  wallStacks: [[-24, 68.5], [24, 68.5], [-24, -68.5], [24, -68.5], [-68.5, 24], [-68.5, -24], [68.5, 24], [68.5, -24]],
};

function initialPins() {
  const pins = [];
  const add = (x, y, a, b, extra) => pins.push(Object.assign({id: 'p' + pins.length, x, y, a, b, state: 'field'}, extra || {}));
  // standing pins on the tile seams
  [[48, 48], [24, 24], [-24, -24], [-48, -48]].forEach(([x, y]) => add(x, y, 'yellow', 'yellow'));
  [[0, 24], [24, 0]].forEach(([x, y]) => add(x, y, 'blue', 'yellow'));
  [[-24, 0], [0, -24]].forEach(([x, y]) => add(x, y, 'red', 'yellow'));
  // four-pin crosses: red tips point left and down, blue tips point up and right
  FIELD.clusters.forEach(([cx, cy]) => {
    add(cx - 5.5, cy, 'red', 'yellow', {lying: Math.PI});
    add(cx, cy - 5.5, 'red', 'yellow', {lying: -Math.PI / 2});
    add(cx + 5.5, cy, 'blue', 'yellow', {lying: 0});
    add(cx, cy + 5.5, 'blue', 'yellow', {lying: Math.PI / 2});
  });
  // yellow pin on each wall stack of cups
  FIELD.wallStacks.forEach(([x, y]) => add(x, y, 'yellow', 'yellow', {wall: true}));
  return pins;
}

// ------------------------------------------------------------------ tokenizer
const TYPE_WORDS = new Set(['void', 'float', 'double', 'int', 'bool', 'auto', 'const', 'static', 'constexpr', 'unsigned',
  'signed', 'long', 'short', 'char', 'inline', 'volatile', 'size_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
  'int8_t', 'int16_t', 'int32_t', 'int64_t', 'std::uint8_t', 'std::uint32_t', 'std::int32_t', 'std::string',
  'std::size_t', 'lemlib::Pose']);
const P2 = new Set(['<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '->']);

class SimError extends Error { constructor(msg, line) { super(msg); this.line = line; } }

function tokenize(src) {
  const toks = [];
  let i = 0, line = 1;
  const n = src.length;
  const numRe = /(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[fFuUlL]*/y;
  const idRe = /[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*/y;
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2; continue;
    }
    if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '"') {
      let j = i + 1, s = '';
      while (j < n && src[j] !== '"') {
        if (src[j] === '\\') { const e = src[j + 1]; s += e === 'n' ? '\n' : e === 't' ? '\t' : e; j += 2; }
        else s += src[j++];
      }
      toks.push({t: 'str', v: s, line}); i = j + 1; continue;
    }
    if (c === "'") { toks.push({t: 'num', v: src.charCodeAt(i + 1), line}); i += 3; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      numRe.lastIndex = i; const m = numRe.exec(src);
      toks.push({t: 'num', v: parseFloat(m[0]) || (m[0].startsWith('0x') ? parseInt(m[0], 16) : 0), line});
      i += m[0].length; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      idRe.lastIndex = i; const m = idRe.exec(src);
      toks.push({t: 'id', v: m[0], line}); i += m[0].length; continue;
    }
    const two = src.substr(i, 2);
    if (P2.has(two)) { toks.push({t: 'p', v: two, line}); i += 2; continue; }
    toks.push({t: 'p', v: c, line}); i++;
  }
  toks.push({t: 'eof', v: '', line});
  return toks;
}

// ------------------------------------------------------------------ parser
class Parser {
  constructor(toks) { this.k = toks; this.i = 0; }
  get tok() { return this.k[this.i]; }
  peek(o = 1) { return this.k[Math.min(this.i + o, this.k.length - 1)]; }
  is(v) { const t = this.tok; return (t.t === 'p' || t.t === 'id') && t.v === v; }
  eat(v) { if (this.is(v)) { this.i++; return true; } return false; }
  need(v) { if (!this.eat(v)) throw new SimError(`expected '${v}' but found '${this.tok.v}'`, this.tok.line); }
  isType(t) { return t.t === 'id' && TYPE_WORDS.has(t.v); }

  // returns the index after a run of type words (and * / &), or -1
  typeEnd(from) {
    let j = from, seen = false;
    while (this.isType(this.k[j])) { j++; seen = true; }
    if (!seen) return -1;
    while (this.k[j].t === 'p' && (this.k[j].v === '*' || this.k[j].v === '&')) j++;
    while (this.isType(this.k[j])) j++; // "char* const"
    return j;
  }

  matchBrace(from) { // from points at '{'; returns index of matching '}'
    let d = 0;
    for (let j = from; j < this.k.length; j++) {
      const t = this.k[j];
      if (t.t !== 'p') continue;
      if (t.v === '{') d++;
      else if (t.v === '}' && --d === 0) return j;
    }
    return this.k.length - 1;
  }

  program() {
    const fns = {}, globals = [];
    while (this.tok.t !== 'eof') {
      const te = this.typeEnd(this.i);
      if (te > 0 && this.k[te].t === 'id' && !this.isType(this.k[te])) {
        const name = this.k[te].v, nxt = this.k[te + 1];
        if (nxt.v === '(') {
          this.i = te + 2;
          const params = [];
          let ok = true;
          while (!this.is(')') && this.tok.t !== 'eof') {
            const pe = this.typeEnd(this.i);
            if (pe < 0) { ok = false; break; }
            this.i = pe;
            const p = {name: this.tok.t === 'id' ? this.k[this.i++].v : null, def: null};
            if (this.eat('=')) p.def = this.assign();
            params.push(p);
            if (!this.eat(',')) break;
          }
          if (ok && this.eat(')') && this.is('{')) {
            const end = this.matchBrace(this.i), line = this.tok.line;
            try { fns[name] = {name, params, body: this.block(), line, endLine: this.k[end].line}; }
            catch (e) { fns[name] = {name, params, line, endLine: this.k[end].line, error: e.message, errorLine: e.line}; }
            this.i = end + 1;
            continue;
          }
          this.skipDecl(); continue;
        }
        if (nxt.v === '=' || nxt.v === ';') {
          try { this.i = te; const d = this.declRest(); globals.push(d); continue; } catch (e) { /* fall through */ }
        }
      }
      this.skipDecl();
    }
    return {fns, globals};
  }

  skipDecl() { // skip to the end of a top-level thing we do not understand
    while (this.tok.t !== 'eof') {
      if (this.is('{')) { this.i = this.matchBrace(this.i) + 1; if (this.is(';')) this.i++; return; }
      if (this.is(';')) { this.i++; return; }
      this.i++;
    }
  }

  block() {
    const line = this.tok.line; this.need('{');
    const body = [];
    while (!this.is('}')) { if (this.tok.t === 'eof') throw new SimError('missing }', line); body.push(this.stmt()); }
    this.need('}');
    return {k: 'block', body, line};
  }

  declRest() { // after the type: name [= expr] {, name [= expr]} ;
    const line = this.tok.line, vars = [];
    do {
      while (this.is('*') || this.is('&')) this.i++;
      if (this.tok.t !== 'id') throw new SimError(`expected a variable name, found '${this.tok.v}'`, this.tok.line);
      const name = this.k[this.i++].v;
      let init = null;
      if (this.is('[')) throw new SimError('arrays are not supported by the simulator', line);
      if (this.eat('=')) init = this.assign();
      else if (this.is('{')) init = this.primary();
      vars.push([name, init]);
    } while (this.eat(','));
    this.need(';');
    return {k: 'decl', vars, line};
  }

  stmt() {
    const t = this.tok, line = t.line;
    if (this.is('{')) return this.block();
    if (this.eat(';')) return {k: 'block', body: [], line};
    if (t.t === 'id') {
      if (t.v === 'if') {
        this.i++; this.need('('); const c = this.expr(); this.need(')');
        const a = this.stmt(); const b = this.eat('else') ? this.stmt() : null;
        return {k: 'if', c, a, b, line};
      }
      if (t.v === 'while') {
        this.i++; this.need('('); const c = this.expr(); this.need(')');
        return {k: 'while', c, body: this.stmt(), line};
      }
      if (t.v === 'for') {
        this.i++; this.need('(');
        let init = null;
        if (!this.eat(';')) {
          const te = this.typeEnd(this.i);
          if (te > 0) { this.i = te; init = this.declRest(); }
          else { init = {k: 'expr', e: this.expr(), line}; this.need(';'); }
        }
        const c = this.is(';') ? null : this.expr(); this.need(';');
        const step = this.is(')') ? null : this.expr(); this.need(')');
        return {k: 'for', init, c, step, body: this.stmt(), line};
      }
      if (t.v === 'return') { this.i++; const e = this.is(';') ? null : this.expr(); this.need(';'); return {k: 'ret', e, line}; }
      if (t.v === 'break') { this.i++; this.need(';'); return {k: 'brk', line}; }
      if (t.v === 'continue') { this.i++; this.need(';'); return {k: 'cont', line}; }
      const te = this.typeEnd(this.i);
      if (te > 0 && this.k[te].t === 'id') { this.i = te; return this.declRest(); }
    }
    const e = this.expr(); this.need(';');
    return {k: 'expr', e, line};
  }

  expr() { return this.assign(); }
  assign() {
    const l = this.ternary();
    const t = this.tok;
    if (t.t === 'p' && ['=', '+=', '-=', '*=', '/='].includes(t.v)) {
      this.i++; return {k: 'asg', op: t.v, l, r: this.assign(), line: t.line};
    }
    return l;
  }
  ternary() {
    const c = this.bin(0);
    if (this.eat('?')) { const a = this.assign(); this.need(':'); const b = this.assign(); return {k: 'tern', c, a, b}; }
    return c;
  }
  bin(level) {
    const LV = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
    if (level >= LV.length) return this.unary();
    let l = this.bin(level + 1);
    for (;;) {
      const t = this.tok;
      if (t.t === 'p' && LV[level].includes(t.v)) { this.i++; l = {k: 'bin', op: t.v, l, r: this.bin(level + 1), line: t.line}; }
      else return l;
    }
  }
  unary() {
    const t = this.tok;
    if (t.t === 'p' && (t.v === '!' || t.v === '-' || t.v === '+')) { this.i++; return {k: 'un', op: t.v, e: this.unary()}; }
    if (t.t === 'p' && (t.v === '++' || t.v === '--')) {
      this.i++; const e = this.unary();
      return {k: 'asg', op: t.v === '++' ? '+=' : '-=', l: e, r: {k: 'num', v: 1}, line: t.line};
    }
    if (t.t === 'p' && t.v === '&') { this.i++; return this.unary(); } // address-of: treat as the thing itself
    if (this.is('(')) { // C-style cast?
      const te = this.typeEnd(this.i + 1);
      if (te > 0 && this.k[te].v === ')') {
        const isInt = this.k.slice(this.i + 1, te).some(x => /int|long|short|char|size_t/.test(x.v));
        this.i = te + 1;
        return {k: 'cast', int: isInt, e: this.unary()};
      }
    }
    return this.postfix();
  }
  postfix() {
    let e = this.primary();
    for (;;) {
      const t = this.tok;
      if (this.eat('(')) {
        const args = [];
        while (!this.is(')')) { args.push(this.assign()); if (!this.eat(',')) break; }
        this.need(')');
        e = {k: 'call', f: e, args, line: t.line};
      } else if (this.is('.') || this.is('->')) {
        this.i++;
        if (this.tok.t !== 'id') throw new SimError('expected a member name', t.line);
        e = {k: 'mem', o: e, p: this.k[this.i++].v, line: t.line};
      } else if (this.eat('[')) { const idx = this.expr(); this.need(']'); e = {k: 'idx', o: e, i: idx}; }
      else if (this.is('++') || this.is('--')) { this.i++; e = {k: 'post', op: t.v, e, line: t.line}; }
      else return e;
    }
  }
  primary() {
    const t = this.tok;
    if (t.t === 'num') { this.i++; return {k: 'num', v: t.v}; }
    if (t.t === 'str') { this.i++; return {k: 'str', v: t.v}; }
    if (t.t === 'id') {
      this.i++;
      if (t.v === 'true') return {k: 'num', v: true};
      if (t.v === 'false') return {k: 'num', v: false};
      if (t.v === 'nullptr') return {k: 'num', v: null};
      if (t.v === 'static_cast') {
        this.need('<'); let isInt = false;
        while (!this.is('>')) { if (/int|long|short|char|size_t/.test(this.tok.v)) isInt = true; this.i++; }
        this.need('>'); this.need('('); const e = this.expr(); this.need(')');
        return {k: 'cast', int: isInt, e};
      }
      return {k: 'id', n: t.v, line: t.line};
    }
    if (this.eat('(')) { const e = this.expr(); this.need(')'); return e; }
    if (this.eat('{')) {
      const fields = [], items = [];
      while (!this.is('}')) {
        if (this.eat('.')) { const name = this.k[this.i++].v; this.need('='); fields.push([name, this.assign()]); }
        else items.push(this.assign());
        if (!this.eat(',')) break;
      }
      this.need('}');
      return {k: 'init', fields, items};
    }
    if (this.is('[')) throw new SimError('lambdas are not supported by the simulator', t.line);
    throw new SimError(`unexpected '${t.v}'`, t.line);
  }
}

function parseFile(src) { return new Parser(tokenize(src)).program(); }

// ------------------------------------------------------------------ project (all source files)
function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''); }
function numbersIn(argText) {
  return stripComments(argText).split(',').map(s => parseFloat(s)).filter(v => !Number.isNaN(v));
}

function parseSetup(src) {
  const cfg = {
    track: 11, wheel: 2.75, rpm: 450, drift: 2,
    lat: {kP: 8, kI: 0.3, kD: 36, windup: 2, smallErr: 0.4, smallT: 100, largeErr: 1, largeT: 300, slew: 5},
    ang: {kP: 2.2, kI: 0.15, kD: 12, windup: 5, smallErr: 1, smallT: 100, largeErr: 3, largeT: 500, slew: 0},
    devices: [], found: {drivetrain: false, lat: false, ang: false},
  };
  if (!src) return cfg;
  const clean = stripComments(src);
  const dt = /lemlib::Drivetrain\s+\w+\s*\(([^;]*)\)\s*;/.exec(clean);
  if (dt) {
    const v = numbersIn(dt[1].split(',').slice(2).join(','));
    if (v.length >= 4) { [cfg.track, cfg.wheel, cfg.rpm, cfg.drift] = v; cfg.found.drivetrain = true; }
  }
  const ctl = (name, key) => {
    const m = new RegExp('lemlib::ControllerSettings\\s+' + name + '\\s*\\(([^;]*)\\)\\s*;').exec(clean);
    if (!m) return;
    const v = numbersIn(m[1]);
    if (v.length >= 9) {
      const k = ['kP', 'kI', 'kD', 'windup', 'smallErr', 'smallT', 'largeErr', 'largeT', 'slew'];
      k.forEach((n, i) => { cfg[key][n] = v[i]; }); cfg.found[key] = true;
    }
  };
  ctl('lateral_controller', 'lat'); ctl('angular_controller', 'ang');
  const devRe = /inline\s+pros::([\w:]+)\s+(\w+)\s*\(([^;]*)\)\s*;/g;
  let m;
  while ((m = devRe.exec(clean))) cfg.devices.push({type: m[1], name: m[2], args: m[3].replace(/\s+/g, ' ').trim()});
  return cfg;
}

function parseAutonList(src) {
  const out = {autons: [], def: null};
  if (!src) return out;
  const clean = stripComments(src);
  const dm = /defaultAuton\s*=\s*"([^"]*)"/.exec(clean);
  if (dm) out.def = dm[1];
  const start = clean.search(/autonList\s*=\s*\{/);
  if (start < 0) return out;
  let i = clean.indexOf('{', start) + 1, depth = 0, cur = '';
  for (; i < clean.length; i++) {
    const c = clean[i];
    if (c === '{') { depth++; if (depth === 1) { cur = ''; continue; } }
    if (c === '}') {
      if (depth === 0) break;
      depth--;
      if (depth === 0) {
        const m = /^\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*ui::Alliance::(\w+)\s*,\s*([\s\S]*)$/.exec(cur);
        if (m) {
          let rest = m[4].trim(), call, hasStart = false, sx = 0, sy = 0, st = 0;
          const lam = /^\[[^\]]*\]\s*(?:\([^)]*\)\s*)?\{([\s\S]*?)\}\s*(?:,([\s\S]*))?$/.exec(rest);
          let tail = '';
          if (lam) { call = lam[1].trim().replace(/;\s*$/, ''); tail = lam[2] || ''; }
          else { const parts = rest.split(','); call = parts[0].trim() + '()'; tail = parts.slice(1).join(','); }
          const tv = tail.split(',').map(s => s.trim()).filter(Boolean);
          if (tv[0] === 'true' && tv.length >= 4) { hasStart = true; sx = parseFloat(tv[1]); sy = parseFloat(tv[2]); st = parseFloat(tv[3]); }
          out.autons.push({name: m[1], desc: m[2], alliance: m[3], call, fn: call.replace(/\(.*$/, ''), hasStart, sx, sy, st});
        }
        continue;
      }
    }
    if (depth >= 1) cur += c;
  }
  return out;
}

function parseAutonomousCall(mainSrc) {
  if (!mainSrc) return null;
  const clean = stripComments(mainSrc);
  // Skip the tuner's empty callback and the competition recorder hooks.
  const m = /void\s+autonomous\s*\(\s*\)\s*\{([^}]*)\}/.exec(
    clean.replace(/void\s+autonomous\s*\(\s*\)\s*\{\s*\}/g, '').replace(/routeLog::\w+\(\);/g, ''));
  if (!m) return null;
  const c = /([\w:]+)\s*\(([^;]*)\)\s*;/.exec(m[1]);
  return c ? {fn: c[1], args: c[2].trim(), text: c[0].replace(/;$/, '')} : null;
}

function buildProject(files) { // files: {path: sourceText}
  const proj = {files: {}, fnIndex: {}, globalsByFile: {}};
  const find = re => Object.keys(files).find(p => re.test(p));
  for (const path of Object.keys(files)) {
    const f = {src: files[path], fns: {}, globals: []};
    if (/src\/auton\/(?!auton_list)/.test(path) && /\.cpp$/.test(path)) {
      try { const p = parseFile(files[path]); f.fns = p.fns; f.globals = p.globals; }
      catch (e) { f.parseError = e.message; }
      for (const name of Object.keys(f.fns)) proj.fnIndex[name] = {file: path, fn: f.fns[name]};
    }
    proj.files[path] = f;
  }
  proj.setup = parseSetup(files[find(/setup\.hpp$/)]);
  const al = parseAutonList(files[find(/auton_list\.cpp$/)]);
  proj.autons = al.autons; proj.defaultAuton = al.def;
  proj.autonomousCall = parseAutonomousCall(files[find(/src\/main\.cpp$/)]);
  return proj;
}

// ------------------------------------------------------------------ helpers
const d2r = Math.PI / 180, r2d = 180 / Math.PI;
const sgn = v => (v < 0 ? -1 : 1);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const slew = (target, cur, max) => (max === 0 ? target : cur + clamp(target - cur, -max, max));
const sanitize = (a, rad) => { const m = rad ? 2 * Math.PI : 360; return ((a % m) + m) % m; };
function angleError(target, position, radians = true, dir = 'AUTO') {
  target = sanitize(target, radians); position = sanitize(position, radians);
  const max = radians ? 2 * Math.PI : 360, raw = target - position;
  if (dir === 'CW') return raw < 0 ? raw + max : raw;
  if (dir === 'CCW') return raw > 0 ? raw - max : raw;
  return raw - max * Math.round(raw / max);
}
class PID {
  constructor(g) { this.g = g; this.i = 0; this.prev = 0; }
  update(e) {
    this.i += e;
    if (sgn(e) !== sgn(this.prev)) this.i = 0;
    if (Math.abs(e) > this.g.windup && this.g.windup !== 0) this.i = 0;
    const d = e - this.prev; this.prev = e;
    return e * this.g.kP + this.i * this.g.kI + d * this.g.kD;
  }
}
class Exit {
  constructor(range, time) { this.range = range; this.time = time; this.start = -1; this.done = false; }
  update(input, t) {
    if (Math.abs(input) > this.range) this.start = -1;
    else if (this.start === -1) this.start = t;
    else if (t >= this.start + this.time) this.done = true;
    return this.done;
  }
}

function sprintf(fmt, args) {
  let i = 0;
  return String(fmt).replace(/%([-+ 0#]*)(\d+)?(?:\.(\d+))?(?:hh|h|ll|l|z)?([diufFeEgGsc%xX])/g, (m, flags, width, prec, type) => {
    if (type === '%') return '%';
    let v = args[i++], s;
    if (type === 's') s = String(v);
    else if (type === 'c') s = String.fromCharCode(v);
    else if ('diu'.includes(type)) s = String(Math.trunc(Number(v) || 0));
    else if ('xX'.includes(type)) s = Math.trunc(Number(v) || 0).toString(16);
    else s = (Number(v) || 0).toFixed(prec === undefined ? 6 : +prec);
    if (width && s.length < +width) s = flags.includes('-') ? s.padEnd(+width) : s.padStart(+width, flags.includes('0') ? '0' : ' ');
    return s;
  });
}
const fmtNum = v => (typeof v === 'number' ? String(Number(v.toPrecision(6))) : v === true ? '1' : v === false ? '0' : String(v));
const isGen = r => r && typeof r === 'object' && typeof r.next === 'function' && typeof r[Symbol.iterator] === 'function';
const lenient = obj => new Proxy(obj, {get: (t, p) => (p in t ? t[p] : (typeof p === 'string' ? () => 0 : undefined))});

// ------------------------------------------------------------------ simulation
const CLAW_FWD = 5, R_PICK = 6.5, R_GOAL = 10, R_LOADER = 11, GOAL_R = 3;
// Robot footprint in its own frame (x right, y forward). The real robot's shape is not in the code, so this is
// an assumption: a 14 in wide chassis whose front edge sits 2 in ahead of the tracking centre, with the claw
// reaching over whatever is in front. Only the chassis box collides with goals, so a goal stops the robot when
// it is under the claw (CLAW_FWD ahead of centre).
const BODY = [[-7, 7, -6.5, 2]];
const OUTLINE = [[-7, -6.5], [7, -6.5], [7, 2], [-7, 2]];
const CLAW_ARMS = [[[-4.2, 2], [-4.2, 8]], [[4.2, 2], [4.2, 8]]];
const SENSOR_MOUNT = { // from resetPos() in distSensorReset.cpp: offset along the sensor's own axis
  front: {off: 5.25, ang: 0}, right: {off: 5.5, ang: 90}, back: {off: 3.0, ang: 180}, left: {off: 5.5, ang: -90},
};

function findStart(project, entry) {
  // true starting pose: first chassis.setPose() with number literals, else the auton list preview pose, else 0
  const assumed = [];
  let pose = null;
  const info = project.fnIndex[entry.fn];
  const lit = n => (n.k === 'num' ? n.v : n.k === 'un' && n.op === '-' && n.e.k === 'num' ? -n.e.v : null);
  const walk = n => {
    if (!n || typeof n !== 'object' || pose) return;
    if (n.k === 'call' && n.f.k === 'mem' && n.f.p === 'setPose' && n.f.o.k === 'id' && n.f.o.n === 'chassis') {
      const v = n.args.map(lit);
      pose = {x: v[0] ?? 0, y: v[1] ?? 0, theta: v[2] ?? 0};
      ['x', 'y', 'theta'].forEach((k, i) => { if (v[i] === null || v[i] === undefined) assumed.push(k); });
      return;
    }
    for (const k of Object.keys(n)) { const c = n[k]; if (Array.isArray(c)) c.forEach(x => (Array.isArray(x) ? x.forEach(walk) : walk(x))); else if (c && typeof c === 'object') walk(c); }
  };
  if (info && info.fn.body) walk(info.fn.body);
  if (!pose) { pose = entry.hasStart ? {x: entry.sx, y: entry.sy, theta: entry.st} : {x: 0, y: 0, theta: 0}; if (!entry.hasStart) assumed.push('x', 'y', 'theta'); }
  return {pose, assumed};
}

function simulate(project, entry, opts = {}) {
  const cfg = project.setup, DT = 0.01;
  const vmax = cfg.rpm / 60 * Math.PI * cfg.wheel; // in/s at full power
  const st = findStart(project, entry);
  const place = Object.assign({dx: 0, dy: 0, dth: 0}, opts.place);
  const base = opts.start || st.pose;
  const scaleErr = (opts.driftPct || 0) / 100, imuErr = (opts.imuPct || 0) / 100;

  const S = {
    t: 0, motion: null, cmd: [0, 0], hold: false,
    x: base.x + place.dx, y: base.y + place.dy, th: (base.theta + place.dth) * d2r, v: 0, w: 0,
    ox: 0, oy: 0, oth: 0, poseSet: false,
    lift: 0, liftTarget: 0, liftPidOn: false, liftOpen: 0, claw: 0,
    held: entry.alliance === 'Any' ? null : {a: entry.alliance === 'Blue' ? 'blue' : 'red', b: 'yellow', id: 'preload'},
    toggles: {W: 'yellow', E: 'yellow', N: 'yellow', S: 'yellow'},
    line: 0, file: null, cout: '',
  };
  S.ox = S.x; S.oy = S.y; S.oth = S.th * r2d; // before setPose the code has no meaningful pose; mirror truth
  const pins = initialPins();
  const goalCount = {}; FIELD.goals.forEach(g => { goalCount[g.id] = g.pre; });
  const R = {
    entry, startPose: base, assumed: st.assumed, vmax,
    t: [], x: [], y: [], th: [], ox: [], oy: [], oth: [], lift: [], liftT: [], claw: [], held: [], v: [], line: [], seg: [],
    cl: [], cr: [],
    segments: [], events: [], log: [], pins: pins.map(p => Object.assign({}, p)), error: null, file: null,
    counts: {}, placed: 0,
  };
  const count = k => { R.counts[k] = (R.counts[k] || 0) + 1; };
  const event = (kind, text, extra) => { const e = Object.assign({t: S.t, kind, text, line: S.line}, extra || {}); R.events.push(e); return e; };
  const log = text => { String(text).split('\n').forEach((l, i, a) => { if (i < a.length - 1 || l !== '') R.log.push({t: S.t, text: l}); }); };

  const sp = () => ({x: S.ox, y: S.oy, theta: Math.PI / 2 - S.oth * d2r}); // LemLib "standard" pose
  const clawPoint = () => ({x: S.x + CLAW_FWD * Math.sin(S.th), y: S.y + CLAW_FWD * Math.cos(S.th)});

  // ---- distance sensors: ray from the true pose to the wall
  function sensorMm(name) {
    const m = SENSOR_MOUNT[name], a = S.th + m.ang * d2r, dx = Math.sin(a), dy = Math.cos(a);
    const sx = S.x + m.off * dx, sy = S.y + m.off * dy, W = FIELD.wall;
    let d = Infinity;
    if (dx > 1e-9) d = Math.min(d, (W - sx) / dx); else if (dx < -1e-9) d = Math.min(d, (-W - sx) / dx);
    if (dy > 1e-9) d = Math.min(d, (W - sy) / dy); else if (dy < -1e-9) d = Math.min(d, (-W - sy) / dy);
    const mm = Math.round(d * 25.4);
    return {mm: mm > 2000 || mm < 0 ? 9999 : mm, from: {x: sx, y: sy}, to: {x: sx + dx * d, y: sy + dy * d}};
  }
  const mkSensor = name => lenient({get: () => sensorMm(name).mm, get_distance: () => sensorMm(name).mm});

  // ---- motions
  function beginSeg(type, label, target) {
    const seg = {i: R.segments.length, type, label, line: S.line, file: S.file, t0: S.t, t1: null, exit: null, target, from: {x: S.x, y: S.y}};
    R.segments.push(seg); count(type);
    return seg;
  }
  function endSeg(seg, exit, keepPower) {
    seg.t1 = S.t; seg.exit = exit; seg.to = {x: S.x, y: S.y};
    if (seg.target && seg.target.x !== undefined && seg.type.startsWith('move')) seg.endErr = Math.hypot(seg.target.x - S.ox, seg.target.y - S.oy);
    if (seg.lastErr !== undefined) seg.endErr = seg.lastErr;
    if (!keepPower) S.cmd = [0, 0];
    S.motion = null;
    return true;
  }
  function* runMotion(make, async) {
    while (S.motion) yield;        // LemLib queues a motion behind the one that is running
    S.motion = make();
    if (async !== false) { yield; return; } // async call returns after a 10 ms delay
    const m = S.motion;
    while (S.motion === m) yield;
  }
  const P = (p, d) => Object.assign({}, d, p && typeof p === 'object' ? p : {});
  const dirOf = d => (/CCW/.test(String(d)) ? 'CCW' : /CW/.test(String(d)) ? 'CW' : 'AUTO');
  const ps = p => { const k = Object.keys(p || {}); return k.length ? ', {' + k.map(n => `${n}: ${typeof p[n] === 'string' ? p[n].split('::').pop() : p[n]}`).join(', ') + '}' : ''; };

  function mkMoveToPoint(x, y, timeout, raw, curve) {
    const prm = P(raw, {forwards: true, maxSpeed: 127, minSpeed: 0, earlyExitRange: 0});
    prm.earlyExitRange = Math.abs(prm.earlyExitRange);
    const name = curve ? 'moveToPointCurve' : 'moveToPoint';
    const seg = beginSeg(name, `${name}(${x}, ${y}, ${timeout}${ps(raw)}${curve ? ', ' + (curve.label || 'curve') : ''})`, {x, y});
    if (curve) seg.curve = curve.points || null;
    seg.backwards = !prm.forwards;
    const lat = new PID(cfg.lat), ang = new PID(cfg.ang);
    const small = new Exit(cfg.lat.smallErr, cfg.lat.smallT), large = new Exit(cfg.lat.largeErr, cfg.lat.largeT);
    const t0 = S.t, p0 = sp(), tgt = {x, y, theta: Math.atan2(y - p0.y, x - p0.x)};
    let close = false, prevLat = 0, prevAng = 0, prevSide = null, closeCap = 127, distTr = 0, lastP = p0;
    return {seg, step() {
      if (S.t - t0 >= timeout) return endSeg(seg, 'timeout', prm.minSpeed !== 0);
      if ((small.done || large.done) && close) return endSeg(seg, 'settled', prm.minSpeed !== 0);
      const pose = sp(), dist = Math.hypot(tgt.x - pose.x, tgt.y - pose.y);
      distTr += Math.hypot(pose.x - lastP.x, pose.y - lastP.y); lastP = pose;
      if (dist < 7.5 && !close) { close = true; if (curve) closeCap = Math.max(Math.abs(prevLat), 60); else prm.maxSpeed = Math.max(Math.abs(prevLat), 60); }
      // moveToPointCurve: the cap follows the curve, and never goes above LemLib's settling cap
      if (curve) prm.maxSpeed = clamp(Math.min(curve(curve.fromTarget ? dist : distTr), closeCap), 1, 127);
      seg.cap = prm.maxSpeed;
      const side = (pose.y - tgt.y) * -Math.sin(tgt.theta) <= (pose.x - tgt.x) * Math.cos(tgt.theta) + prm.earlyExitRange;
      if (prevSide === null) prevSide = side;
      if (side !== prevSide && prm.minSpeed !== 0) return endSeg(seg, 'chained', true);
      prevSide = side;
      const angTo = Math.atan2(tgt.y - pose.y, tgt.x - pose.x);
      const adj = prm.forwards ? pose.theta : pose.theta + Math.PI;
      const angErr = angleError(adj, angTo);
      const latErr = dist * Math.cos(angleError(pose.theta, angTo));
      small.update(latErr, S.t); large.update(latErr, S.t);
      let lo = lat.update(latErr), ao = ang.update(angErr * r2d);
      if (close) ao = 0;
      ao = slew(clamp(ao, -prm.maxSpeed, prm.maxSpeed), prevAng, cfg.ang.slew); lo = clamp(lo, -prm.maxSpeed, prm.maxSpeed);
      if (!close) lo = slew(lo, prevLat, cfg.lat.slew);
      if (prm.forwards && !close) lo = Math.max(lo, 0); else if (!prm.forwards && !close) lo = Math.min(lo, 0);
      const mn = Math.abs(prm.minSpeed);
      if (prm.forwards && lo < mn && lo > 0) lo = mn;
      if (!prm.forwards && -lo < mn && lo < 0) lo = -mn;
      prevLat = lo; prevAng = ao;
      let l = lo + ao, r = lo - ao;
      const ratio = Math.max(Math.abs(l), Math.abs(r)) / prm.maxSpeed;
      if (ratio > 1) { l /= ratio; r /= ratio; }
      S.cmd = [l, r];
      return false;
    }};
  }

  function mkMoveToPose(x, y, theta, timeout, raw, curve) {
    const prm = P(raw, {forwards: true, horizontalDrift: 0, lead: 0.6, maxSpeed: 127, minSpeed: 0, earlyExitRange: 0});
    if (prm.horizontalDrift === 0) prm.horizontalDrift = cfg.drift;
    const seg = beginSeg(curve ? 'moveToPoseCurve' : 'moveToPose', `${curve ? 'moveToPoseCurve' : 'moveToPose'}(${x}, ${y}, ${theta}, ${timeout}${ps(raw)}${curve ? ', ' + (curve.label || 'curve') : ''})`, {x, y, theta});
    if (curve) seg.curve = curve.points || null;
    seg.backwards = !prm.forwards;
    const lat = new PID(cfg.lat), ang = new PID(cfg.ang);
    const lS = new Exit(cfg.lat.smallErr, cfg.lat.smallT), lL = new Exit(cfg.lat.largeErr, cfg.lat.largeT);
    const aS = new Exit(cfg.ang.smallErr, cfg.ang.smallT), aL = new Exit(cfg.ang.largeErr, cfg.ang.largeT);
    const tgt = {x, y, theta: Math.PI / 2 - theta * d2r};
    if (!prm.forwards) tgt.theta = (tgt.theta + Math.PI) % (2 * Math.PI);
    const t0 = S.t;
    let close = false, latSettled = false, prevSame = false, prevLat = 0, closeCap = 127, distTr = 0, lastP = sp();
    seg.carrot = [];
    return {seg, step() {
      if (S.t - t0 >= timeout) return endSeg(seg, 'timeout', prm.minSpeed !== 0);
      if (latSettled && (aL.done || aS.done) && close) return endSeg(seg, 'settled', prm.minSpeed !== 0);
      const pose = sp(), dist = Math.hypot(tgt.x - pose.x, tgt.y - pose.y);
      distTr += Math.hypot(pose.x - lastP.x, pose.y - lastP.y); lastP = pose;
      if (dist < 7.5 && !close) { close = true; if (curve) closeCap = Math.max(Math.abs(prevLat), 60); else prm.maxSpeed = Math.max(Math.abs(prevLat), 60); }
      // moveToPoseCurve (src/util/curveChassis.cpp): the cap follows the curve (inches travelled, or inches left for endCurve)
      const maxSpeed = curve ? clamp(Math.min(curve(curve.fromTarget ? dist : distTr), closeCap), 1, 127) : prm.maxSpeed;
      seg.cap = maxSpeed;
      if (lL.done && lS.done) latSettled = true;
      let cx = tgt.x - Math.cos(tgt.theta) * prm.lead * dist, cy = tgt.y - Math.sin(tgt.theta) * prm.lead * dist;
      if (close) { cx = tgt.x; cy = tgt.y; }
      if (seg.carrot.length < 400 && S.t % 50 === 0) seg.carrot.push([S.t, cx, cy]);
      const sideOf = (px, py) => (py - tgt.y) * -Math.sin(tgt.theta) <= (px - tgt.x) * Math.cos(tgt.theta) + prm.earlyExitRange;
      const same = sideOf(pose.x, pose.y) === sideOf(cx, cy);
      if (!same && prevSame && close && prm.minSpeed !== 0) return endSeg(seg, 'chained', true);
      prevSame = same;
      const adj = prm.forwards ? pose.theta : pose.theta + Math.PI;
      const angToC = Math.atan2(cy - pose.y, cx - pose.x);
      const angErr = close ? angleError(adj, tgt.theta) : angleError(adj, angToC);
      let latErr = Math.hypot(cx - pose.x, cy - pose.y);
      const cs = Math.cos(angleError(pose.theta, angToC));
      latErr *= close ? cs : sgn(cs);
      lS.update(latErr, S.t); lL.update(latErr, S.t);
      aS.update(angErr * r2d, S.t); aL.update(angErr * r2d, S.t);
      let lo = lat.update(latErr), ao = ang.update(angErr * r2d);
      ao = clamp(ao, -maxSpeed, maxSpeed); lo = clamp(lo, -maxSpeed, maxSpeed);
      if (!close) lo = slew(lo, prevLat, cfg.lat.slew);
      // max speed without slipping, from the curvature to the carrot
      const side = sgn(Math.sin(pose.theta) * (cx - pose.x) - Math.cos(pose.theta) * (cy - pose.y));
      const a = -Math.tan(pose.theta), c = Math.tan(pose.theta) * pose.x - pose.y;
      const xx = Math.abs(a * cx + cy + c) / Math.sqrt(a * a + 1), dd = Math.hypot(cx - pose.x, cy - pose.y);
      const curv = side * ((2 * xx) / (dd * dd));
      const maxSlip = Math.sqrt(prm.horizontalDrift * (1 / Math.abs(curv)) * 9.8);
      if (!Number.isNaN(maxSlip)) lo = clamp(lo, -maxSlip, maxSlip);
      const over = Math.abs(ao) + Math.abs(lo) - maxSpeed;
      if (over > 0) lo -= lo > 0 ? over : -over;
      if (prm.forwards && !close) lo = Math.max(lo, 0); else if (!prm.forwards && !close) lo = Math.min(lo, 0);
      const mn = Math.abs(prm.minSpeed);
      if (prm.forwards && lo < mn && lo > 0) lo = mn;
      if (!prm.forwards && -lo < mn && lo < 0) lo = -mn;
      prevLat = lo;
      let l = lo + ao, r = lo - ao;
      const ratio = Math.max(Math.abs(l), Math.abs(r)) / maxSpeed;
      if (ratio > 1) { l /= ratio; r /= ratio; }
      S.cmd = [l, r];
      return false;
    }};
  }

  // turnToHeading / turnToPoint / swingToHeading / swingToPoint share one loop in LemLib
  function mkTurn(kind, tgt, timeout, raw, locked) {
    const prm = P(raw, {forwards: true, direction: 'AUTO', maxSpeed: 127, minSpeed: 0, earlyExitRange: 0});
    prm.minSpeed = Math.abs(prm.minSpeed);
    const dir = dirOf(prm.direction);
    const toPoint = tgt.x !== undefined;
    const lk = locked ? `, ${String(locked).split('::').pop()}` : '';
    const label = toPoint ? `${kind}(${tgt.x}, ${tgt.y}${lk}, ${timeout}${ps(raw)})` : `${kind}(${tgt.theta}${lk}, ${timeout}${ps(raw)})`;
    const seg = beginSeg(kind, label, toPoint ? {px: tgt.x, py: tgt.y} : {theta: tgt.theta});
    const pid = new PID(cfg.ang), small = new Exit(cfg.ang.smallErr, cfg.ang.smallT), large = new Exit(cfg.ang.largeErr, cfg.ang.largeT);
    const t0 = S.t;
    let settling = false, prevRaw = null, prevDelta = null, prevPower = 0;
    return {seg, step() {
      if (S.t - t0 >= timeout) return endSeg(seg, 'timeout');
      if (large.done || small.done) return endSeg(seg, 'settled');
      let th = S.oth, target;
      if (toPoint) {
        th = prm.forwards ? th % 360 : (th - 180) % 360;
        target = (r2d * (Math.PI / 2 - Math.atan2(tgt.y - S.oy, tgt.x - S.ox))) % 360;
      } else target = tgt.theta;
      seg.target.theta = target;
      const rawD = angleError(target, th, false);
      seg.lastErr = Math.abs(rawD);
      if (prevRaw === null) prevRaw = rawD;
      if (sgn(rawD) !== sgn(prevRaw)) settling = true;
      prevRaw = rawD;
      const delta = settling ? rawD : angleError(target, th, false, dir);
      if (prevDelta === null) prevDelta = delta;
      if (prm.minSpeed !== 0 && Math.abs(delta) < prm.earlyExitRange) return endSeg(seg, 'chained', true);
      if (prm.minSpeed !== 0 && sgn(delta) !== sgn(prevDelta)) return endSeg(seg, 'chained', true);
      let pw = pid.update(delta);
      large.update(delta, S.t); small.update(delta, S.t);
      pw = clamp(pw, -prm.maxSpeed, prm.maxSpeed);
      if (Math.abs(delta) > 20) pw = slew(pw, prevPower, cfg.ang.slew);
      if (pw < 0 && pw > -prm.minSpeed) pw = -prm.minSpeed; else if (pw > 0 && pw < prm.minSpeed) pw = prm.minSpeed;
      prevPower = pw;
      if (!locked) S.cmd = [pw, -pw];
      else if (/LEFT/.test(String(locked))) S.cmd = ['brake', -pw];
      else S.cmd = [pw, 'brake'];
      return false;
    }};
  }

  // ---- things the route code can call
  const chassis = lenient({
    setPose(x, y, theta) {
      const before = {x: S.ox, y: S.oy, theta: S.oth};
      S.ox = x; S.oy = y; S.oth = theta === undefined ? S.oth : theta;
      const first = !S.poseSet; S.poseSet = true;
      count('setPose');
      if (!S.inReset) {
        const jump = Math.hypot(x - before.x, y - before.y);
        event(first ? 'start' : 'setpose', first ? `setPose(${x.toFixed(2)}, ${y.toFixed(2)}, ${S.oth.toFixed(1)})` : `setPose moved the pose ${jump.toFixed(2)} in`,
          {before, after: {x, y, theta: S.oth}, truth: {x: S.x, y: S.y}, err: Math.hypot(x - S.x, y - S.y), first});
      }
    },
    getPose(radians, standard) {
      let th = S.oth;
      if (standard) th = 90 - th;
      return {x: S.ox, y: S.oy, theta: radians ? th * d2r : th};
    },
    setBrakeMode(m) { S.hold = /HOLD/.test(String(m)); },
    isInMotion() { return !!S.motion; },
    *waitUntilDone() { while (S.motion) yield; },
    *waitUntil(d) { const m = S.motion; if (!m) return; do { yield; } while (S.motion === m && (m.dist || 0) <= d); },
    cancelMotion() { if (S.motion) endSeg(S.motion.seg, 'cancelled'); },
    cancelAllMotions() { if (S.motion) endSeg(S.motion.seg, 'cancelled'); },
    *moveToPoint(x, y, timeout, prm, async) { yield* runMotion(() => mkMoveToPoint(x, y, timeout, prm), async); },
    *moveToPose(x, y, theta, timeout, prm, async) { yield* runMotion(() => mkMoveToPose(x, y, theta, timeout, prm), async); },
    *moveToPointCurve(x, y, timeout, prm, curve, async) {
      yield* runMotion(() => mkMoveToPoint(x, y, timeout, prm, typeof curve === 'function' ? curve : null), async);
    },
    *moveToPoseCurve(x, y, theta, timeout, prm, curve, async) {
      yield* runMotion(() => mkMoveToPose(x, y, theta, timeout, prm, typeof curve === 'function' ? curve : null), async);
    },
    *turnToHeading(theta, timeout, prm, async) { yield* runMotion(() => mkTurn('turnToHeading', {theta}, timeout, prm), async); },
    *turnToPoint(x, y, timeout, prm, async) { yield* runMotion(() => mkTurn('turnToPoint', {x, y}, timeout, prm), async); },
    *swingToHeading(theta, side, timeout, prm, async) { yield* runMotion(() => mkTurn('swingToHeading', {theta}, timeout, prm, side), async); },
    *swingToPoint(x, y, side, timeout, prm, async) { yield* runMotion(() => mkTurn('swingToPoint', {x, y}, timeout, prm, side), async); },
  });

  function* delay(ms) { const end = S.t + ms; while (S.t < end) yield; }

  function* resetPos(name) { // same maths as resetPos() in src/util/distSensorReset.cpp
    count('resetPos');
    const m = SENSOR_MOUNT[name];
    if (!m) { log(`resetPos: unknown sensor '${name}'; use front, back, left, or right`); return false; }
    const reads = [];
    let ray = null;
    for (let i = 0; i < 3; i++) {
      const r = sensorMm(name); ray = r;
      if (r.mm > 0 && r.mm < 9999) reads.push(r.mm);
      if (i < 2) yield* delay(20);
    }
    if (!reads.length) { log(`resetPos(${name}): no valid distance reading`); event('resetfail', `resetPos("${name}") got no reading`, {sensor: name}); return false; }
    reads.sort((a, b) => a - b);
    let dIn = reads[Math.floor(reads.length / 2)] / 25.4;
    if (reads.length === 2) dIn = (reads[0] + reads[1]) / (2 * 25.4);
    const W = FIELD.wall, a = (S.oth + m.ang) * d2r, dx = Math.sin(a), dy = Math.cos(a);
    const sx = S.ox + m.off * dx, sy = S.oy + m.off * dy;
    let dX = 1e9, dY = 1e9, xW = 0, yW = 0;
    if (dx > 1e-6) { xW = W; dX = (xW - sx) / dx; } else if (dx < -1e-6) { xW = -W; dX = (xW - sx) / dx; }
    if (dy > 1e-6) { yW = W; dY = (yW - sy) / dy; } else if (dy < -1e-6) { yW = -W; dY = (yW - sy) / dy; }
    if (dX <= 0 && dY <= 0) { log(`resetPos(${name}): sensor is not aimed toward a field wall`); return false; }
    const meas = dIn + m.off, before = {x: S.ox, y: S.oy, theta: S.oth};
    let axis;
    S.inReset = true;
    if (dX > 0 && dX <= dY) {
      const x = xW - meas * dx;
      if (Math.abs(x) > W) { S.inReset = false; log(`resetPos(${name}): reading implies invalid x position ${x.toFixed(2)}`); return false; }
      chassis.setPose(x, S.oy, S.oth); axis = 'x';
    } else {
      const y = yW - meas * dy;
      if (Math.abs(y) > W) { S.inReset = false; log(`resetPos(${name}): reading implies invalid y position ${y.toFixed(2)}`); return false; }
      chassis.setPose(S.ox, y, S.oth); axis = 'y';
    }
    S.inReset = false;
    log(`resetPos(${name}): x=${S.ox.toFixed(2)} in, y=${S.oy.toFixed(2)} in, heading=${S.oth.toFixed(1)} deg`);
    const delta = axis === 'x' ? S.ox - before.x : S.oy - before.y;
    event('reset', `resetPos("${name}") set ${axis} to ${(axis === 'x' ? S.ox : S.oy).toFixed(2)} (${delta >= 0 ? '+' : ''}${delta.toFixed(2)} in)`,
      {sensor: name, axis, delta, ray, before, after: {x: S.ox, y: S.oy}, truth: {x: S.x, y: S.y},
       err: Math.abs(axis === 'x' ? S.ox - S.x : S.oy - S.y)});
    return true;
  }

  function* resetPosBetweenSides(spanTol) { // same maths as resetPosBetweenSides() in src/util/distSensorReset.cpp
    count('resetPos');
    if (typeof spanTol !== 'number') spanTol = 6.0;
    const samples = 10, L = [], Rr = [];
    let rayL = null, rayR = null;
    for (let i = 0; i < samples; i++) {
      rayL = sensorMm('left'); rayR = sensorMm('right');
      if (rayL.mm > 0 && rayL.mm < 9999) L.push(rayL.mm);
      if (rayR.mm > 0 && rayR.mm < 9999) Rr.push(rayR.mm);
      if (i < samples - 1) yield* delay(20);
    }
    const median = a => { if (!a.length) return -1; a.sort((p, q) => p - q); const h = a.length >> 1; return a.length % 2 ? a[h] / 25.4 : (a[h - 1] + a[h]) / (2 * 25.4); };
    const leftIn = median(L), rightIn = median(Rr);
    if (leftIn < 0 || rightIn < 0) {
      log(`resetPosBetweenSides: no valid reading (left ${L.length}/${samples}, right ${Rr.length}/${samples} samples)`);
      event('resetfail', `resetPosBetweenSides() got no reading (${leftIn < 0 ? 'left' : ''}${leftIn < 0 && rightIn < 0 ? ' and ' : ''}${rightIn < 0 ? 'right' : ''} sensor out of range)`, {sensor: 'left+right', ray: rayR, ray2: rayL});
      return false;
    }
    const W = FIELD.wall, off = SENSOR_MOUNT.right.off, a = (S.oth + 90) * d2r, dx = Math.sin(a), dy = Math.cos(a);
    const isX = Math.abs(dx) > Math.abs(dy), along = isX ? dx : dy;
    if (Math.abs(along) < 0.94) {
      log(`resetPosBetweenSides: heading ${S.oth.toFixed(1)} is not square to the walls`);
      event('resetfail', `resetPosBetweenSides() rejected: heading ${S.oth.toFixed(1)} is not square to the walls`, {sensor: 'left+right', ray: rayR, ray2: rayL});
      return false;
    }
    const rightWall = (rightIn + off) * Math.abs(along), leftWall = (leftIn + off) * Math.abs(along);
    const toNeg = along < 0 ? rightWall : leftWall, toPos = along < 0 ? leftWall : rightWall;
    const span = toNeg + toPos, position = (toNeg - toPos) / 2, axis = isX ? 'x' : 'y', had = isX ? S.ox : S.oy;
    log(`resetPosBetweenSides: left ${leftIn.toFixed(2)} in, right ${rightIn.toFixed(2)} in, span ${span.toFixed(2)} in (expected ${(2 * W).toFixed(1)})`);
    log(`resetPosBetweenSides: ${axis} = ${position.toFixed(2)} (one sensor alone would say ${(-W + toNeg).toFixed(2)} or ${(W - toPos).toFixed(2)}, pose had ${had.toFixed(2)})`);
    if (Math.abs(span - 2 * W) > spanTol) {
      log(`resetPosBetweenSides: span is off by ${(span - 2 * W).toFixed(2)} in, rejecting and keeping ${axis} = ${had.toFixed(2)}`);
      event('resetfail', `resetPosBetweenSides() rejected: span off by ${(span - 2 * W).toFixed(2)} in, kept ${axis} = ${had.toFixed(2)}`, {sensor: 'left+right', ray: rayR, ray2: rayL});
      return false;
    }
    const before = {x: S.ox, y: S.oy, theta: S.oth};
    S.inReset = true;
    if (isX) chassis.setPose(position, S.oy, S.oth); else chassis.setPose(S.ox, position, S.oth);
    S.inReset = false;
    const delta = position - had;
    event('reset', `resetPosBetweenSides() set ${axis} to ${position.toFixed(2)} (${delta >= 0 ? '+' : ''}${delta.toFixed(2)} in)`,
      {sensor: 'left+right', axis, delta, ray: rayR, ray2: rayL, before, after: {x: S.ox, y: S.oy}, truth: {x: S.x, y: S.y},
       err: Math.abs(isX ? S.ox - S.x : S.oy - S.y)});
    return true;
  }

  function* toggleUntil(color) {
    count('toggleUntil');
    let best = null, bd = 1e9;
    FIELD.toggles.forEach(tg => { const d = Math.hypot(tg.x - S.x, tg.y - S.y); if (d < bd) { bd = d; best = tg; } });
    yield* delay(350); // real time depends on where the toggle starts; 350 ms is a placeholder
    if (best && bd < 18) { S.toggles[best.id] = color; event('toggle', `toggle ${best.id} set to ${color}`, {toggle: best.id, color}); }
    else event('toggle', `toggleUntil("${color}"): no toggle within reach`, {});
  }

  // same interpolation as speedCurve() / endCurve() in src/util/curveChassis.cpp
  function makeCurve(points, fromTarget) {
    const given = (Array.isArray(points) ? points : []).filter(p => Array.isArray(p) && p.length >= 2);
    const pts = given.map((p, i) => [p[0], p[1], i]).sort((a, b) => a[0] - b[0] || a[2] - b[2]).map(p => [p[0], p[1]]); // sorted, like the C++
    const f = d => {
      if (!pts.length) return 127;
      if (d <= pts[0][0]) return pts[0][1];
      for (let i = 1; i < pts.length; i++) {
        if (d <= pts[i][0]) {
          const span = pts[i][0] - pts[i - 1][0];
          if (span <= 0) return pts[i][1];
          return pts[i - 1][1] + (d - pts[i - 1][0]) / span * (pts[i][1] - pts[i - 1][1]);
        }
      }
      return pts[pts.length - 1][1];
    };
    f.points = pts; f.fromTarget = fromTarget;
    f.label = (fromTarget ? 'endCurve(' : 'speedCurve(') + given.map(p => `{${p[0]}, ${p[1]}}`).join(', ') + ')';
    return f;
  }

  const COUT = {cout: true}, ENDL = {endl: true}, MANIP = {manip: true};
  const builtins = {
    chassis, 'pros::delay': delay, 'pros::millis': () => S.t, 'pros::Task::delay': delay,
    printf: (fmt, ...a) => log(sprintf(fmt, a).replace(/\n$/, '')),
    'std::cout': COUT, 'std::endl': ENDL, 'std::fixed': MANIP, 'std::setprecision': () => MANIP,
    resetPos, resetPosBetweenSides, toggleUntil,
    speedCurve: points => makeCurve(points, false), // inches travelled -> max power
    endCurve: points => makeCurve(points, true),    // inches left to the target -> max power
    wallDistance: () => { log('wallDistance(): not modelled in the simulator'); return 0; },
    telemetry: () => 0, printPose: label => log(sprintf('%-22s x: %7.2f   y: %7.2f   theta: %7.2f', [label, S.ox, S.oy, S.oth])),
    liftPos: (deg) => { event('lift', `liftPos(${deg}) (motor-encoder move, not animated)`, {}); },
    *liftToAngle(target, power, timeout) { S.liftTarget = target; S.liftPidOn = true; const t0 = S.t; while (Math.abs(S.lift - target) > 1 && S.t - t0 < (timeout || 1500)) yield; },
    *dynamicRelease() { S.liftPidOn = true; S.liftTarget = 0; setClaw(127); yield* delay(300); while (S.lift > 3) yield; },
    liftAngle: () => S.lift,
    claw: lenient({move: v => setClaw(v), move_voltage: v => setClaw(v / 12000 * 127), brake: () => setClaw(0)}),
    lift: lenient({move: v => { S.liftOpen = v; S.liftPidOn = false; event('lift', `lift.move(${v})`, {}); }, brake: () => { S.liftOpen = 0; }, get_position: () => S.lift * 5}),
    toggleMotor: lenient({}), toggleColor: lenient({}), controller: lenient({}), console: lenient({}),
    imu: lenient({is_calibrating: () => false, get_heading: () => sanitize(S.th * r2d, false), get_rotation: () => S.th * r2d}),
    leftDistance: mkSensor('left'), rightDistance: mkSensor('right'), frontDistance: mkSensor('front'), backDistance: mkSensor('back'),
    left_dt: lenient({}), right_dt: lenient({}),
    M_PI: Math.PI, M_PI_2: Math.PI / 2,
  };
  for (const f of ['sin', 'cos', 'tan', 'atan2', 'sqrt', 'hypot', 'floor', 'ceil', 'round', 'pow', 'atan', 'asin', 'acos']) { builtins[f] = Math[f]; builtins['std::' + f] = Math[f]; builtins[f + 'f'] = Math[f]; }
  for (const f of ['fabs', 'abs', 'std::abs', 'std::fabs', 'fabsf']) builtins[f] = Math.abs;
  builtins.fmod = builtins['std::fmod'] = (a, b) => a % b;
  builtins.fmax = builtins['std::max'] = builtins['std::fmax'] = Math.max;
  builtins.fmin = builtins['std::min'] = builtins['std::fmin'] = Math.min;
  builtins['std::clamp'] = clamp;
  const settable = {
    liftTarget: {get: () => S.liftTarget, set: v => { if (v !== S.liftTarget) event('lift', `liftTarget = ${v}`, {value: v}); S.liftTarget = v; count('liftTarget'); }},
    liftPidOn: {get: () => S.liftPidOn, set: v => { S.liftPidOn = !!v; }},
    liftKP: {get: () => 500, set: () => {}}, liftKD: {get: () => 40, set: () => {}},
  };

  function setClaw(v) {
    count('claw.move');
    if (v !== S.claw) event('claw', v < 0 ? 'claw intake' : v > 0 ? 'claw release' : 'claw stop', {value: v});
    S.claw = v;
  }
  function clawTick() {
    const cp = clawPoint();
    if (S.claw < 0 && !S.held) {
      let best = null, bd = R_PICK;
      for (const p of pins) { if (p.state !== 'field') continue; const d = Math.hypot(p.x - cp.x, p.y - cp.y); if (d < bd) { bd = d; best = p; } }
      if (best) { best.state = 'held'; S.held = best; event('pickup', `picked up ${best.a === best.b ? best.a : best.a + '/' + best.b} pin at (${best.x.toFixed(0)}, ${best.y.toFixed(0)})`, {pin: best.id}); return; }
      for (const L of FIELD.loaders) {
        if (Math.hypot(L.x - cp.x, L.y - cp.y) < R_LOADER) {
          S.held = {a: L.side, b: 'yellow', id: 'load' + R.events.length, loader: L.id};
          event('pickup', `took a pin from the ${L.side} loader`, {loader: L.id, pinDef: S.held}); return;
        }
      }
    } else if (S.claw > 0 && S.held) {
      const pin = S.held; S.held = null;
      let goal = null, gd = R_GOAL;
      for (const g of FIELD.goals) { const d = Math.hypot(g.x - cp.x, g.y - cp.y); if (d < gd) { gd = d; goal = g; } }
      if (goal) {
        goalCount[goal.id]++; R.placed++;
        event('place', `placed pin on the ${goal.type === 'center' ? 'center' : goal.type} goal at (${goal.x}, ${goal.y})`, {goal: goal.id, pin: pin.id, pinDef: {a: pin.a, b: pin.b}, n: goalCount[goal.id]});
      } else {
        event('drop', `released pin on the floor at (${cp.x.toFixed(1)}, ${cp.y.toFixed(1)}), no goal within ${R_GOAL} in`, {pin: pin.id, pinDef: {a: pin.a, b: pin.b}, x: cp.x, y: cp.y});
      }
    }
  }

  // ---- interpreter
  const BRK = {}, CONT = {};
  class Ret { constructor(v) { this.v = v; } }
  let depth = 0;
  const lookup = (sc, name, line) => {
    for (let s = sc; s; s = s.parent) if (s.vars.has(name)) return s.vars.get(name);
    if (name in settable) return settable[name].get();
    if (name in builtins) return builtins[name];
    if (name.includes('::')) return name; // enum-like constant, e.g. pros::E_MOTOR_BRAKE_HOLD
    throw new SimError(`the simulator does not know '${name}'`, line);
  };
  function* callUser(name, args, line) {
    const info = project.fnIndex[name];
    const fn = info.fn;
    if (fn.error) throw new SimError(`${name}() uses C++ the simulator cannot run: ${fn.error}`, fn.errorLine);
    if (++depth > 40) throw new SimError('call depth too deep', line);
    const fsc = {vars: new Map(), parent: null};
    (project.files[info.file].globals || []).forEach(g => g.vars.forEach(([n, init]) => fsc.vars.set(n, init ? constEval(init) : 0)));
    const sc = {vars: new Map(), parent: fsc};
    for (let i = 0; i < fn.params.length; i++) {
      const p = fn.params[i];
      sc.vars.set(p.name, i < args.length ? args[i] : p.def ? yield* ev(p.def, fsc) : undefined);
    }
    const prevFile = S.file; S.file = info.file;
    const r = yield* exec(fn.body, sc);
    S.file = prevFile; depth--;
    return r instanceof Ret ? r.v : undefined;
  }
  const constEval = n => { const g = ev(n, {vars: new Map(), parent: null}); let r = g.next(); while (!r.done) r = g.next(); return r.value; };

  function* exec(st, sc) {
    switch (st.k) {
      case 'block': {
        const inner = {vars: new Map(), parent: sc};
        for (const s of st.body) { const r = yield* exec(s, inner); if (r) return r; }
        return;
      }
      case 'expr': S.line = st.line; yield* ev(st.e, sc); return;
      case 'decl': S.line = st.line; for (const [n, init] of st.vars) sc.vars.set(n, init ? yield* ev(init, sc) : 0); return;
      case 'if': S.line = st.line; if (yield* ev(st.c, sc)) return yield* exec(st.a, sc); if (st.b) return yield* exec(st.b, sc); return;
      case 'while': {
        let guard = 0;
        for (;;) {
          S.line = st.line;
          if (!(yield* ev(st.c, sc))) return;
          const t0 = S.t, r = yield* exec(st.body, sc);
          if (r === BRK) return; if (r instanceof Ret) return r;
          if (S.t === t0 && ++guard > 100000) throw new SimError('loop never waits or ends', st.line);
        }
      }
      case 'for': {
        const inner = {vars: new Map(), parent: sc};
        if (st.init) yield* exec(st.init, inner);
        let guard = 0;
        for (;;) {
          S.line = st.line;
          if (st.c && !(yield* ev(st.c, inner))) return;
          const t0 = S.t, r = yield* exec(st.body, inner);
          if (r === BRK) return; if (r instanceof Ret) return r;
          if (st.step) yield* ev(st.step, inner);
          if (S.t === t0 && ++guard > 100000) throw new SimError('loop never waits or ends', st.line);
        }
      }
      case 'ret': S.line = st.line; return new Ret(st.e ? yield* ev(st.e, sc) : undefined);
      case 'brk': return BRK;
      case 'cont': return CONT;
    }
  }
  function assignTo(n, sc, v) {
    if (n.k === 'id') {
      for (let s = sc; s; s = s.parent) if (s.vars.has(n.n)) { s.vars.set(n.n, v); return; }
      if (n.n in settable) { settable[n.n].set(v); return; }
      throw new SimError(`cannot assign to '${n.n}'`, n.line);
    }
    throw new SimError('unsupported assignment target', n.line);
  }
  function* ev(n, sc) {
    switch (n.k) {
      case 'num': case 'str': return n.v;
      case 'id': return lookup(sc, n.n, n.line);
      case 'un': { const v = yield* ev(n.e, sc); return n.op === '!' ? !v : n.op === '-' ? -v : +v; }
      case 'cast': { const v = yield* ev(n.e, sc); return n.int ? Math.trunc(Number(v)) : v; }
      case 'tern': return (yield* ev(n.c, sc)) ? yield* ev(n.a, sc) : yield* ev(n.b, sc);
      case 'bin': {
        if (n.op === '&&') return (yield* ev(n.l, sc)) && (yield* ev(n.r, sc));
        if (n.op === '||') return (yield* ev(n.l, sc)) || (yield* ev(n.r, sc));
        const l = yield* ev(n.l, sc), r = yield* ev(n.r, sc);
        switch (n.op) {
          case '+': return l + r; case '-': return l - r; case '*': return l * r; case '/': return l / r; case '%': return l % r;
          case '<': return l < r; case '>': return l > r; case '<=': return l <= r; case '>=': return l >= r;
          case '==': return l === r || (l == r); case '!=': return l != r;
          case '<<':
            if (l === COUT) {
              if (r === ENDL) { log(S.cout); S.cout = ''; }
              else if (r !== MANIP) { S.cout += fmtNum(r); if (S.cout.includes('\n')) { const parts = S.cout.split('\n'); S.cout = parts.pop(); parts.forEach(log); } }
              return COUT;
            }
            return l << r;
          case '>>': return l >> r;
        }
        return undefined;
      }
      case 'asg': {
        let v = yield* ev(n.r, sc);
        if (n.op !== '=') { const cur = yield* ev(n.l, sc); v = n.op === '+=' ? cur + v : n.op === '-=' ? cur - v : n.op === '*=' ? cur * v : cur / v; }
        assignTo(n.l, sc, v); return v;
      }
      case 'post': { const cur = yield* ev(n.e, sc); assignTo(n.e, sc, n.op === '++' ? cur + 1 : cur - 1); return cur; }
      case 'mem': { const o = yield* ev(n.o, sc); if (o === null || o === undefined) throw new SimError(`cannot read .${n.p}`, n.line); return o[n.p]; }
      case 'idx': { const o = yield* ev(n.o, sc); return o[yield* ev(n.i, sc)]; }
      case 'init': {
        if (n.fields.length || !n.items.length) { const o = {}; for (const [k, e] of n.fields) o[k] = yield* ev(e, sc); return o; }
        const a = []; for (const e of n.items) a.push(yield* ev(e, sc)); return a;
      }
      case 'call': {
        let fn, self = null;
        if (n.f.k === 'mem') {
          self = yield* ev(n.f.o, sc);
          if (self === null || self === undefined) throw new SimError(`cannot call .${n.f.p}()`, n.line);
          fn = self[n.f.p];
          if (typeof fn !== 'function') throw new SimError(`the simulator has no ${n.f.p}()`, n.line);
        } else if (n.f.k === 'id' && project.fnIndex[n.f.n] && !(n.f.n in builtins)) {
          const args = []; for (const a of n.args) args.push(yield* ev(a, sc));
          return yield* callUser(n.f.n, args, n.line);
        } else {
          fn = yield* ev(n.f, sc);
          if (typeof fn !== 'function') throw new SimError(`the simulator cannot call '${n.f.n || '?'}'`, n.line);
        }
        const args = []; for (const a of n.args) args.push(yield* ev(a, sc));
        let r = fn.apply(self, args);
        if (isGen(r)) r = yield* r;
        return r;
      }
    }
    throw new SimError('unsupported expression', n.line);
  }

  // ---- run
  let prog = null;
  try {
    const p = parseFile(`void __entry() { ${entry.call}; }`);
    const info = project.fnIndex[entry.fn];
    if (!info) throw new SimError(`${entry.fn}() was not found in src/auton`, 0);
    R.file = info.file; R.fnLine = info.fn.line; R.fnEndLine = info.fn.endLine;
    S.file = info.file;
    prog = exec(p.fns.__entry.body, {vars: new Map(), parent: null});
  } catch (e) { R.error = {msg: e.message, line: e.line || 0}; }

  const MAX_T = (opts.maxSeconds || 120) * 1000;
  let progDone = !prog, endAt = null;
  const rec = () => {
    // The fixture generator logs estimated pose and wall ranges from simulated truth.
    if (opts.onSample) opts.onSample(S.t, S.ox, S.oy, S.oth, name => sensorMm(name).mm);
    R.t.push(S.t); R.x.push(S.x); R.y.push(S.y); R.th.push(S.th);
    R.ox.push(S.ox); R.oy.push(S.oy); R.oth.push(S.oth);
    R.lift.push(S.lift); R.liftT.push(S.liftTarget); R.claw.push(S.claw); R.held.push(S.held ? 1 : 0);
    R.v.push(S.v); R.line.push(S.line); R.seg.push(S.motion ? S.motion.seg.i : -1);
    R.cl.push(typeof S.cmd[0] === 'number' ? S.cmd[0] : 0); R.cr.push(typeof S.cmd[1] === 'number' ? S.cmd[1] : 0);
  };
  rec();
  const LIM = FIELD.wall - 6; // keep the robot centre inside the walls
  let lastHitT = -1e9, lastHit = null;
  while (S.t < MAX_T) {
    if (!progDone) {
      try { const r = prog.next(); if (r.done) { progDone = true; R.codeEnd = S.t; } }
      catch (e) { R.error = {msg: e.message || String(e), line: e.line || S.line}; progDone = true; R.codeEnd = S.t; }
    }
    if (S.motion) {
      // LemLib's distTraveled: odometry distance covered since this motion started (waitUntil reads it)
      const m = S.motion;
      if (m.lastOdom) m.dist = (m.dist || 0) + Math.hypot(S.ox - m.lastOdom.x, S.oy - m.lastOdom.y);
      m.lastOdom = {x: S.ox, y: S.oy};
      m.step();
    }
    // drivetrain: first-order response of forward speed and turn rate to the commanded wheel speeds
    const cl = S.cmd[0], cr = S.cmd[1];
    const tl = cl === 'brake' ? 0 : cl / 127 * vmax, tr = cr === 'brake' ? 0 : cr / 127 * vmax;
    const idle = (cl === 0 || cl === 'brake') && (cr === 0 || cr === 'brake');
    const tauV = idle ? (S.hold ? 0.05 : 0.22) : 0.13, tauW = idle ? (S.hold ? 0.05 : 0.2) : 0.15;
    const vT = (tl + tr) / 2, wT = (tl - tr) / cfg.track * 0.8;
    S.v += clamp((vT - S.v) * (1 - Math.exp(-DT / tauV)), -3.5, 3.5);
    S.w += clamp((wT - S.w) * (1 - Math.exp(-DT / tauW)), -0.65, 0.65);
    const dF = S.v * DT, dTh = S.w * DT, mid = S.th + dTh / 2;
    const px = S.x, py = S.y, nth = S.th + dTh, cs = Math.cos(nth), sn = Math.sin(nth);
    let nx = px + dF * Math.sin(mid), ny = py + dF * Math.cos(mid), hit = null;
    // goals are fixed: push the robot back out of any goal its footprint overlaps
    for (const g of FIELD.goals) {
      for (let pass = 0; pass < 3; pass++) {
        const rx = g.x - nx, ry = g.y - ny, gx = rx * cs - ry * sn, gy = rx * sn + ry * cs;
        let pushed = false;
        for (const b of BODY) {
          const ex = gx - clamp(gx, b[0], b[1]), ey = gy - clamp(gy, b[2], b[3]), d = Math.hypot(ex, ey);
          if (d >= GOAL_R || d < 1e-6) continue;
          const pen = GOAL_R - d, ux = ex / d, uy = ey / d;
          nx -= pen * (ux * cs + uy * sn); ny -= pen * (-ux * sn + uy * cs);
          pushed = true; hit = g; break;
        }
        if (!pushed) break;
      }
    }
    if (Math.abs(nx) > LIM) { nx = clamp(nx, -LIM, LIM); hit = hit || 'wall'; }
    if (Math.abs(ny) > LIM) { ny = clamp(ny, -LIM, LIM); hit = hit || 'wall'; }
    const ddx = nx - px, ddy = ny - py;
    const fF = ddx * Math.sin(mid) + ddy * Math.cos(mid), fS = ddx * Math.cos(mid) - ddy * Math.sin(mid);
    if (hit) S.v = fF / DT;
    if (hit && hit !== 'wall') {
      if (S.t - lastHitT > 400 || lastHit !== hit.id) event('contact', `touching the ${hit.type} goal at (${hit.x}, ${hit.y})`, {goal: hit.id});
      lastHitT = S.t; lastHit = hit.id;
      if (S.motion) S.motion.seg.blocked = (S.motion.seg.blocked || 0) + 10;
    }
    S.x = nx; S.y = ny; S.th = nth;
    // odometry: what the code believes, with optional tracking-wheel scale and IMU error
    const oMid = (S.oth + dTh * r2d * (1 + imuErr) / 2) * d2r, k = 1 + scaleErr;
    S.ox += (fF * Math.sin(oMid) + fS * Math.cos(oMid)) * k; S.oy += (fF * Math.cos(oMid) - fS * Math.sin(oMid)) * k;
    S.oth += dTh * r2d * (1 + imuErr);
    // lift
    if (S.liftPidOn) S.lift += clamp((S.liftTarget - S.lift) * 10 * DT, -2.2, 1.8);
    else S.lift = clamp(S.lift + S.liftOpen / 127 * 1.8, 0, 100);
    clawTick();
    S.t += 10;
    rec();
    if (progDone && !S.motion) { if (endAt === null) endAt = S.t + 700; if (S.t >= endAt) break; } else endAt = null;
  }
  if (S.t >= MAX_T) R.cutoff = true;
  if (S.cout) log(S.cout);
  R.segments.forEach(s => { if (s.t1 === null) { s.t1 = S.t; s.exit = 'running'; } });
  R.duration = S.t; R.goalCount = goalCount; R.finalToggles = S.toggles;
  if (R.codeEnd === undefined) R.codeEnd = S.t;
  // distance driven
  let dist = 0; for (let i = 1; i < R.x.length; i++) dist += Math.hypot(R.x[i] - R.x[i - 1], R.y[i] - R.y[i - 1]);
  R.distance = dist;
  return R;
}

return {FIELD, initialPins, tokenize, parseFile, buildProject, simulate, SENSOR_MOUNT, CLAW_FWD, OUTLINE, CLAW_ARMS, GOAL_R, SimError};
})();
if (typeof module !== 'undefined') module.exports = Engine;
