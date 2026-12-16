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

/**
 * Session check plus a batch of document reads in one round trip, so a store
 * request usually needs one call before its rules run. Paths may contain
 * {uid} and {email}, filled in from the session. Missing documents come back
 * with data "".
 */
export const storeOpen = query(
  { access: "anyone" },
  async ({ db }, input: { key: string; token: string; paths: string[]; list: string; lists?: string[]; since: number }) => {
    requireKey(input.key);
    const empty: { path: string; data: string }[] = [];
    if (!input.token) return { member: null, docs: empty };
    const rows = await db.system.sessions.list({ where: { tokenHash: sha256(input.token) }, limit: 1 });
    const row = rows[0];
    if (!row) return { member: null, docs: empty };
    if (row.expires < Date.now()) return { member: null, docs: empty };
    const email = row.email.toLowerCase();
    const uid = row.uid;
    const docs: { path: string; data: string }[] = [];
    let allowed = isMemberEmail(email);
    const wanted = input.paths.slice(0, 80).map((p) => p.split("{uid}").join(uid).split("{email}").join(email));
    const listPath = "whitelist/" + email;
    if (wanted.indexOf(listPath) < 0) wanted.push(listPath);
    // Reads run side by side: one board open asks for dozens of documents.
    const found = await Promise.all(wanted.map((path) => db.system.docs.list({ where: { path: path }, limit: 1 })));
    wanted.forEach((path, i) => {
      const hit = found[i];
      const doc = hit ? hit[0] : undefined;
      const data = doc && !doc.deleted ? doc.data : "";
      docs.push({ path: path, data: data });
      if (path === listPath && data !== "") {
        const parsed = JSON.parse(data) as { active?: boolean };
        if (parsed.active === true) allowed = true;
      }
    });
    if (!allowed) return { member: null, docs: empty };
    // A list request gets its collection(s) in the same round trip. "list"
    // is one collection; "lists" (batched reads) may name several.
    const parents = (input.lists || []).slice(0, 30).filter((p) => typeof p === "string" && p !== "");
    if (input.list !== "" && parents.indexOf(input.list) < 0) parents.unshift(input.list);
    const listedRows = await Promise.all(
      parents.map((parent) => db.system.docs.list({ where: { parent: parent, deleted: false }, limit: 5000 })),
    );
    const listed: { path: string; data: string }[] = [];
    const lists: Record<string, { path: string; data: string }[]> = {};
    parents.forEach((parent, i) => {
      const got = listedRows[i] || [];
      const rowsN = got.map((r) => ({ path: r.path, data: r.data }));
      lists[parent] = rowsN;
      if (parent === input.list) for (const r of rowsN) listed.push(r);
    });
    // A change check gets its answer in the same round trip too.
    let seq = -1;
    let changed: string[] = [];
    let full = true;
    if (input.since !== -2) {
      const counters = await db.system.counters.list({ where: { name: "seq" }, limit: 1 });
      const counter = counters[0];
      seq = counter ? counter.value : 0;
      const since = input.since;
      if (since >= seq) full = false;
      else if (since >= 0 && seq - since <= 200) {
        const recent = await db.system.docs.list({ orderBy: { seq: "desc" }, limit: 500 });
        if (recent.length < 500) {
          full = false;
          changed = recent.filter((r) => r.seq > since).map((r) => r.path);
        }
      }
    }
    return { member: { uid: uid, email: email, name: row.name }, docs: docs, listed: listed, lists: lists, seq: seq, changed: changed, full: full };
  },
);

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
