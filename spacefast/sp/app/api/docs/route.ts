import type { RouteCtx, RouteRequest, RouteResponse } from "spacepress/server";
import { currentMember, json } from "../../../lib/session";

// The document store behind src/backend/spacefast/firestore.ts.
// Every request is one transaction. Access for now: only signed-in team
// members (see lib/session.ts) may read or write. The per-board rules from
// firestore.rules are ported in a later step (docs/spacefast-port.md).
export const access = "anyone";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };

const PATH_RE = /^[A-Za-z0-9_\-\/]+$/;
const MAX_WRITES = 500;

function isObj(v: Json | undefined): boolean {
  return v !== null && v !== undefined && typeof v === "object" && !Array.isArray(v);
}

function segmentsOk(path: string): boolean {
  return path.split("/").every((p) => p.length > 0);
}

function validDocPath(path: string): boolean {
  return segmentsOk(path) && path.length > 0 && path.length <= 191 && PATH_RE.test(path) && path.split("/").length % 2 === 0;
}

function validCollectionPath(path: string): boolean {
  return segmentsOk(path) && path.length > 0 && path.length <= 191 && PATH_RE.test(path) && path.split("/").length % 2 === 1;
}

function parentOf(path: string): string {
  return path.split("/").slice(0, -1).join("/");
}

/** Replaces {"__sv":"ts"} placeholders with the server time. */
function fillServerValues(value: Json, now: number): Json {
  if (Array.isArray(value)) return (value as Json[]).map((v) => fillServerValues(v, now));
  if (value !== null && typeof value === "object") {
    const obj = value as Obj;
    if (obj["__sv"] === "ts" && Object.keys(obj).length === 1) return { __ts: now };
    const out: Obj = {};
    Object.keys(obj).forEach((k) => {
      out[k] = fillServerValues(obj[k] as Json, now);
    });
    return out;
  }
  return value;
}

function deepMerge(base: Obj, patch: Obj): Obj {
  const out: Obj = {};
  Object.keys(base).forEach((k) => {
    out[k] = base[k] as Json;
  });
  Object.keys(patch).forEach((k) => {
    const next = patch[k] as Json;
    const prev = out[k] as Json;
    out[k] = isObj(next) && isObj(prev) && (next as Obj)["__ts"] === undefined ? (deepMerge(prev as Obj, next as Obj) as Json) : next;
  });
  return out;
}

/** updateDoc: top-level keys replace; "a.b" keys set a nested field. */
function applyUpdate(base: Obj, patch: Obj): Obj {
  const out = deepMerge(base, {});
  Object.keys(patch).forEach((key) => {
    const parts = key.split(".");
    if (parts.length === 1) {
      out[key] = patch[key] as Json;
      return;
    }
    const head = parts[0] || "";
    const rest: Obj = {};
    rest[parts.slice(1).join(".")] = patch[key] as Json;
    const current = out[head] as Json;
    out[head] = applyUpdate(isObj(current) ? (current as Obj) : {}, rest) as Json;
  });
  return out;
}

function fieldValue(data: Obj, field: string): Json | undefined {
  let cur: Json | undefined = data;
  field.split(".").forEach((part) => {
    cur = isObj(cur) ? (cur as Obj)[part] : undefined;
  });
  return cur;
}

function scalar(v: Json | undefined): Json | undefined {
  if (isObj(v) && typeof (v as Obj)["__ts"] === "number") return (v as Obj)["__ts"];
  return v;
}

function compare(a: Json | undefined, b: Json | undefined): number {
  const x = scalar(a);
  const y = scalar(b);
  if (x === y) return 0;
  if (x === undefined || x === null) return -1;
  if (y === undefined || y === null) return 1;
  if (typeof x === "number" && typeof y === "number") return x < y ? -1 : 1;
  return String(x) < String(y) ? -1 : 1;
}

function same(a: Json | undefined, b: Json | undefined): boolean {
  return JSON.stringify(scalar(a)) === JSON.stringify(scalar(b));
}

function matches(data: Obj, filter: Json[]): boolean {
  const field = String(filter[0]);
  const op = String(filter[1]);
  const want = filter[2];
  const have = fieldValue(data, field);
  if (op === "==") return same(have, want);
  if (op === "!=") return !same(have, want);
  if (op === "in") return Array.isArray(want) && (want as Json[]).some((w) => same(have, w));
  if (op === "array-contains") return Array.isArray(have) && (have as Json[]).some((h) => same(h, want));
  if (op === "<") return compare(have, want) < 0;
  if (op === "<=") return compare(have, want) <= 0;
  if (op === ">") return compare(have, want) > 0;
  if (op === ">=") return compare(have, want) >= 0;
  return false;
}

async function nextSeq(db: RouteCtx["db"]): Promise<number> {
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

async function currentSeq(db: RouteCtx["db"]): Promise<number> {
  const rows = await db.system.counters.list({ where: { name: "seq" }, limit: 1 });
  const row = rows[0];
  return row ? row.value : 0;
}

function parseBody(request: RouteRequest): Obj {
  try {
    const parsed = JSON.parse(request.body || "{}") as Json;
    return isObj(parsed) ? (parsed as Obj) : {};
  } catch (_e) {
    return {};
  }
}

export async function POST(request: RouteRequest, { db }: RouteCtx): Promise<RouteResponse> {
  const member = await currentMember(request, db);
  if (!member) return json(401, { error: "Please sign in again.", code: "unauthenticated" });
  const op = request.query.get("op") || "";
  const body = parseBody(request);

  if (op === "get") {
    const path = String(body["path"] || "");
    if (!validDocPath(path)) return json(400, { error: "Bad document path." });
    const rows = await db.system.docs.list({ where: { path: path }, limit: 1 });
    const row = rows[0];
    if (!row || row.deleted) return json(200, { doc: null });
    return json(200, { doc: { path: row.path, data: JSON.parse(row.data) as Json } });
  }

  if (op === "list") {
    const collection = String(body["collection"] || "");
    if (!validCollectionPath(collection)) return json(400, { error: "Bad collection path." });
    const rows = await db.system.docs.list({ where: { parent: collection, deleted: false }, limit: 5000 });
    const filters = Array.isArray(body["where"]) ? (body["where"] as Json[]) : [];
    const orders = Array.isArray(body["orderBy"]) ? (body["orderBy"] as Json[]) : [];
    const max = typeof body["limit"] === "number" ? (body["limit"] as number) : 0;
    let items = rows.map((r) => ({ path: r.path, data: JSON.parse(r.data) as Obj }));
    items = items.filter((it) => filters.every((f) => Array.isArray(f) && matches(it.data, f as Json[])));
    if (orders.length > 0) {
      items.sort((a, b) => {
        let result = 0;
        orders.forEach((o) => {
          if (result !== 0 || !Array.isArray(o)) return;
          const pair = o as Json[];
          const c = compare(fieldValue(a.data, String(pair[0])), fieldValue(b.data, String(pair[0])));
          result = pair[1] === "desc" ? -c : c;
        });
        return result;
      });
    } else {
      items.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    }
    if (max > 0) items = items.slice(0, max);
    return json(200, { docs: items });
  }

  if (op === "write") {
    const writes = Array.isArray(body["writes"]) ? (body["writes"] as Json[]) : [];
    if (writes.length === 0) return json(200, { ok: true, seq: await currentSeq(db) });
    if (writes.length > MAX_WRITES) return json(400, { error: "Too many changes in one save." });
    const seq = await nextSeq(db);
    const now = Date.now();
    for (const w of writes) {
      if (!isObj(w)) return json(400, { error: "Bad change." });
      const write = w as Obj;
      const type = String(write["type"] || "");
      const path = String(write["path"] || "");
      if (!validDocPath(path)) return json(400, { error: "Bad document path." });
      const rows = await db.system.docs.list({ where: { path: path }, limit: 1 });
      const row = rows[0];
      const existing: Obj | null = row && !row.deleted ? (JSON.parse(row.data) as Obj) : null;
      let next: Obj | null = null;
      if (type === "set") {
        const raw = write["data"];
        const data = fillServerValues(isObj(raw) ? (raw as Json) : ({} as Json), now);
        if (!isObj(data)) return json(400, { error: "Bad document data." });
        next = write["merge"] === true && existing ? deepMerge(existing, data as Obj) : (data as Obj);
      } else if (type === "update") {
        if (!existing) return json(404, { error: "No document to update: " + path, code: "not-found" });
        const raw = write["data"];
        const data = fillServerValues(isObj(raw) ? (raw as Json) : ({} as Json), now);
        if (!isObj(data)) return json(400, { error: "Bad document data." });
        next = applyUpdate(existing, data as Obj);
      } else if (type !== "delete") {
        return json(400, { error: "Unknown change type." });
      }
      const text = next === null ? "{}" : JSON.stringify(next);
      if (row) {
        await db.system.docs.update(row.id, { data: text, seq: seq, deleted: next === null });
      } else if (next !== null) {
        await db.system.docs.create({ path: path, parent: parentOf(path), data: text, seq: seq, deleted: false });
      }
    }
    return json(200, { ok: true, seq: seq });
  }

  if (op === "changes") {
    const seq = await currentSeq(db);
    const since = typeof body["since"] === "number" ? (body["since"] as number) : -1;
    if (since < 0 || since >= seq) return json(200, { seq: seq, paths: [] });
    if (seq - since > 200) return json(200, { seq: seq, paths: null });
    const rows = await db.system.docs.list({ orderBy: { seq: "desc" }, limit: 500 });
    if (rows.length >= 500) return json(200, { seq: seq, paths: null });
    const paths = rows.filter((r) => r.seq > since).map((r) => r.path);
    return json(200, { seq: seq, paths: paths });
  }

  return json(400, { error: "Unknown request." });
}
