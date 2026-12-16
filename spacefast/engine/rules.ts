// A small interpreter for the subset of the Firestore Security Rules language
// that Cadence's firestore.rules uses. The Spacefast build enforces the SAME
// rules file the Firebase build deploys, so the two stay in step.
//
// Semantics follow https://firebase.google.com/docs/rules/rules-language:
// - an error inside an expression denies, except that `a || b` and `a && b`
//   tolerate an error on one side when the other side decides the result;
// - several matching `allow` statements are OR'ed;
// - get()/exists() read the state before the write, getAfter()/existsAfter()
//   the state after the whole batch.

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

export class Timestamp {
  constructor(readonly ms: number) {}
}

export class RulesPath {
  constructor(readonly segments: string[]) {}
  toString(): string {
    return '/' + this.segments.join('/');
  }
}

export class RulesSet {
  readonly items: Value[];
  constructor(items: Value[]) {
    const out: Value[] = [];
    for (const it of items) if (!out.some((o) => equals(o, it))) out.push(it);
    this.items = out;
  }
  has(v: Value): boolean {
    return this.items.some((i) => equals(i, v));
  }
}

export class MapDiff {
  constructor(readonly left: Record<string, Value>, readonly right: Record<string, Value>) {}
  added(): string[] {
    return Object.keys(this.left).filter((k) => !(k in this.right));
  }
  removed(): string[] {
    return Object.keys(this.right).filter((k) => !(k in this.left));
  }
  changed(): string[] {
    return Object.keys(this.left).filter((k) => k in this.right && !equals(this.left[k], this.right[k]));
  }
  unchanged(): string[] {
    return Object.keys(this.left).filter((k) => k in this.right && equals(this.left[k], this.right[k]));
  }
}

export class RulesDoc {
  // What get()/resource evaluate to: { data, id, __name__ }.
  constructor(readonly path: string[], readonly data: Record<string, Value>) {}
}

export class RulesMap {
  constructor(readonly entries: Record<string, Value>) {}
}

export type Value =
  | null
  | boolean
  | number
  | string
  | Value[]
  | RulesMap
  | Timestamp
  | RulesPath
  | RulesSet
  | MapDiff
  | RulesDoc
  | Builtin;

export class Builtin {
  constructor(readonly name: string) {}
}

export class RulesError extends Error {}

function fail(msg: string): never {
  throw new RulesError(msg);
}

/** Turns stored JSON ({__ts: ms} for timestamps) into rules values. */
export function fromJson(v: unknown): Value {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(fromJson);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.__ts === 'number' && Object.keys(o).length === 1) return new Timestamp(o.__ts);
    const out: Record<string, Value> = {};
    for (const k of Object.keys(o)) out[k] = fromJson(o[k]);
    return new RulesMap(out);
  }
  return null;
}

export function equals(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  if (typeof a !== typeof b) return false;
  if (a instanceof Timestamp && b instanceof Timestamp) return a.ms === b.ms;
  if (a instanceof RulesPath && b instanceof RulesPath) return a.toString() === b.toString();
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equals(x, b[i]));
  if (a instanceof RulesMap && b instanceof RulesMap) {
    const ka = Object.keys(a.entries);
    const kb = Object.keys(b.entries);
    return ka.length === kb.length && ka.every((k) => k in b.entries && equals(a.entries[k], b.entries[k]));
  }
  if (a instanceof RulesSet && b instanceof RulesSet) {
    return a.items.length === b.items.length && a.items.every((x) => b.has(x));
  }
  return false;
}

function compare(a: Value, b: Value): number {
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (a instanceof Timestamp && b instanceof Timestamp) return a.ms < b.ms ? -1 : a.ms > b.ms ? 1 : 0;
  return fail('cannot compare these values');
}

function truthy(v: Value): boolean {
  if (typeof v !== 'boolean') fail('expected a bool');
  return v;
}

// ---------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------

type Tok = { t: 'id' | 'num' | 'str' | 'op' | 'eof'; v: string; pos: number };

const OPS = ['&&', '||', '==', '!=', '<=', '>=', '$(', '=', '<', '>', '!', '(', ')', '{', '}', '[', ']', ',', '.', ';', ':', '/', '+', '-', '*', '%', '?'];

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ t: 'id', v: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      out.push({ t: 'num', v: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\') {
          const n = src[j + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          j += 2;
        } else {
          s += src[j];
          j++;
        }
      }
      out.push({ t: 'str', v: s, pos: i });
      i = j + 1;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Error(`rules: unexpected character ${JSON.stringify(c)} at ${i}`);
    out.push({ t: 'op', v: op, pos: i });
    i += op.length;
  }
  out.push({ t: 'eof', v: '', pos: src.length });
  return out;
}

// ---------------------------------------------------------------------------
// AST + parser
// ---------------------------------------------------------------------------

export type Expr =
  | { k: 'lit'; v: Value }
  | { k: 'id'; name: string }
  | { k: 'list'; items: Expr[] }
  | { k: 'map'; entries: [string, Expr][] }
  | { k: 'path'; parts: (string | Expr)[] }
  | { k: 'member'; obj: Expr; name: string }
  | { k: 'index'; obj: Expr; idx: Expr }
  | { k: 'call'; fn: Expr; args: Expr[] }
  | { k: 'unary'; op: string; e: Expr }
  | { k: 'bin'; op: string; l: Expr; r: Expr }
  | { k: 'is'; e: Expr; type: string }
  | { k: 'cond'; c: Expr; a: Expr; b: Expr };

export interface FnDef {
  params: string[];
  lets: [string, Expr][];
  body: Expr;
}

type Seg = { kind: 'lit'; v: string } | { kind: 'var'; name: string } | { kind: 'rest'; name: string };

export interface MatchBlock {
  segs: Seg[];
  fns: Record<string, FnDef>;
  allows: { methods: string[]; cond: Expr }[];
  children: MatchBlock[];
}

class Parser {
  i = 0;
  constructor(readonly toks: Tok[]) {}
  peek(o = 0): Tok {
    return this.toks[this.i + o];
  }
  next(): Tok {
    return this.toks[this.i++];
  }
  is(v: string): boolean {
    const t = this.peek();
    return (t.t === 'op' || t.t === 'id') && t.v === v;
  }
  eat(v: string): Tok {
    const t = this.next();
    if (t.v !== v) throw new Error(`rules: expected "${v}" but found "${t.v}" at ${t.pos}`);
    return t;
  }
  ident(): string {
    const t = this.next();
    if (t.t !== 'id') throw new Error(`rules: expected a name at ${t.pos}`);
    return t.v;
  }

  file(): MatchBlock {
    // rules_version = '2';
    if (this.is('rules_version')) {
      this.next();
      this.eat('=');
      this.next();
      if (this.is(';')) this.next();
    }
    this.eat('service');
    while (!this.is('{')) this.next();
    this.eat('{');
    const root: MatchBlock = { segs: [], fns: {}, allows: [], children: [] };
    this.blockBody(root);
    this.eat('}');
    return root;
  }

  blockBody(block: MatchBlock): void {
    while (!this.is('}')) {
      if (this.is('match')) block.children.push(this.match());
      else if (this.is('function')) {
        const [name, def] = this.fn();
        block.fns[name] = def;
      } else if (this.is('allow')) block.allows.push(this.allow());
      else throw new Error(`rules: unexpected "${this.peek().v}" at ${this.peek().pos}`);
    }
  }

  match(): MatchBlock {
    this.eat('match');
    const segs: Seg[] = [];
    while (this.is('/')) {
      this.next();
      if (this.is('{')) {
        this.next();
        const name = this.ident();
        if (this.is('=')) {
          this.next();
          this.eat('*');
          this.eat('*');
          segs.push({ kind: 'rest', name });
        } else segs.push({ kind: 'var', name });
        this.eat('}');
      } else {
        segs.push({ kind: 'lit', v: this.ident() });
      }
    }
    const block: MatchBlock = { segs, fns: {}, allows: [], children: [] };
    this.eat('{');
    this.blockBody(block);
    this.eat('}');
    return block;
  }

  fn(): [string, FnDef] {
    this.eat('function');
    const name = this.ident();
    this.eat('(');
    const params: string[] = [];
    while (!this.is(')')) {
      params.push(this.ident());
      if (this.is(',')) this.next();
    }
    this.eat(')');
    this.eat('{');
    const lets: [string, Expr][] = [];
    while (this.is('let')) {
      this.next();
      const v = this.ident();
      this.eat('=');
      lets.push([v, this.expr()]);
      this.eat(';');
    }
    this.eat('return');
    const body = this.expr();
    if (this.is(';')) this.next();
    this.eat('}');
    return [name, { params, lets, body }];
  }

  allow(): { methods: string[]; cond: Expr } {
    this.eat('allow');
    const methods: string[] = [this.ident()];
    while (this.is(',')) {
      this.next();
      methods.push(this.ident());
    }
    let cond: Expr = { k: 'lit', v: true };
    if (this.is(':')) {
      this.next();
      this.eat('if');
      cond = this.expr();
    }
    this.eat(';');
    return { methods, cond };
  }

  expr(): Expr {
    const c = this.or();
    if (this.is('?')) {
      this.next();
      const a = this.expr();
      this.eat(':');
      const b = this.expr();
      return { k: 'cond', c, a, b };
    }
    return c;
  }
  or(): Expr {
    let l = this.and();
    while (this.is('||')) {
      this.next();
      l = { k: 'bin', op: '||', l, r: this.and() };
    }
    return l;
  }
  and(): Expr {
    let l = this.rel();
    while (this.is('&&')) {
      this.next();
      l = { k: 'bin', op: '&&', l, r: this.rel() };
    }
    return l;
  }
  rel(): Expr {
    let l = this.add();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.v)) {
        this.next();
        l = { k: 'bin', op: t.v, l, r: this.add() };
      } else if (t.t === 'id' && t.v === 'in') {
        this.next();
        l = { k: 'bin', op: 'in', l, r: this.add() };
      } else if (t.t === 'id' && t.v === 'is') {
        this.next();
        l = { k: 'is', e: l, type: this.ident() };
      } else return l;
    }
  }
  add(): Expr {
    let l = this.mul();
    while (this.is('+') || this.is('-')) {
      const op = this.next().v;
      l = { k: 'bin', op, l, r: this.mul() };
    }
    return l;
  }
  mul(): Expr {
    let l = this.unary();
    while (this.is('*') || this.is('%')) {
      const op = this.next().v;
      l = { k: 'bin', op, l, r: this.unary() };
    }
    return l;
  }
  unary(): Expr {
    if (this.is('!')) {
      this.next();
      return { k: 'unary', op: '!', e: this.unary() };
    }
    if (this.is('-')) {
      this.next();
      return { k: 'unary', op: '-', e: this.unary() };
    }
    return this.postfix();
  }
  postfix(): Expr {
    let e = this.primary();
    for (;;) {
      if (this.is('.')) {
        this.next();
        e = { k: 'member', obj: e, name: this.ident() };
      } else if (this.is('(')) {
        this.next();
        const args: Expr[] = [];
        while (!this.is(')')) {
          args.push(this.expr());
          if (this.is(',')) this.next();
        }
        this.eat(')');
        e = { k: 'call', fn: e, args };
      } else if (this.is('[')) {
        this.next();
        const idx = this.expr();
        this.eat(']');
        e = { k: 'index', obj: e, idx };
      } else return e;
    }
  }
  primary(): Expr {
    const t = this.peek();
    if (t.t === 'num') {
      this.next();
      return { k: 'lit', v: Number(t.v) };
    }
    if (t.t === 'str') {
      this.next();
      return { k: 'lit', v: t.v };
    }
    if (t.t === 'id') {
      this.next();
      if (t.v === 'true') return { k: 'lit', v: true };
      if (t.v === 'false') return { k: 'lit', v: false };
      if (t.v === 'null') return { k: 'lit', v: null };
      return { k: 'id', name: t.v };
    }
    if (this.is('(')) {
      this.next();
      const e = this.expr();
      this.eat(')');
      return e;
    }
    if (this.is('[')) {
      this.next();
      const items: Expr[] = [];
      while (!this.is(']')) {
        items.push(this.expr());
        if (this.is(',')) this.next();
      }
      this.eat(']');
      return { k: 'list', items };
    }
    if (this.is('{')) {
      this.next();
      const entries: [string, Expr][] = [];
      while (!this.is('}')) {
        const key = this.next().v;
        this.eat(':');
        entries.push([key, this.expr()]);
        if (this.is(',')) this.next();
      }
      this.eat('}');
      return { k: 'map', entries };
    }
    if (this.is('/')) {
      // Path literal: /databases/$(database)/documents/boards/$(boardId)
      const parts: (string | Expr)[] = [];
      while (this.is('/')) {
        this.next();
        if (this.is('$(')) {
          this.next();
          parts.push(this.expr());
          this.eat(')');
        } else parts.push(this.ident());
      }
      return { k: 'path', parts };
    }
    throw new Error(`rules: unexpected "${t.v}" at ${t.pos}`);
  }
}

export function parseRules(src: string): MatchBlock {
  return new Parser(lex(src)).file();
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export interface Auth {
  uid: string;
  token: Record<string, unknown>;
}

export interface DocReader {
  /** Document data, or null if it does not exist. */
  before(path: string): Promise<Record<string, unknown> | null>;
  after(path: string): Promise<Record<string, unknown> | null>;
}

export interface RequestInfo {
  auth: Auth | null;
  method: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string; // document path, e.g. boards/b1/tasks/t1
  time: number; // ms
  resource: Record<string, unknown> | null; // existing doc
  newData: Record<string, unknown> | null; // request.resource.data for writes
}

type Scope = Map<string, Value>;

interface Frame {
  vars: Scope;
  fns: Record<string, FnDef>[]; // innermost first
}

const DB_PREFIX = ['databases', '(default)', 'documents'];

function docValue(segments: string[], data: Record<string, unknown> | null): Value {
  if (data === null) return null;
  const m = fromJson(data);
  return new RulesDoc(segments, m instanceof RulesMap ? m.entries : {});
}

export class Evaluator {
  private calls = 0;
  constructor(readonly req: RequestInfo, readonly docs: DocReader) {}

  private requestValue(): Value {
    const r = this.req;
    const auth: Value = r.auth
      ? new RulesMap({ uid: r.auth.uid, token: fromJson(r.auth.token) })
      : null;
    const entries: Record<string, Value> = {
      auth,
      time: new Timestamp(r.time),
      method: r.method,
      path: new RulesPath([...DB_PREFIX, ...r.path.split('/')]),
    };
    if (r.newData !== null) entries.resource = docValue(r.path.split('/'), r.newData);
    return new RulesMap(entries);
  }

  globals(): Scope {
    const g: Scope = new Map();
    g.set('request', this.requestValue());
    g.set('resource', docValue(this.req.path.split('/'), this.req.resource));
    g.set('database', '(default)');
    for (const b of ['get', 'exists', 'getAfter', 'existsAfter']) g.set(b, new Builtin(b));
    return g;
  }

  async eval(e: Expr, f: Frame): Promise<Value> {
    switch (e.k) {
      case 'lit':
        return e.v;
      case 'id': {
        if (f.vars.has(e.name)) return f.vars.get(e.name) as Value;
        return fail(`unknown name ${e.name}`);
      }
      case 'list': {
        const out: Value[] = [];
        for (const it of e.items) out.push(await this.eval(it, f));
        return out;
      }
      case 'map': {
        const out: Record<string, Value> = {};
        for (const [k, v] of e.entries) out[k] = await this.eval(v, f);
        return new RulesMap(out);
      }
      case 'path': {
        const segs: string[] = [];
        for (const p of e.parts) {
          if (typeof p === 'string') segs.push(p);
          else {
            const v = await this.eval(p, f);
            if (typeof v !== 'string') fail('path part must be a string');
            segs.push(v);
          }
        }
        return new RulesPath(segs);
      }
      case 'member':
        return this.member(await this.eval(e.obj, f), e.name);
      case 'index': {
        const o = await this.eval(e.obj, f);
        const i = await this.eval(e.idx, f);
        if (Array.isArray(o) && typeof i === 'number') {
          if (i < 0 || i >= o.length) fail('index out of range');
          return o[i];
        }
        if (o instanceof RulesMap && typeof i === 'string') {
          if (!(i in o.entries)) fail(`no key ${i}`);
          return o.entries[i];
        }
        return fail('bad index');
      }
      case 'call':
        return this.call(e, f);
      case 'unary': {
        const v = await this.eval(e.e, f);
        if (e.op === '!') return !truthy(v);
        if (typeof v !== 'number') fail('expected a number');
        return -v;
      }
      case 'is':
        return isType(await this.eval(e.e, f), e.type);
      case 'cond':
        return truthy(await this.eval(e.c, f)) ? this.eval(e.a, f) : this.eval(e.b, f);
      case 'bin':
        return this.binary(e.op, e.l, e.r, f);
    }
  }

  private async binary(op: string, le: Expr, re: Expr, f: Frame): Promise<Value> {
    if (op === '||' || op === '&&') {
      let l: boolean | RulesError;
      try {
        l = truthy(await this.eval(le, f));
      } catch (err) {
        if (!(err instanceof RulesError)) throw err;
        l = err;
      }
      if (op === '||' && l === true) return true;
      if (op === '&&' && l === false) return false;
      const r = truthy(await this.eval(re, f));
      if (l instanceof RulesError) {
        if (op === '||' && r === true) return true;
        if (op === '&&' && r === false) return false;
        throw l;
      }
      return r;
    }
    const l = await this.eval(le, f);
    const r = await this.eval(re, f);
    switch (op) {
      case '==':
        return equals(l, r);
      case '!=':
        return !equals(l, r);
      case '<':
        return compare(l, r) < 0;
      case '<=':
        return compare(l, r) <= 0;
      case '>':
        return compare(l, r) > 0;
      case '>=':
        return compare(l, r) >= 0;
      case 'in':
        if (Array.isArray(r)) return r.some((x) => equals(x, l));
        if (r instanceof RulesMap) return typeof l === 'string' && l in r.entries;
        if (r instanceof RulesSet) return r.has(l);
        return fail('"in" needs a list, map or set');
      case '+':
        if (typeof l === 'number' && typeof r === 'number') return l + r;
        if (typeof l === 'string' && typeof r === 'string') return l + r;
        if (Array.isArray(l) && Array.isArray(r)) return [...l, ...r];
        return fail('bad +');
      case '-':
        if (typeof l === 'number' && typeof r === 'number') return l - r;
        return fail('bad -');
      case '*':
        if (typeof l === 'number' && typeof r === 'number') return l * r;
        return fail('bad *');
      case '%':
        if (typeof l === 'number' && typeof r === 'number') return l % r;
        return fail('bad %');
    }
    return fail(`unknown operator ${op}`);
  }

  private member(o: Value, name: string): Value {
    if (o instanceof RulesDoc) {
      if (name === 'data') return new RulesMap(o.data);
      if (name === 'id') return o.path[o.path.length - 1];
      if (name === '__name__') return new RulesPath([...DB_PREFIX, ...o.path]);
      return fail(`no field ${name} on a document`);
    }
    if (o instanceof RulesMap) {
      if (!(name in o.entries)) fail(`no key ${name}`);
      return o.entries[name];
    }
    return fail(`cannot read .${name}`);
  }

  private async call(e: { fn: Expr; args: Expr[] }, f: Frame): Promise<Value> {
    if (++this.calls > 20000) fail('too many calls');
    const args: Value[] = [];
    // Method call: obj.name(args)
    if (e.fn.k === 'member') {
      const obj = await this.eval(e.fn.obj, f);
      for (const a of e.args) args.push(await this.eval(a, f));
      return method(obj, e.fn.name, args);
    }
    if (e.fn.k !== 'id') return fail('bad call');
    const name = e.fn.name;
    for (const a of e.args) args.push(await this.eval(a, f));
    if (name === 'get' || name === 'exists' || name === 'getAfter' || name === 'existsAfter') {
      const p = args[0];
      if (!(p instanceof RulesPath)) return fail('get() needs a path');
      const segs = p.segments.slice(3); // drop databases/(default)/documents
      const path = segs.join('/');
      if (segs.length === 0 || segs.length % 2 !== 0) return fail('not a document path');
      const data = name.endsWith('After') ? await this.docs.after(path) : await this.docs.before(path);
      if (name.startsWith('exists')) return data !== null;
      return docValue(segs, data);
    }
    if (name === 'string') return String(args[0]);
    if (name === 'int') return Math.trunc(Number(args[0]));
    if (name === 'float') return Number(args[0]);
    for (const fns of f.fns) {
      const def = fns[name];
      if (!def) continue;
      const vars = new Map(f.vars);
      def.params.forEach((p, i) => vars.set(p, args[i] === undefined ? null : args[i]));
      const inner: Frame = { vars, fns: f.fns };
      for (const [v, ex] of def.lets) vars.set(v, await this.eval(ex, inner));
      return this.eval(def.body, inner);
    }
    return fail(`unknown function ${name}`);
  }
}

function isType(v: Value, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof v === 'string';
    case 'bool':
      return typeof v === 'boolean';
    case 'int':
      return typeof v === 'number' && Number.isInteger(v);
    case 'float':
      return typeof v === 'number' && !Number.isInteger(v);
    case 'number':
      return typeof v === 'number';
    case 'list':
      return Array.isArray(v);
    case 'map':
      return v instanceof RulesMap;
    case 'timestamp':
      return v instanceof Timestamp;
    case 'path':
      return v instanceof RulesPath;
    case 'set':
      return v instanceof RulesSet;
    case 'null':
      return v === null;
  }
  return false;
}

function asList(v: Value): Value[] {
  if (Array.isArray(v)) return v;
  if (v instanceof RulesSet) return v.items;
  return fail('expected a list or set');
}

function re2(pattern: string): RegExp {
  return new RegExp('^(?:' + pattern + ')$');
}

function method(o: Value, name: string, args: Value[]): Value {
  if (typeof o === 'string') {
    switch (name) {
      case 'size':
        return o.length;
      case 'lower':
        return o.toLowerCase();
      case 'upper':
        return o.toUpperCase();
      case 'trim':
        return o.trim();
      case 'matches':
        if (typeof args[0] !== 'string') fail('matches() needs a string');
        return re2(args[0] as string).test(o);
      case 'split':
        return o.split(re2(String(args[0])).source === '^(?:)$' ? '' : new RegExp(String(args[0])));
    }
  }
  if (Array.isArray(o) || o instanceof RulesSet) {
    const items = asList(o);
    switch (name) {
      case 'size':
        return items.length;
      case 'hasAll':
        return asList(args[0]).every((x) => items.some((i) => equals(i, x)));
      case 'hasAny':
        return asList(args[0]).some((x) => items.some((i) => equals(i, x)));
      case 'hasOnly':
        return items.every((i) => asList(args[0]).some((x) => equals(i, x)));
      case 'toSet':
        return new RulesSet(items);
      case 'concat':
        return [...items, ...asList(args[0])];
      case 'join':
        return items.map(String).join(String(args[0] ?? ''));
      case 'difference':
        return new RulesSet(items.filter((i) => !asList(args[0]).some((x) => equals(i, x))));
      case 'intersection':
        return new RulesSet(items.filter((i) => asList(args[0]).some((x) => equals(i, x))));
      case 'union':
        return new RulesSet([...items, ...asList(args[0])]);
    }
  }
  if (o instanceof RulesMap) {
    switch (name) {
      case 'keys':
        return Object.keys(o.entries);
      case 'values':
        return Object.values(o.entries);
      case 'size':
        return Object.keys(o.entries).length;
      case 'get': {
        const key = args[0];
        if (Array.isArray(key)) {
          let cur: Value = o;
          for (const k of key) {
            if (!(cur instanceof RulesMap) || typeof k !== 'string' || !(k in cur.entries)) return args[1];
            cur = cur.entries[k];
          }
          return cur;
        }
        if (typeof key !== 'string') fail('get() needs a key');
        return key in o.entries ? o.entries[key as string] : args[1];
      }
      case 'diff':
        if (!(args[0] instanceof RulesMap)) fail('diff() needs a map');
        return new MapDiff(o.entries, (args[0] as RulesMap).entries);
    }
  }
  if (o instanceof MapDiff) {
    switch (name) {
      case 'addedKeys':
        return new RulesSet(o.added());
      case 'removedKeys':
        return new RulesSet(o.removed());
      case 'changedKeys':
        return new RulesSet(o.changed());
      case 'unchangedKeys':
        return new RulesSet(o.unchanged());
      case 'affectedKeys':
        return new RulesSet([...o.added(), ...o.removed(), ...o.changed()]);
    }
  }
  if (o instanceof Timestamp) {
    switch (name) {
      case 'toMillis':
        return o.ms;
      case 'seconds':
        return Math.floor(o.ms / 1000);
    }
  }
  return fail(`unknown method .${name}()`);
}

// ---------------------------------------------------------------------------
// Matching a request against the rules
// ---------------------------------------------------------------------------

const METHOD_GROUPS: Record<string, string[]> = {
  read: ['get', 'list'],
  write: ['create', 'update', 'delete'],
};

function methodMatches(declared: string, method: string): boolean {
  return declared === method || (METHOD_GROUPS[declared] || []).includes(method);
}

interface Hit {
  allows: { methods: string[]; cond: Expr }[];
  vars: [string, Value][];
  fns: Record<string, FnDef>[];
}

/** Every match block whose full path equals `segs`, with its wildcard values. */
function collect(block: MatchBlock, segs: string[], vars: [string, Value][], fns: Record<string, FnDef>[], out: Hit[]): void {
  const scopeFns = [block.fns, ...fns];
  for (const child of block.children) {
    let rest = segs;
    const bound: [string, Value][] = [...vars];
    let ok = true;
    let restAll = false;
    for (const s of child.segs) {
      if (s.kind === 'rest') {
        bound.push([s.name, new RulesPath(rest)]);
        rest = [];
        restAll = true;
        break;
      }
      if (rest.length === 0) {
        ok = false;
        break;
      }
      if (s.kind === 'lit') {
        if (s.v !== rest[0]) {
          ok = false;
          break;
        }
      } else bound.push([s.name, rest[0]]);
      rest = rest.slice(1);
    }
    if (!ok) continue;
    if (rest.length === 0) {
      out.push({ allows: child.allows, vars: bound, fns: [child.fns, ...scopeFns] });
      if (!restAll) continue;
    }
    collect(child, rest, bound, scopeFns, out);
  }
}

export class Rules {
  readonly root: MatchBlock;
  readonly docsBlock: MatchBlock;
  constructor(src: string) {
    this.root = parseRules(src);
    // service cloud.firestore { match /databases/{database}/documents { ... } }
    const top = this.root.children[0];
    if (!top || top.segs.length !== 3) throw new Error('rules: expected match /databases/{database}/documents');
    this.docsBlock = top;
  }

  /** True when some matching allow statement grants this request. */
  async allows(req: RequestInfo, docs: DocReader): Promise<boolean> {
    const hits: Hit[] = [];
    collect(this.docsBlock, req.path.split('/'), [], [this.root.fns], hits);
    const ev = new Evaluator(req, docs);
    const globals = ev.globals();
    for (const hit of hits) {
      for (const a of hit.allows) {
        if (!a.methods.some((m) => methodMatches(m, req.method))) continue;
        const vars = new Map(globals);
        for (const [k, v] of hit.vars) vars.set(k, v);
        const fns = [...hit.fns, this.docsBlock.fns];
        try {
          if ((await ev.eval(a.cond, { vars, fns })) === true) return true;
        } catch (err) {
          if (!(err instanceof RulesError)) throw err;
        }
      }
    }
    return false;
  }
}
