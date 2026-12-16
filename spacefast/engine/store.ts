// Cadence document store with Firestore rules enforcement.
//
// Runs Cadence's own firestore.rules (see rules.ts) in front of a plain
// key/value document table, so the Spacefast build keeps exactly the access
// model of the Firebase build. Storage is abstract: the Spacefast worker
// route plugs in database actions, the local rules tests plug in a Map.

import { Rules, fromJson, equals, Timestamp, type Auth, type DocReader, type RequestInfo } from './rules';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type DocData = Record<string, unknown>;

export interface Storage {
  get(path: string): Promise<DocData | null>;
  /** Every live document directly inside `collection`. */
  list(collection: string): Promise<{ path: string; data: DocData }[]>;
  /** Apply all writes atomically (data null = delete). Returns the new change sequence number. */
  commit(writes: { path: string; data: DocData | null }[]): Promise<number>;
  /** Paths changed after `since` (null = too far back, refresh everything) and the current sequence. */
  changes(since: number | null): Promise<{ seq: number; paths: string[] | null }>;
}

export class StoreError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const denied = () => new StoreError(403, 'permission-denied', 'Missing or insufficient permissions.');

const BAD_CHARS = /[\x00-\x1f\\]/;

function checkPath(path: unknown, kind: 'doc' | 'collection'): string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 700) {
    throw new StoreError(400, 'invalid-argument', 'Bad path.');
  }
  const segs = path.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..' || BAD_CHARS.test(s))) {
    throw new StoreError(400, 'invalid-argument', 'Bad path.');
  }
  if ((kind === 'doc') !== (segs.length % 2 === 0)) {
    throw new StoreError(400, 'invalid-argument', `Not a ${kind} path.`);
  }
  return path;
}

function parentOf(path: string): string {
  return path.split('/').slice(0, -1).join('/');
}

function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function isPlain(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isServerTs(v: unknown): boolean {
  return isPlain(v) && v.__sv === 'ts' && Object.keys(v).length === 1;
}

function isTs(v: unknown): v is { __ts: number } {
  return isPlain(v) && typeof v.__ts === 'number' && Object.keys(v).length === 1;
}

/** Replace serverTimestamp() placeholders with the request time. */
function fillServerTs(v: unknown, now: number): unknown {
  if (isServerTs(v)) return { __ts: now };
  if (Array.isArray(v)) return v.map((x) => fillServerTs(x, now));
  if (isPlain(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = fillServerTs(x, now);
    return out;
  }
  return v;
}

/** set(..., {merge: true}): nested maps merge, everything else replaces. */
function deepMerge(base: DocData, patch: DocData): DocData {
  const out: DocData = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (isPlain(v) && !isTs(v) && isPlain(out[k]) && !isTs(out[k])) {
      out[k] = deepMerge(out[k] as DocData, v as DocData);
    } else out[k] = v;
  }
  return out;
}

/** update(): dotted keys address nested fields. */
function applyUpdate(base: DocData, patch: DocData): DocData {
  const out = clone(base);
  for (const [key, v] of Object.entries(patch)) {
    const parts = key.split('.');
    let node: Record<string, unknown> = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const next = node[parts[i]];
      if (!isPlain(next) || isTs(next)) node[parts[i]] = {};
      node = node[parts[i]] as Record<string, unknown>;
    }
    node[parts[parts.length - 1]] = v;
  }
  return out;
}

function field(data: DocData, path: string): unknown {
  let cur: unknown = data;
  for (const p of path.split('.')) {
    if (!isPlain(cur) || isTs(cur) || !(p in cur)) return undefined;
    cur = cur[p];
  }
  return cur;
}

// Firestore cross-type order: null < bool < number < timestamp < string < list < map.
function rank(v: unknown): number {
  if (v === null) return 0;
  if (typeof v === 'boolean') return 1;
  if (typeof v === 'number') return 2;
  if (isTs(v)) return 3;
  if (typeof v === 'string') return 4;
  if (Array.isArray(v)) return 5;
  return 6;
}

function cmp(a: unknown, b: unknown): number {
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (typeof a === 'boolean' || typeof a === 'number') return Number(a) - Number(b as number);
  if (isTs(a)) return a.__ts - (b as { __ts: number }).__ts;
  if (typeof a === 'string') return a < (b as string) ? -1 : a > (b as string) ? 1 : 0;
  return JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0;
}

function same(a: unknown, b: unknown): boolean {
  return equals(fromJson(a), fromJson(b));
}

type FilterOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'array-contains';
type Filter = [string, FilterOp, unknown];
type Order = [string, 'asc' | 'desc'];

function matches(data: DocData, [path, op, want]: Filter): boolean {
  const got = field(data, path);
  if (got === undefined) return false;
  switch (op) {
    case '==':
      return same(got, want);
    case '!=':
      return got !== null && !same(got, want);
    case 'in':
      return Array.isArray(want) && want.some((w) => same(got, w));
    case 'array-contains':
      return Array.isArray(got) && got.some((g) => same(g, want));
    default: {
      if (rank(got) !== rank(want)) return false;
      const c = cmp(got, want);
      return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0;
    }
  }
}

export type Write =
  | { type: 'set'; path: string; data: DocData; merge?: boolean }
  | { type: 'update'; path: string; data: DocData }
  | { type: 'delete'; path: string };

export async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export class Store {
  constructor(readonly rules: Rules | null, readonly storage: Storage, readonly clock: () => number = Date.now) {}

  private async allowed(req: RequestInfo, docs: DocReader): Promise<boolean> {
    if (this.rules === null) return true; // rules disabled (test seeding only)
    return this.rules.allows(req, docs);
  }

  private reader(after?: Map<string, DocData | null>): DocReader {
    const cache = new Map<string, Promise<DocData | null>>();
    const before = (path: string) => {
      let p = cache.get(path);
      if (!p) {
        p = this.storage.get(path);
        cache.set(path, p);
      }
      return p;
    };
    return {
      before,
      after: async (path: string) => (after && after.has(path) ? after.get(path) ?? null : before(path)),
    };
  }

  async get(auth: Auth | null, pathIn: unknown): Promise<{ path: string; data: DocData } | null> {
    const path = checkPath(pathIn, 'doc');
    const docs = this.reader();
    const data = await docs.before(path);
    const ok = await this.allowed(
      { auth, method: 'get', path, time: this.clock(), resource: data, newData: null },
      docs
    );
    if (!ok) throw denied();
    return data === null ? null : { path, data };
  }

  async list(
    auth: Auth | null,
    collectionIn: unknown,
    whereIn: unknown,
    orderIn: unknown,
    limitIn: unknown
  ): Promise<{ path: string; data: DocData }[]> {
    const collection = checkPath(collectionIn, 'collection');
    const filters = (Array.isArray(whereIn) ? whereIn : []) as Filter[];
    const orders = (Array.isArray(orderIn) ? orderIn : []) as Order[];
    const max = typeof limitIn === 'number' && limitIn > 0 ? limitIn : null;

    let rows = (await this.storage.list(collection)).filter((r) => filters.every((f) => matches(r.data, f)));
    if (orders.length) {
      rows = rows.filter((r) => orders.every(([f]) => field(r.data, f) !== undefined));
      rows.sort((a, b) => {
        for (const [f, dir] of orders) {
          const c = cmp(field(a.data, f), field(b.data, f));
          if (c !== 0) return dir === 'desc' ? -c : c;
        }
        return a.path < b.path ? -1 : 1;
      });
    } else rows.sort((a, b) => (a.path < b.path ? -1 : 1));
    if (max !== null) rows = rows.slice(0, max);

    const docs = this.reader();
    const time = this.clock();
    if (rows.length === 0) {
      // Firestore checks a query against what it could return. With no
      // matches, check a stand-in document built from the equality filters.
      const phantom: DocData = {};
      for (const [f, op, v] of filters) {
        if (op === '==' && !f.includes('.')) phantom[f] = v;
      }
      const ok = await this.allowed(
        { auth, method: 'list', path: `${collection}/__query__`, time, resource: phantom, newData: null },
        docs
      );
      if (!ok) throw denied();
      return [];
    }
    for (const r of rows) {
      const ok = await this.allowed({ auth, method: 'list', path: r.path, time, resource: r.data, newData: null }, docs);
      if (!ok) throw denied();
    }
    return rows;
  }

  async write(auth: Auth | null, writesIn: unknown): Promise<void> {
    if (!Array.isArray(writesIn) || writesIn.length === 0 || writesIn.length > 500) {
      throw new StoreError(400, 'invalid-argument', 'Bad writes.');
    }
    const now = this.clock();
    const docs = this.reader();
    const after = new Map<string, DocData | null>();
    const order: string[] = [];

    for (const w of writesIn as Write[]) {
      const path = checkPath(w && w.path, 'doc');
      const current = after.has(path) ? after.get(path) ?? null : await docs.before(path);
      let next: DocData | null;
      if (w.type === 'delete') next = null;
      else {
        if (!isPlain(w.data)) throw new StoreError(400, 'invalid-argument', 'Bad document data.');
        const data = fillServerTs(w.data, now) as DocData;
        if (w.type === 'set') next = w.merge && current ? deepMerge(current, data) : w.merge ? deepMerge({}, data) : data;
        else if (w.type === 'update') {
          if (!current) throw new StoreError(404, 'not-found', `No document to update: ${path}`);
          next = applyUpdate(current, data);
        } else throw new StoreError(400, 'invalid-argument', 'Unknown write type.');
      }
      if (!after.has(path)) order.push(path);
      after.set(path, next);
    }

    const reader = this.reader(after);
    for (const path of order) {
      const before = await docs.before(path);
      const next = after.get(path) ?? null;
      const method = next === null ? 'delete' : before === null ? 'create' : 'update';
      const ok = await this.allowed({ auth, method, path, time: now, resource: before, newData: next }, reader);
      if (!ok) throw denied();
    }
    await this.storage.commit(order.map((path) => ({ path, data: after.get(path) ?? null })));
  }

  /** Changed documents as hashes, so the feed never shows ids or emails. */
  async changes(since: unknown): Promise<{ seq: number; changed: string[] | null }> {
    const res = await this.storage.changes(typeof since === 'number' ? since : null);
    if (res.paths === null) return { seq: res.seq, changed: null };
    const out = new Set<string>();
    for (const p of res.paths) {
      out.add(await sha(p));
      out.add(await sha(parentOf(p)));
    }
    return { seq: res.seq, changed: Array.from(out) };
  }
}

/** Plain in-memory storage, for tests and local runs. */
export class MemoryStorage implements Storage {
  readonly docs = new Map<string, DocData>();
  private log: { seq: number; path: string }[] = [];
  private seq = 0;

  async get(path: string): Promise<DocData | null> {
    const d = this.docs.get(path);
    return d ? clone(d) : null;
  }

  async list(collection: string): Promise<{ path: string; data: DocData }[]> {
    const depth = collection.split('/').length + 1;
    const out: { path: string; data: DocData }[] = [];
    for (const [path, data] of this.docs) {
      if (path.startsWith(collection + '/') && path.split('/').length === depth) out.push({ path, data: clone(data) });
    }
    return out;
  }

  async commit(writes: { path: string; data: DocData | null }[]): Promise<number> {
    this.seq++;
    for (const w of writes) {
      if (w.data === null) this.docs.delete(w.path);
      else this.docs.set(w.path, clone(w.data));
      this.log.push({ seq: this.seq, path: w.path });
    }
    return this.seq;
  }

  async changes(since: number | null): Promise<{ seq: number; paths: string[] | null }> {
    if (since === null) return { seq: this.seq, paths: null };
    return { seq: this.seq, paths: this.log.filter((e) => e.seq > since).map((e) => e.path) };
  }

  clear(): void {
    this.docs.clear();
  }
}

export { Rules, Timestamp };
export type { Auth };
