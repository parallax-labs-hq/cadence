// Spacefast build only: stands in for 'firebase/firestore'.
//
// Implements the part of the Firestore SDK that Cadence uses (see
// docs/spacefast-port.md) on top of the Space's /api/docs route. Reads and
// writes go to the server, which checks access on every call. Live listeners
// (onSnapshot) share one poll that asks the server which documents changed
// since the last change number it saw.
import { call, notifyLocalWrite, onLocalWrite } from './api';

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

export interface Firestore {
  readonly type: 'firestore';
}

const FIRESTORE: Firestore = { type: 'firestore' };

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

  constructor(path: string) {
    this.path = path;
    this.id = path.split('/').pop() || '';
  }

  get parent(): CollectionReference {
    return new CollectionReference(this.path.split('/').slice(0, -1).join('/'));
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

  constructor(path: string, filters: Filter[] = [], orders: Order[] = [], max: number | null = null) {
    this.path = path;
    this.filters = filters;
    this.orders = orders;
    this.max = max;
  }
}

export class CollectionReference extends Query {
  readonly type = 'collection';
  readonly id: string;

  constructor(path: string) {
    super(path);
    this.id = path.split('/').pop() || '';
  }
}

type Base = Firestore | DocumentReference | CollectionReference;

function basePath(base: Base): string {
  return 'path' in base ? base.path : '';
}

export function doc(base: Base, ...segments: string[]): DocumentReference {
  if (base instanceof CollectionReference && segments.length === 0) {
    return new DocumentReference(joinPath(base.path, [randomId()]));
  }
  const path = joinPath(basePath(base), segments);
  if (path.split('/').length % 2 !== 0) throw new Error(`Invalid document reference: ${path}`);
  return new DocumentReference(path);
}

export function collection(base: Base, ...segments: string[]): CollectionReference {
  const path = joinPath(basePath(base), segments);
  if (path.split('/').length % 2 !== 1) throw new Error(`Invalid collection reference: ${path}`);
  return new CollectionReference(path);
}

interface Constraint {
  apply(q: Query): Query;
}

export function where(field: string, op: Filter[1], value: unknown): Constraint {
  return { apply: (q) => new Query(q.path, [...q.filters, [field, op, encode(value)]], q.orders, q.max) };
}

export function orderBy(field: string, dir: 'asc' | 'desc' = 'asc'): Constraint {
  return { apply: (q) => new Query(q.path, q.filters, [...q.orders, [field, dir]], q.max) };
}

export function limit(n: number): Constraint {
  return { apply: (q) => new Query(q.path, q.filters, q.orders, n) };
}

export function query(q: Query, ...constraints: Constraint[]): Query {
  return constraints.reduce((acc, c) => c.apply(acc), new Query(q.path, q.filters, q.orders, q.max));
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export class DocumentSnapshot {
  readonly id: string;
  readonly ref: DocumentReference;
  private readonly raw: Record<string, unknown> | null;
  readonly metadata = { hasPendingWrites: false, fromCache: false };

  constructor(path: string, raw: Record<string, unknown> | null) {
    this.ref = new DocumentReference(path);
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

async function fetchDoc(ref: DocumentReference): Promise<DocumentSnapshot> {
  const res = await call<{ doc: WireDoc | null }>('docs', 'get', { path: ref.path });
  return new DocumentSnapshot(ref.path, res.doc ? res.doc.data : null);
}

async function fetchQuery(q: Query): Promise<QuerySnapshot> {
  const res = await call<{ docs: WireDoc[] }>('docs', 'list', {
    collection: q.path,
    where: q.filters,
    orderBy: q.orders,
    limit: q.max,
  });
  return new QuerySnapshot(res.docs.map((d) => new QueryDocumentSnapshot(d.path, d.data)));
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

async function commit(writes: Write[]): Promise<void> {
  if (writes.length === 0) return;
  await call('docs', 'write', { writes });
  notifyLocalWrite();
}

export function setDoc(ref: DocumentReference, data: Record<string, unknown>, options?: { merge?: boolean }): Promise<void> {
  return commit([{ type: 'set', path: ref.path, data: encode(data), merge: !!options?.merge }]);
}

export function updateDoc(ref: DocumentReference, data: Record<string, unknown>): Promise<void> {
  return commit([{ type: 'update', path: ref.path, data: encode(data) }]);
}

export function deleteDoc(ref: DocumentReference): Promise<void> {
  return commit([{ type: 'delete', path: ref.path }]);
}

export async function addDoc(ref: CollectionReference, data: Record<string, unknown>): Promise<DocumentReference> {
  const created = doc(ref);
  await setDoc(created, data);
  return created;
}

export class WriteBatch {
  private writes: Write[] = [];
  private done = false;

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
    return commit(this.writes);
  }
}

export function writeBatch(_db?: Firestore): WriteBatch {
  return new WriteBatch();
}

// ---------------------------------------------------------------------------
// Live listeners (shared poll)
// ---------------------------------------------------------------------------

export type Unsubscribe = () => void;

interface Listener {
  target: DocumentReference | Query;
  deliver: () => Promise<void>;
}

const listeners = new Set<Listener>();
let lastSeq: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let polling = false;

const POLL_VISIBLE_MS = 2000;
const POLL_HIDDEN_MS = 15000;

function touches(target: DocumentReference | Query, changed: string): boolean {
  if (target instanceof DocumentReference) return target.path === changed;
  return changed.split('/').slice(0, -1).join('/') === target.path;
}

function schedule(delay?: number): void {
  if (timer) clearTimeout(timer);
  if (listeners.size === 0) {
    timer = null;
    return;
  }
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  timer = setTimeout(poll, delay ?? (hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS));
}

async function poll(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const res = await call<{ seq: number; paths: string[] | null }>('docs', 'changes', { since: lastSeq });
    const first = lastSeq === null;
    lastSeq = res.seq;
    if (!first) {
      const changed = res.paths;
      const due = Array.from(listeners).filter((l) => changed === null || changed.some((p) => touches(l.target, p)));
      await Promise.all(due.map((l) => l.deliver()));
    }
  } catch (err) {
    console.warn('Cadence: change check failed, retrying', err);
  } finally {
    polling = false;
    schedule();
  }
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

  const listener: Listener = {
    target,
    deliver: async () => {
      try {
        const snap = target instanceof DocumentReference ? await fetchDoc(target) : await fetchQuery(target);
        if (!active) return;
        const json =
          snap instanceof QuerySnapshot
            ? JSON.stringify(snap.docs.map((d) => [d.ref.path, d.data()]))
            : JSON.stringify([snap.exists(), snap.data()]);
        if (json === lastJson) return;
        lastJson = json;
        next(snap);
      } catch (err) {
        if (!active) return;
        if (fail) fail(err as Error);
        else console.error('Cadence: listener failed', err);
      }
    },
  };

  listeners.add(listener);
  void listener.deliver();
  if (lastSeq === null && !polling) schedule(0);
  else if (!timer) schedule();

  return () => {
    active = false;
    listeners.delete(listener);
  };
}
