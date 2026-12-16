// Spacefast build only: stands in for 'firebase/firestore'.
//
// Implements the part of the Firestore SDK that Cadence uses (see
// docs/spacefast-port.md) on top of the Space's /api/docs route. Reads and
// writes go to the server, which checks access on every call. Live listeners
// (onSnapshot) share one poll that asks the server which documents changed
// since the last change number it saw.
import { BackendError, call, notifyLocalWrite, onLocalWrite } from './api';

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

export class Timestamp {
  readonly seconds: number;
  readonly nanoseconds: number;

  constructor(seconds: number, nanoseconds: number) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }

  static fromMillis(ms: number): Timestamp {
    const seconds = Math.floor(ms / 1000);
    return new Timestamp(seconds, Math.round((ms - seconds * 1000) * 1e6));
  }

  static fromDate(date: Date): Timestamp {
    return Timestamp.fromMillis(date.getTime());
  }

  static now(): Timestamp {
    return Timestamp.fromMillis(Date.now());
  }

  toMillis(): number {
    return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6);
  }

  toDate(): Date {
    return new Date(this.toMillis());
  }

  isEqual(other: Timestamp): boolean {
    return other instanceof Timestamp && other.toMillis() === this.toMillis();
  }

  valueOf(): string {
    return String(this.toMillis()).padStart(16, '0');
  }

  toJSON(): { seconds: number; nanoseconds: number } {
    return { seconds: this.seconds, nanoseconds: this.nanoseconds };
  }
}

const SERVER_TIMESTAMP = { __sv: 'ts' } as const;

export function serverTimestamp(): unknown {
  return SERVER_TIMESTAMP;
}

function encode(value: unknown): unknown {
  if (value === SERVER_TIMESTAMP) return { __sv: 'ts' };
  if (value instanceof Timestamp) return { __ts: value.toMillis() };
  if (value instanceof Date) return { __ts: value.getTime() };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([k, v]) => {
      if (v !== undefined) out[k] = encode(v);
    });
    return out;
  }
  return value;
}

function decode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.__ts === 'number' && Object.keys(obj).length === 1) {
      return Timestamp.fromMillis(obj.__ts);
    }
    const out: Record<string, unknown> = {};
    Object.entries(obj).forEach(([k, v]) => {
      out[k] = decode(v);
    });
    return out;
  }
  return value;
}

// ---------------------------------------------------------------------------
// References and queries
// ---------------------------------------------------------------------------

type CallFn = <T>(route: string, op: string, body?: unknown) => Promise<T>;

export interface Firestore {
  readonly type: 'firestore';
  /** Transport override (the local rules tests use one per signed-in user). */
  readonly _call?: CallFn;
}

const FIRESTORE: Firestore = { type: 'firestore' };

function callFor(db: Firestore): CallFn {
  return db._call || call;
}

export function getFirestore(..._args: unknown[]): Firestore {
  return FIRESTORE;
}

function joinPath(base: string, segments: string[]): string {
  const parts = [base, ...segments].filter((s) => s !== '').join('/').split('/');
  parts.forEach((p) => {
    if (!p) throw new Error('Invalid document path: empty segment.');
  });
  return parts.join('/');
}

function randomId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export class DocumentReference {
  readonly type = 'document';
  readonly path: string;
  readonly id: string;
  readonly firestore: Firestore;

  constructor(path: string, firestore: Firestore = FIRESTORE) {
    this.path = path;
    this.id = path.split('/').pop() || '';
    this.firestore = firestore;
  }

  get parent(): CollectionReference {
    return new CollectionReference(this.path.split('/').slice(0, -1).join('/'), this.firestore);
  }
}

type Filter = [string, '==' | 'in' | '!=' | '<' | '<=' | '>' | '>=' | 'array-contains', unknown];
type Order = [string, 'asc' | 'desc'];

export class Query {
  readonly type: 'query' | 'collection' = 'query';
  readonly path: string;
  readonly filters: Filter[];
  readonly orders: Order[];
  readonly max: number | null;
  readonly firestore: Firestore;

  constructor(path: string, filters: Filter[] = [], orders: Order[] = [], max: number | null = null, firestore: Firestore = FIRESTORE) {
    this.path = path;
    this.filters = filters;
    this.orders = orders;
    this.max = max;
    this.firestore = firestore;
  }
}

export class CollectionReference extends Query {
  readonly type = 'collection';
  readonly id: string;

  constructor(path: string, firestore: Firestore = FIRESTORE) {
    super(path, [], [], null, firestore);
    this.id = path.split('/').pop() || '';
  }
}

type Base = Firestore | DocumentReference | CollectionReference;

function basePath(base: Base): string {
  return 'path' in base ? base.path : '';
}

function baseDb(base: Base): Firestore {
  return base.type === 'firestore' ? base : base.firestore;
}

export function doc(base: Base, ...segments: string[]): DocumentReference {
  if (base instanceof CollectionReference && segments.length === 0) {
    return new DocumentReference(joinPath(base.path, [randomId()]), base.firestore);
  }
  const path = joinPath(basePath(base), segments);
  if (path.split('/').length % 2 !== 0) throw new Error(`Invalid document reference: ${path}`);
  return new DocumentReference(path, baseDb(base));
}

export function collection(base: Base, ...segments: string[]): CollectionReference {
  const path = joinPath(basePath(base), segments);
  if (path.split('/').length % 2 !== 1) throw new Error(`Invalid collection reference: ${path}`);
  return new CollectionReference(path, baseDb(base));
}

interface Constraint {
  apply(q: Query): Query;
}

export function where(field: string, op: Filter[1], value: unknown): Constraint {
  return { apply: (q) => new Query(q.path, [...q.filters, [field, op, encode(value)]], q.orders, q.max, q.firestore) };
}

export function orderBy(field: string, dir: 'asc' | 'desc' = 'asc'): Constraint {
  return { apply: (q) => new Query(q.path, q.filters, [...q.orders, [field, dir]], q.max, q.firestore) };
}

export function limit(n: number): Constraint {
  return { apply: (q) => new Query(q.path, q.filters, q.orders, n, q.firestore) };
}

export function query(q: Query, ...constraints: Constraint[]): Query {
  return constraints.reduce((acc, c) => c.apply(acc), new Query(q.path, q.filters, q.orders, q.max, q.firestore));
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export class DocumentSnapshot {
  readonly id: string;
  readonly ref: DocumentReference;
  private readonly raw: Record<string, unknown> | null;
  readonly metadata = { hasPendingWrites: false, fromCache: false };

  constructor(path: string, raw: Record<string, unknown> | null, firestore: Firestore = FIRESTORE) {
    this.ref = new DocumentReference(path, firestore);
    this.id = this.ref.id;
    this.raw = raw;
  }

  exists(): this is QueryDocumentSnapshot {
    return this.raw !== null;
  }

  data(): Record<string, any> | undefined {
    return this.raw === null ? undefined : (decode(this.raw) as Record<string, any>);
  }

  get(field: string): unknown {
    const data = this.data();
    return field.split('.').reduce<unknown>((acc, key) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined), data);
  }
}

export class QueryDocumentSnapshot extends DocumentSnapshot {
  data(): Record<string, any> {
    return super.data() || {};
  }
}

export class QuerySnapshot {
  readonly docs: QueryDocumentSnapshot[];
  readonly metadata = { hasPendingWrites: false, fromCache: false };

  constructor(docs: QueryDocumentSnapshot[]) {
    this.docs = docs;
  }

  get size(): number {
    return this.docs.length;
  }

  get empty(): boolean {
    return this.docs.length === 0;
  }

  forEach(fn: (d: QueryDocumentSnapshot) => void): void {
    this.docs.forEach(fn);
  }
}

interface WireDoc {
  path: string;
  data: Record<string, unknown>;
}

// Reads from the app's own store that start within a few milliseconds of
// each other (opening a board starts about twenty listeners at once) go to
// the server as one batch: one sign-in check and one round trip instead of
// twenty. Each read still runs its own rules check on the server.
type BatchItem = { get: string } | { list: { collection: string; where: Filter[]; orderBy: Order[]; limit: number | null } };
type BatchResult = { doc?: WireDoc | null; docs?: WireDoc[]; error?: string; code?: string };
const BATCH_MAX = 30;
const BATCH_WAIT_MS = 8;
let batchQueue: { item: BatchItem; resolve: (r: BatchResult) => void; reject: (e: unknown) => void }[] = [];
let batchTimer: ReturnType<typeof setTimeout> | null = null;

function batchRead(item: BatchItem): Promise<BatchResult> {
  return new Promise((resolve, reject) => {
    batchQueue.push({ item, resolve, reject });
    if (batchQueue.length >= BATCH_MAX) flushBatch();
    else if (!batchTimer) batchTimer = setTimeout(flushBatch, BATCH_WAIT_MS);
  });
}

function flushBatch(): void {
  if (batchTimer) clearTimeout(batchTimer);
  batchTimer = null;
  const queued = batchQueue;
  batchQueue = [];
  for (let i = 0; i < queued.length; i += BATCH_MAX) {
    const part = queued.slice(i, i + BATCH_MAX);
    call<{ results: BatchResult[] }>('store', 'batch', { items: part.map((q) => q.item) }).then(
      (res) => part.forEach((q, j) => q.resolve(res.results[j] || { error: 'No answer.', code: 'internal' })),
      (err) => part.forEach((q) => q.reject(err))
    );
  }
}

function batchError(r: BatchResult): BackendError {
  return new BackendError(r.code || 'internal', r.error || 'Request failed.');
}

async function fetchDocRaw(ref: DocumentReference): Promise<Raw | null> {
  let doc: WireDoc | null;
  if (ref.firestore._call) {
    doc = (await ref.firestore._call<{ doc: WireDoc | null }>('store', 'get', { path: ref.path })).doc;
  } else {
    const r = await batchRead({ get: ref.path });
    if (r.error) throw batchError(r);
    doc = r.doc ?? null;
  }
  const raw = doc ? doc.data : null;
  if (!ref.firestore._call) known.set(ref.path, raw);
  return raw;
}

async function fetchQueryRaw(q: Query): Promise<WireDoc[]> {
  const spec = { collection: q.path, where: q.filters, orderBy: q.orders, limit: q.max };
  let docs: WireDoc[];
  if (q.firestore._call) {
    docs = (await q.firestore._call<{ docs: WireDoc[] }>('store', 'list', spec)).docs;
  } else {
    const r = await batchRead({ list: spec });
    if (r.error) throw batchError(r);
    docs = r.docs || [];
  }
  if (!q.firestore._call) docs.forEach((d) => known.set(d.path, d.data));
  return docs;
}

function docSnapshot(ref: DocumentReference, raw: Raw | null): DocumentSnapshot {
  return new DocumentSnapshot(ref.path, raw, ref.firestore);
}

function querySnapshot(q: Query, docs: WireDoc[]): QuerySnapshot {
  return new QuerySnapshot(docs.map((d) => new QueryDocumentSnapshot(d.path, d.data, q.firestore)));
}

async function fetchDoc(ref: DocumentReference): Promise<DocumentSnapshot> {
  const since = tick;
  const raw = await fetchDocRaw(ref);
  return docSnapshot(ref, ref.firestore._call ? raw : overlay(ref.path, raw, since));
}

async function fetchQuery(q: Query): Promise<QuerySnapshot> {
  const since = tick;
  const docs = await fetchQueryRaw(q);
  return querySnapshot(q, q.firestore._call ? docs : overlayQuery(q, docs, since));
}

export function getDoc(ref: DocumentReference): Promise<DocumentSnapshot> {
  return fetchDoc(ref);
}

export const getDocFromServer = getDoc;

export function getDocs(q: Query): Promise<QuerySnapshot> {
  return fetchQuery(q);
}

export const getDocsFromServer = getDocs;

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

type Write =
  | { type: 'set'; path: string; data: unknown; merge?: boolean }
  | { type: 'update'; path: string; data: unknown }
  | { type: 'delete'; path: string };

// Local writes show up in open listeners right away, the way the Firebase SDK
// does it (latency compensation): each batch waits in `pending` while the
// server saves it, and every snapshot is shown with the pending batches laid
// over the last server data. If the server refuses a batch, it is dropped and
// the listeners go back to the server's data.
// A saved batch stays in the overlay until every reader has fetched after the
// save finished: a fetch that started earlier can still return the old data,
// which would make a moved card jump back for a moment.
interface PendingBatch {
  writes: Write[];
  /** Tick when the server confirmed the save; null while saving. */
  savedTick: number | null;
  savedAt: number;
}
const pending: PendingBatch[] = [];
let tick = 0;
const SETTLE_MS = 15000;

function nextTick(): number {
  tick += 1;
  return tick;
}
// Latest server data seen for each document, so an update to a document that
// a query has not returned yet (it is moving into that query) can be shown.
const known = new Map<string, Raw | null>();

async function commit(db: Firestore, writes: Write[]): Promise<void> {
  if (writes.length === 0) return;
  const batch: PendingBatch = { writes, savedTick: null, savedAt: 0 };
  // Only the app's own store gets the local preview; test transports do not.
  const preview = !db._call;
  if (preview) {
    prunePending();
    pending.push(batch);
    refreshLocal();
  }
  try {
    await callFor(db)('store', 'write', { writes });
  } catch (err) {
    if (preview) {
      dropPending(batch);
      refreshLocal();
    }
    throw err;
  }
  if (preview) {
    batch.savedTick = nextTick();
    batch.savedAt = Date.now();
  }
  notifyLocalWrite();
}

function dropPending(batch: PendingBatch): void {
  const i = pending.indexOf(batch);
  if (i >= 0) pending.splice(i, 1);
}

function prunePending(): void {
  const cutoff = Date.now() - SETTLE_MS;
  for (let i = pending.length - 1; i >= 0; i--) {
    const b = pending[i];
    if (b.savedTick !== null && b.savedAt < cutoff) pending.splice(i, 1);
  }
}

/** Batches that data fetched at `since` may not include yet. */
function batchesFor(since: number): Write[][] {
  return pending.filter((b) => b.savedTick === null || b.savedTick > since).map((b) => b.writes);
}

type Raw = Record<string, unknown>;

function resolveSentinels(value: unknown, now: number): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveSentinels(v, now));
  if (value && typeof value === 'object') {
    const obj = value as Raw;
    if (obj.__sv === 'ts' && Object.keys(obj).length === 1) return { __ts: now };
    const out: Raw = {};
    Object.entries(obj).forEach(([k, v]) => {
      out[k] = resolveSentinels(v, now);
    });
    return out;
  }
  return value;
}

function isPlain(v: unknown): v is Raw {
  return !!v && typeof v === 'object' && !Array.isArray(v) && !('__ts' in (v as Raw));
}

function deepMerge(base: Raw, patch: Raw): Raw {
  const out: Raw = { ...base };
  Object.entries(patch).forEach(([k, v]) => {
    out[k] = isPlain(v) && isPlain(out[k]) ? deepMerge(out[k] as Raw, v) : v;
  });
  return out;
}

function applyUpdate(base: Raw, patch: Raw): Raw {
  const out: Raw = JSON.parse(JSON.stringify(base));
  Object.entries(patch).forEach(([key, v]) => {
    const parts = key.split('.');
    let cur = out;
    parts.slice(0, -1).forEach((part) => {
      if (!isPlain(cur[part])) cur[part] = {};
      cur = cur[part] as Raw;
    });
    cur[parts[parts.length - 1]] = v;
  });
  return out;
}

/** A document's data with the pending local writes laid over it. */
function overlay(path: string, raw: Raw | null, since: number): Raw | null {
  const now = Date.now();
  let cur = raw;
  batchesFor(since).forEach((batch) =>
    batch.forEach((w) => {
      if (w.path !== path) return;
      const data = resolveSentinels((w as { data?: unknown }).data, now) as Raw;
      if (w.type === 'delete') cur = null;
      else if (w.type === 'set') cur = w.merge && cur ? deepMerge(cur, data) : w.merge ? deepMerge({}, data) : data;
      else if (cur) cur = applyUpdate(cur, data);
    })
  );
  return cur;
}

function fieldOf(data: Raw, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Raw)[k] : undefined), data);
}

function plainValue(v: unknown): unknown {
  return v && typeof v === 'object' && '__ts' in (v as Raw) ? (v as Raw).__ts : v;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(plainValue(a)) === JSON.stringify(plainValue(b));
}

function compare(a: unknown, b: unknown): number {
  const x = plainValue(a) as number | string | boolean;
  const y = plainValue(b) as number | string | boolean;
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

function matchesFilter(data: Raw, [f, op, v]: Filter): boolean {
  const value = fieldOf(data, f);
  switch (op) {
    case '==':
      return same(value, v);
    case '!=':
      return value !== undefined && !same(value, v);
    case 'in':
      return Array.isArray(v) && v.some((x) => same(value, x));
    case 'array-contains':
      return Array.isArray(value) && value.some((x) => same(x, v));
    case '<':
      return value !== undefined && compare(value, v) < 0;
    case '<=':
      return value !== undefined && compare(value, v) <= 0;
    case '>':
      return value !== undefined && compare(value, v) > 0;
    case '>=':
      return value !== undefined && compare(value, v) >= 0;
    default:
      return true;
  }
}

/** Server query results with pending local writes applied, re-filtered and re-sorted. */
function overlayQuery(q: Query, docs: WireDoc[], since: number): WireDoc[] {
  const batches = batchesFor(since);
  if (batches.length === 0) return docs;
  const byPath = new Map<string, Raw | null>();
  docs.forEach((d) => byPath.set(d.path, d.data));
  batches.forEach((batch) =>
    batch.forEach((w) => {
      if (w.path.split('/').slice(0, -1).join('/') === q.path && !byPath.has(w.path)) byPath.set(w.path, known.get(w.path) ?? null);
    })
  );
  let rows: WireDoc[] = [];
  byPath.forEach((raw, path) => {
    const data = overlay(path, raw, since);
    if (data && q.filters.every((f) => matchesFilter(data, f))) rows.push({ path, data });
  });
  if (q.orders.length) {
    rows = rows.filter((r) => q.orders.every(([f]) => fieldOf(r.data, f) !== undefined));
    rows.sort((a, b) => {
      for (const [f, dir] of q.orders) {
        const c = compare(fieldOf(a.data, f), fieldOf(b.data, f));
        if (c !== 0) return dir === 'desc' ? -c : c;
      }
      return a.path < b.path ? -1 : 1;
    });
  } else rows.sort((a, b) => (a.path < b.path ? -1 : 1));
  return q.max !== null ? rows.slice(0, q.max) : rows;
}

function refreshLocal(): void {
  listeners.forEach((l) => l.showLocal());
}

export function setDoc(ref: DocumentReference, data: Record<string, unknown>, options?: { merge?: boolean }): Promise<void> {
  return commit(ref.firestore, [{ type: 'set', path: ref.path, data: encode(data), merge: !!options?.merge }]);
}

export function updateDoc(ref: DocumentReference, data: Record<string, unknown>): Promise<void> {
  return commit(ref.firestore, [{ type: 'update', path: ref.path, data: encode(data) }]);
}

export function deleteDoc(ref: DocumentReference): Promise<void> {
  return commit(ref.firestore, [{ type: 'delete', path: ref.path }]);
}

export async function addDoc(ref: CollectionReference, data: Record<string, unknown>): Promise<DocumentReference> {
  const created = doc(ref);
  await setDoc(created, data);
  return created;
}

export class WriteBatch {
  private writes: Write[] = [];
  private done = false;
  private readonly db: Firestore;

  constructor(db: Firestore = FIRESTORE) {
    this.db = db;
  }

  set(ref: DocumentReference, data: Record<string, unknown>, options?: { merge?: boolean }): WriteBatch {
    this.writes.push({ type: 'set', path: ref.path, data: encode(data), merge: !!options?.merge });
    return this;
  }

  update(ref: DocumentReference, data: Record<string, unknown>): WriteBatch {
    this.writes.push({ type: 'update', path: ref.path, data: encode(data) });
    return this;
  }

  delete(ref: DocumentReference): WriteBatch {
    this.writes.push({ type: 'delete', path: ref.path });
    return this;
  }

  commit(): Promise<void> {
    if (this.done) return Promise.reject(new Error('A write batch can only be committed once.'));
    this.done = true;
    return commit(this.db, this.writes);
  }
}

export function writeBatch(db?: Firestore): WriteBatch {
  return new WriteBatch(db);
}

// ---------------------------------------------------------------------------
// Live listeners (shared poll)
// ---------------------------------------------------------------------------

export type Unsubscribe = () => void;

// Last server answer for each listened-to document or query, kept for this
// page only (never saved to the device). Reopening a board shows it at once
// while the fresh read runs, instead of an empty board.
const lastAnswer = new Map<string, { raw: Raw | null } | { docs: WireDoc[] }>();
const LAST_ANSWER_MAX = 400;

function answerKey(target: DocumentReference | Query): string {
  return target instanceof DocumentReference
    ? 'd:' + target.path
    : 'q:' + JSON.stringify([target.path, target.filters, target.orders, target.max]);
}

function rememberAnswer(key: string, value: { raw: Raw | null } | { docs: WireDoc[] }): void {
  lastAnswer.delete(key);
  lastAnswer.set(key, value);
  if (lastAnswer.size > LAST_ANSWER_MAX) {
    const oldest = lastAnswer.keys().next().value;
    if (oldest !== undefined) lastAnswer.delete(oldest);
  }
}

/** Forget remembered answers (sign-out). */
export function clearSnapshotCache(): void {
  lastAnswer.clear();
}

interface Listener {
  target: DocumentReference | Query;
  deliver: () => Promise<void>;
  /** Re-show the last server data with the pending local writes on top. */
  showLocal: () => void;
}

const listeners = new Set<Listener>();
let lastSeq: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let polling = false;

const POLL_VISIBLE_MS = 2000;
const POLL_HIDDEN_MS = 15000;
// Pause between long polls while the page is visible.
const POLL_AFTER_WAIT_MS = 100;

// The change feed lists SHA-256 hashes of each changed document's path and of
// its collection's path, so it never shows ids or emails.
const hashCache = new Map<string, Promise<string>>();

function pathHash(path: string): Promise<string> {
  let h = hashCache.get(path);
  if (!h) {
    h = crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(path))
      .then((buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32));
    hashCache.set(path, h);
  }
  return h;
}

function isHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function schedule(delay?: number): void {
  if (timer) clearTimeout(timer);
  if (listeners.size === 0) {
    timer = null;
    return;
  }
  timer = setTimeout(poll, delay ?? (isHidden() ? POLL_HIDDEN_MS : POLL_VISIBLE_MS));
}

async function poll(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    // While the page is visible the server holds the check open until
    // something changes (long poll), so the next check can start right away.
    const wait = lastSeq !== null && !isHidden();
    const res = await call<{ seq: number; changed: string[] | null }>('store', 'changes', { since: lastSeq, wait });
    const first = lastSeq === null;
    lastSeq = res.seq;
    if (!first) {
      const changed = res.changed === null ? null : new Set(res.changed);
      const all = Array.from(listeners);
      const hashes = await Promise.all(all.map((l) => pathHash(l.target.path)));
      const due = all.filter((_l, i) => changed === null || changed.has(hashes[i]));
      await Promise.all(due.map((l) => l.deliver()));
    }
    polling = false;
    schedule(isHidden() ? undefined : POLL_AFTER_WAIT_MS);
    return;
  } catch (err) {
    console.warn('Cadence: change check failed, retrying', err);
  }
  polling = false;
  schedule();
}

onLocalWrite(() => schedule(50));

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule(50);
  });
}

type ErrorFn = (error: Error) => void;
type Observer<S> = { next?: (snap: S) => void; error?: ErrorFn };

export function onSnapshot(target: DocumentReference, onNext: ((snap: DocumentSnapshot) => void) | Observer<DocumentSnapshot>, onError?: ErrorFn): Unsubscribe;
export function onSnapshot(target: Query, onNext: ((snap: QuerySnapshot) => void) | Observer<QuerySnapshot>, onError?: ErrorFn): Unsubscribe;
export function onSnapshot(
  target: DocumentReference | Query,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onNext: ((snap: any) => void) | Observer<any>,
  onError?: ErrorFn
): Unsubscribe {
  const next = typeof onNext === 'function' ? onNext : onNext.next || (() => undefined);
  const fail = typeof onNext === 'function' ? onError : onNext.error || onError;
  let active = true;
  let lastJson = '';

  // Last data the server sent: undefined until the first answer. A listener
  // on the app's own store starts from the remembered answer, if any.
  const key = target.firestore._call ? '' : answerKey(target);
  const remembered = key ? lastAnswer.get(key) : undefined;
  let server: ({ raw: Raw | null } | { docs: WireDoc[] }) & { since: number } | undefined = remembered
    ? { ...remembered, since: -1 }
    : undefined;

  const emit = () => {
    if (!active || server === undefined) return;
    const snap =
      'docs' in server
        ? querySnapshot(target as Query, overlayQuery(target as Query, server.docs, server.since))
        : docSnapshot(target as DocumentReference, overlay(target.path, server.raw, server.since));
    const json =
      snap instanceof QuerySnapshot
        ? JSON.stringify(snap.docs.map((d) => [d.ref.path, d.data()]))
        : JSON.stringify([snap.exists(), snap.data()]);
    if (json === lastJson) return;
    lastJson = json;
    next(snap);
  };

  const listener: Listener = {
    target,
    showLocal: emit,
    deliver: async () => {
      try {
        const since = tick;
        const fetched =
          target instanceof DocumentReference
            ? { raw: await fetchDocRaw(target), since }
            : { docs: await fetchQueryRaw(target), since };
        // An older fetch that finishes late must not replace newer data.
        if (server && server.since > since) return;
        server = fetched;
        if (key) {
          const { since: _since, ...answer } = fetched;
          rememberAnswer(key, answer as { raw: Raw | null } | { docs: WireDoc[] });
        }
        emit();
      } catch (err) {
        if (!active) return;
        const failed = (err as { code?: string }).code;
        if (key && (failed === 'permission-denied' || failed === 'unauthenticated' || failed === 'not-found')) lastAnswer.delete(key);
        // A busy or unreachable server is not a real error for a listener:
        // try again shortly instead of leaving the screen empty.
        const code = (err as { code?: string }).code;
        if (code === 'resource-exhausted' || code === 'unavailable' || code === 'internal') {
          setTimeout(() => {
            if (active) void listener.deliver();
          }, 3000);
          return;
        }
        if (fail) fail(err as Error);
        else console.error('Cadence: listener failed', err);
      }
    },
  };

  listeners.add(listener);
  if (server !== undefined) {
    // Show the remembered answer right after subscribing (callers expect the
    // first snapshot to arrive asynchronously, as with Firebase).
    queueMicrotask(emit);
  }
  void listener.deliver();
  if (lastSeq === null && !polling) schedule(0);
  else if (!timer) schedule();

  return () => {
    active = false;
    listeners.delete(listener);
  };
}
