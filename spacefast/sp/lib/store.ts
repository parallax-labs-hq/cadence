import type { RouteCtx } from "spacepress/server";
import type { Member } from "./session";

// Shared helpers for the document store (docs table + global change counter).

export async function nextSeq(db: RouteCtx["db"]): Promise<number> {
  const rows = await db.system.counters.list({ where: { name: "seq" }, limit: 1 });
  const row = rows[0];
  if (!row) {
    await db.system.counters.create({ name: "seq", value: 1 });
    return 1;
  }
  const value = row.value + 1;
  await db.system.counters.update(row.id, { value: value });
  return value;
}

async function docExists(db: RouteCtx["db"], path: string): Promise<boolean> {
  const rows = await db.system.docs.list({ where: { path: path }, limit: 1 });
  const row = rows[0];
  return row ? !row.deleted : false;
}

async function putDoc(db: RouteCtx["db"], path: string, data: string, seq: number): Promise<void> {
  const rows = await db.system.docs.list({ where: { path: path }, limit: 1 });
  const row = rows[0];
  const parent = path.split("/").slice(0, -1).join("/");
  if (row) await db.system.docs.update(row.id, { data: data, seq: seq, deleted: false });
  else await db.system.docs.create({ path: path, parent: parent, data: data, seq: seq, deleted: false });
}

/**
 * Stand-in for the Firebase build's bootstrap admin: the Space variable
 * CADENCE_ADMIN_EMAIL gets an admins/{uid} record, and every allowed member
 * gets an active whitelist entry, so the app's own access checks pass.
 */
export async function ensureAccessDocs(db: RouteCtx["db"], member: Member): Promise<void> {
  const admin = (process.env.CADENCE_ADMIN_EMAIL || "").trim().toLowerCase();
  const isAdmin = admin.length > 0 && member.email === admin;
  const adminPath = "admins/" + member.uid;
  const listPath = "whitelist/" + member.email;
  const needAdmin = isAdmin && !(await docExists(db, adminPath));
  const needList = !(await docExists(db, listPath));
  if (!needAdmin && !needList) return;
  const seq = await nextSeq(db);
  const now = { __ts: Date.now() };
  if (needAdmin) {
    await putDoc(db, adminPath, JSON.stringify({ uid: member.uid, displayName: member.name, addedBy: member.uid, createdAt: now, updatedAt: now }), seq);
  }
  if (needList) {
    await putDoc(
      db,
      listPath,
      JSON.stringify({ email: member.email, label: member.name, active: true, canCreateBoards: true, addedBy: "system", createdAt: now, updatedAt: now }),
      seq,
    );
  }
}
