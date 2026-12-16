import { mutation, query } from "spacepress";
import { HttpError } from "spacepress/server";
import { isMemberEmail, sha256 } from "./lib/session";
import { nextSeq } from "./lib/store";

// Database access for the store Worker (sp/app/api/store/route.ts), which
// runs Cadence's firestore.rules before every read and write. These actions
// do no access checks of their own, so each one requires the shared secret
// CADENCE_INTERNAL_KEY (a Space variable) that only the Worker knows.

function requireKey(key: string): void {
  const want = process.env.CADENCE_INTERNAL_KEY || "";
  if (want.length < 16 || key !== want) throw new HttpError(403, "forbidden", "Not allowed.");
}

/** The signed-in member for a session cookie value, or null. */
export const storeSession = query({ access: "anyone" }, async ({ db }, input: { key: string; token: string }) => {
  requireKey(input.key);
  if (!input.token) return { member: null };
  const rows = await db.system.sessions.list({ where: { tokenHash: sha256(input.token) }, limit: 1 });
  const row = rows[0];
  if (!row) return { member: null };
  if (row.expires < Date.now()) return { member: null };
  const email = row.email;
  // Same check as isAllowedEmail in lib/session.ts (a query gets a read-only db).
  if (!isMemberEmail(email)) {
    const lists = await db.system.docs.list({ where: { path: "whitelist/" + email.toLowerCase() }, limit: 1 });
    const wl = lists[0];
    if (!wl || wl.deleted) return { member: null };
    const data = JSON.parse(wl.data) as { active?: boolean };
    if (data.active !== true) return { member: null };
  }
  return { member: { uid: row.uid, email: email, name: row.name } };
});

/** One document as JSON text ("" when missing). */
export const storeGet = query({ access: "anyone" }, async ({ db }, input: { key: string; path: string }) => {
  requireKey(input.key);
  const rows = await db.system.docs.list({ where: { path: input.path }, limit: 1 });
  const row = rows[0];
  return { data: row && !row.deleted ? row.data : "" };
});

/** Every live document in a collection. */
export const storeList = query({ access: "anyone" }, async ({ db }, input: { key: string; parent: string }) => {
  requireKey(input.key);
  const rows = await db.system.docs.list({ where: { parent: input.parent, deleted: false }, limit: 5000 });
  return { docs: rows.map((r) => ({ path: r.path, data: r.data })) };
});

/** Apply checked writes in one transaction. data "" deletes. */
export const storeCommit = mutation(
  { access: "anyone" },
  async ({ db }, input: { key: string; writes: { path: string; data: string }[] }) => {
    requireKey(input.key);
    const seq = await nextSeq(db);
    for (const w of input.writes) {
      const rows = await db.system.docs.list({ where: { path: w.path }, limit: 1 });
      const row = rows[0];
      const gone = w.data === "";
      const parent = w.path.split("/").slice(0, -1).join("/");
      if (row) await db.system.docs.update(row.id, { data: gone ? "{}" : w.data, seq: seq, deleted: gone });
      else if (!gone) await db.system.docs.create({ path: w.path, parent: parent, data: w.data, seq: seq, deleted: false });
    }
    return { seq: seq };
  },
);

/** Paths written after `since`; null paths = too many, refresh everything. */
export const storeChanges = query({ access: "anyone" }, async ({ db }, input: { key: string; since: number }) => {
  requireKey(input.key);
  const counters = await db.system.counters.list({ where: { name: "seq" }, limit: 1 });
  const counter = counters[0];
  const seq = counter ? counter.value : 0;
  const since = input.since;
  if (since < 0) return { seq: seq, paths: null, full: true };
  if (since >= seq) return { seq: seq, paths: [], full: false };
  if (seq - since > 200) return { seq: seq, paths: null, full: true };
  const rows = await db.system.docs.list({ orderBy: { seq: "desc" }, limit: 500 });
  if (rows.length >= 500) return { seq: seq, paths: null, full: true };
  return { seq: seq, paths: rows.filter((r) => r.seq > since).map((r) => r.path), full: false };
});
