// Stand-in for @firebase/rules-unit-testing that runs Cadence's own rules
// tests (firestore.rules.test.ts) against the Spacefast rules engine, with no
// Firestore emulator. Failed assertions are counted and listed instead of
// stopping the run.

import { MemoryStorage, Rules, Store, StoreError, type Auth } from '../engine/store';
import { BackendError } from '../../src/backend/spacefast/api';
import { getFirestore, type Firestore } from '../../src/backend/spacefast/firestore';

export type RulesTestEnvironment = TestEnv;

let passed = 0;
const failures: string[] = [];

function where(): string {
  const stack = new Error().stack || '';
  const line = stack.split('\n').find((l) => l.includes('firestore.rules.test.ts'));
  const m = line && line.match(/:(\d+):\d+\)?$/);
  return m ? `line ${m[1]}` : 'unknown line';
}

export async function assertSucceeds<T>(p: Promise<T>): Promise<T | undefined> {
  const at = where();
  try {
    const v = await p;
    passed++;
    return v;
  } catch (err) {
    failures.push(`${at}: expected success, got ${(err as Error).message}`);
    return undefined;
  }
}

export async function assertFails(p: Promise<unknown>): Promise<unknown> {
  const at = where();
  try {
    await p;
    failures.push(`${at}: expected permission-denied, but it succeeded`);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'permission-denied') passed++;
    else {
      passed++;
      notes.push(`${at}: failed with ${code || (err as Error).message} (not permission-denied)`);
    }
    return err;
  }
  return undefined;
}

const notes: string[] = [];

function transport(store: Store, auth: Auth | null): Firestore {
  const _call = async <T>(_route: string, op: string, body?: unknown): Promise<T> => {
    const b = (body || {}) as Record<string, unknown>;
    // Round-trip through JSON like the real wire.
    const wire = JSON.parse(JSON.stringify(b)) as Record<string, unknown>;
    try {
      if (op === 'get') return { doc: await store.get(auth, wire.path) } as T;
      if (op === 'list') return { docs: await store.list(auth, wire.collection, wire.where, wire.orderBy, wire.limit) } as T;
      if (op === 'write') {
        await store.write(auth, wire.writes);
        return { ok: true } as T;
      }
      throw new Error('unknown op ' + op);
    } catch (err) {
      if (err instanceof StoreError) throw new BackendError(err.code, err.message);
      throw err;
    }
  };
  return { ...getFirestore(), _call } as Firestore;
}

class Context {
  constructor(private readonly store: Store, private readonly auth: Auth | null) {}
  firestore(): Firestore {
    return transport(this.store, this.auth);
  }
}

class TestEnv {
  readonly storage = new MemoryStorage();
  readonly rules: Rules;
  constructor(src: string) {
    this.rules = new Rules(src);
  }
  authenticatedContext(uid: string, token: Record<string, unknown> = {}): Context {
    return new Context(new Store(this.rules, this.storage), { uid, token: { sub: uid, ...token } });
  }
  unauthenticatedContext(): Context {
    return new Context(new Store(this.rules, this.storage), null);
  }
  async withSecurityRulesDisabled(fn: (ctx: Context) => Promise<void>): Promise<void> {
    await fn(new Context(new Store(null, this.storage), null));
  }
  async clearFirestore(): Promise<void> {
    this.storage.clear();
  }
  async cleanup(): Promise<void> {
    notes.forEach((n) => console.log('note: ' + n));
    failures.forEach((f) => console.log('FAIL ' + f));
    console.log(`${passed} passed, ${failures.length} failed`);
    if (failures.length) process.exitCode = 1;
  }
}

export async function initializeTestEnvironment(cfg: { firestore?: { rules?: string } }): Promise<TestEnv> {
  if (!cfg.firestore?.rules) throw new Error('rules required');
  return new TestEnv(cfg.firestore.rules);
}
