// Run Cadence's own app code (src/lib/*.ts) offline, as one user, against a
// snapshot of the Spacefast document table, with firestore.rules enforced.
// Prints the documents that changed, so they can be written to the live
// table (spacefast docs/spacefast-port.md, "Acting as a member").
//
//   VITE_BACKEND=spacefast node spacefast/tools/offline-run.mjs <snapshot.json> <script.mjs> <out.json>
//
// snapshot.json: { "actor": {uid, email, name}, "adminEmail": "...", "docs": [{path, data}] }
// script.mjs:    export default async function (lib, actor) { ... }  where lib.kanban is
//                src/lib/kanbanService.ts loaded with the Spacefast stand-ins,
//                lib.load(path) loads any other app module, and
//                lib.setActor({uid, email, name}) switches the signed-in user.
// out.json:      { "changed": [{path, data|null}] }
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';

const [snapPath, scriptPath, outPath] = process.argv.slice(2);
if (!snapPath || !scriptPath || !outPath) {
  console.error('usage: offline-run.mjs <snapshot.json> <script.mjs> <out.json>');
  process.exit(2);
}
process.env.VITE_BACKEND = 'spacefast';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));

const vite = await createServer({
  root,
  configFile: path.join(root, 'vite.config.ts'),
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
});

try {
  const { Rules, Store, MemoryStorage, StoreError } = await vite.ssrLoadModule('/spacefast/engine/store.ts');
  const { RULES_TEMPLATE } = await vite.ssrLoadModule('/spacefast/engine/rules-source.ts');
  const admin = String(snap.adminEmail || 'admin@invalid.invalid').toLowerCase();
  const rulesSrc = RULES_TEMPLATE.split('__BOOTSTRAP_ADMIN_EMAIL__').join(admin)
    .split('__SCHOOL_DOMAIN_REGEX__').join('no-school-domain\\\\.invalid');
  const storage = new MemoryStorage();
  for (const d of snap.docs) storage.docs.set(d.path, d.data);
  const before = new Map([...storage.docs].map(([p, d]) => [p, JSON.stringify(d)]));
  const store = new Store(new Rules(rulesSrc), storage);
  let actor = snap.actor;
  let auth = null;
  let setCurrentUser = () => {};
  const setActor = (next) => {
    actor = next;
    auth = { uid: actor.uid, token: { sub: actor.uid, email: actor.email, email_verified: true, name: actor.name } };
    setCurrentUser();
  };
  setActor(actor);

  // Route the stand-ins' fetch calls to the local store.
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://local');
    const op = u.searchParams.get('op');
    const body = init.body ? JSON.parse(init.body) : {};
    const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    try {
      if (u.pathname === '/api/auth') {
        return reply(200, { user: { uid: actor.uid, email: actor.email, displayName: actor.name, photoURL: '' } });
      }
      if (u.pathname !== '/api/store') return reply(404, { error: 'not here' });
      if (op === 'get') return reply(200, { doc: await store.get(auth, body.path) });
      if (op === 'list') return reply(200, { docs: await store.list(auth, body.collection, body.where, body.orderBy, body.limit) });
      if (op === 'write') { await store.write(auth, body.writes); return reply(200, { ok: true }); }
      if (op === 'changes') return reply(200, await store.changes(body.since));
      return reply(400, { error: 'bad op' });
    } catch (err) {
      if (err instanceof StoreError) return reply(err.status, { error: err.message + ' (' + (body.path || body.collection || '') + ')', code: err.code });
      throw err;
    }
  };

  const auth$ = await vite.ssrLoadModule('/src/backend/spacefast/auth.ts');
  const a = auth$.getAuth();
  setCurrentUser = () => {
    a.currentUser = { uid: actor.uid, email: actor.email, emailVerified: true, displayName: actor.name, photoURL: '', isAnonymous: false, tenantId: null, providerData: [] };
  };
  setCurrentUser();
  const kanban = await vite.ssrLoadModule('/src/lib/kanbanService.ts');
  const load = (p) => vite.ssrLoadModule(p);
  const script = (await import(pathToFileURL(path.resolve(scriptPath)).href)).default;
  await script({ kanban, load, setActor }, actor);

  const changed = [];
  for (const [p, d] of storage.docs) if (before.get(p) !== JSON.stringify(d)) changed.push({ path: p, data: d });
  for (const p of before.keys()) if (!storage.docs.has(p)) changed.push({ path: p, data: null });
  fs.writeFileSync(outPath, JSON.stringify({ changed }, null, 1));
  console.log(`${changed.length} documents changed`);
} finally {
  await vite.close();
}
