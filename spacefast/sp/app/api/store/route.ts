"use worker";

// The Cadence document store: every read and write from the browser app
// (src/backend/spacefast/firestore.ts) comes here. It runs Cadence's own
// firestore.rules (engine/rules.ts) before touching the database, so this
// copy keeps exactly the Firebase copy's access model. Database access goes
// through the key-protected actions in sp/actions.ts.

import { Rules, Store, StoreError, type Auth, type DocData, type Storage } from "../../../../engine/store";
import { RULES_TEMPLATE } from "../../../../engine/rules-source";
import { claudeEvents, cardMessages, claudeTask, sendClaudePing, type PingKind } from "../../../../engine/claude-ping";

type Env = Record<string, unknown> & {
  SPACE: { action: (name: string, input: unknown) => Promise<{ data: any }> };
};

let cached: { key: string; rules: Rules } | null = null;

/** How long a change check may wait for news before answering "nothing new". */
const LONG_POLL_MS = 20000;

function rulesFor(env: Env): Rules {
  const admin = String(env.CADENCE_ADMIN_EMAIL || "").trim().toLowerCase() || "admin@invalid.invalid";
  const domain = String(env.CADENCE_SCHOOL_DOMAIN || "").trim().toLowerCase().replace(/^@/, "") || "no-school-domain.invalid";
  const key = admin + "|" + domain;
  if (!cached || cached.key !== key) {
    // Same filling as scripts/rules-template.mjs: the domain regex lives in a
    // single-quoted rules string, so each "." becomes "\\.".
    const src = RULES_TEMPLATE.split("__BOOTSTRAP_ADMIN_EMAIL__").join(admin)
      .split("__SCHOOL_DOMAIN_REGEX__").join(domain.replace(/\./g, "\\\\."));
    cached = { key, rules: new Rules(src) };
  }
  return cached.rules;
}

function reply(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "private, no-store" },
  });
}

function cookieToken(request: Request): string {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const p = part.trim();
    if (p.startsWith("cadence_s=")) return p.slice("cadence_s=".length);
  }
  return "";
}

/** Reads one batch may hold (one board open starts about twenty listeners). */
const MAX_BATCH = 30;

type BatchItem = { get?: unknown; list?: { collection?: unknown; where?: unknown; orderBy?: unknown; limit?: unknown } };

/** Documents the rules usually read for this request, fetched up front. */
function prefetchPaths(op: string, body: Record<string, unknown>): string[] {
  const out = new Set<string>(["admins/{uid}", "users/{uid}"]);
  const addBoard = (p: unknown) => {
    if (typeof p !== "string") return;
    const segs = p.split("/");
    if (segs[0] === "boards" && segs[1]) {
      out.add("boards/" + segs[1]);
      out.add("boards/" + segs[1] + "/members/{uid}");
    }
  };
  if (op === "get" && typeof body.path === "string") {
    out.add(body.path);
    addBoard(body.path);
  } else if (op === "list") addBoard(body.collection);
  else if (op === "batch" && Array.isArray(body.items)) {
    for (const it of body.items.slice(0, MAX_BATCH) as BatchItem[]) {
      if (it && typeof it.get === "string") {
        out.add(it.get);
        addBoard(it.get);
      } else if (it && it.list && typeof it.list.collection === "string") addBoard(it.list.collection);
    }
  } else if (op === "write" && Array.isArray(body.writes)) {
    for (const w of body.writes.slice(0, 20) as { path?: unknown }[]) {
      if (w && typeof w.path === "string") {
        out.add(w.path);
        addBoard(w.path);
      }
    }
  }
  return Array.from(out);
}

function storageFor(env: Env, key: string, cache: Map<string, DocData | null> = new Map()): Storage {
  const act = async (name: string, input: Record<string, unknown>) => (await env.SPACE.action(name, { key, ...input })).data;
  return {
    async get(path) {
      if (cache.has(path)) return cache.get(path) ?? null;
      const res = await act("storeGet", { path });
      const data = res.data ? (JSON.parse(res.data) as DocData) : null;
      cache.set(path, data);
      return data;
    },
    async list(parent) {
      const res = await act("storeList", { parent });
      return (res.docs as { path: string; data: string }[]).map((d) => ({ path: d.path, data: JSON.parse(d.data) as DocData }));
    },
    async commit(writes) {
      const res = await act("storeCommit", {
        writes: writes.map((w) => ({ path: w.path, data: w.data === null ? "" : JSON.stringify(w.data) })),
      });
      return res.seq as number;
    },
    async changes(since) {
      const res = await act("storeChanges", { since: since === null ? -1 : since });
      return { seq: res.seq as number, paths: res.full ? null : (res.paths as string[]) };
    },
  };
}

export async function POST(request: Request, { env }: { env: Env }): Promise<Response> {
  const key = String(env.CADENCE_INTERNAL_KEY || "");
  if (key.length < 16) return reply(503, { error: "Cadence is not set up yet (CADENCE_INTERNAL_KEY).", code: "unavailable" });
  const url = new URL(request.url);
  const op = url.searchParams.get("op") || "";
  // Same-origin JSON only.
  if (!(request.headers.get("content-type") || "").includes("application/json")) return reply(415, { error: "Send JSON." });
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return reply(403, { error: "Wrong origin.", code: "permission-denied" });

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return reply(400, { error: "Bad JSON.", code: "invalid-argument" });
  }

  try {
    const listParent = op === "list" && typeof body.collection === "string" ? body.collection : "";
    const items = op === "batch" && Array.isArray(body.items) ? (body.items as BatchItem[]) : [];
    if (op === "batch" && (items.length === 0 || items.length > MAX_BATCH)) return reply(400, { error: "Bad batch.", code: "invalid-argument" });
    const listParents = items
      .map((it) => (it && it.list && typeof it.list.collection === "string" ? it.list.collection : ""))
      .filter((p) => p !== "");
    const since = op === "changes" ? (typeof body.since === "number" ? body.since : -1) : -2;
    const opened = (
      await env.SPACE.action("storeOpen", { key, token: cookieToken(request), paths: prefetchPaths(op, body), list: listParent, lists: listParents, since })
    ).data;
    const member = opened && opened.member;
    if (!member) return reply(401, { error: "Please sign in again.", code: "unauthenticated" });
    const cache = new Map<string, DocData | null>();
    for (const d of opened.docs as { path: string; data: string }[]) cache.set(d.path, d.data ? (JSON.parse(d.data) as DocData) : null);
    const auth: Auth = {
      uid: member.uid,
      token: { sub: member.uid, email: member.email, email_verified: true, name: member.name },
    };
    const storage = storageFor(env, key, cache);
    if (listParent) {
      const listed = (opened.listed as { path: string; data: string }[]).map((d) => ({ path: d.path, data: JSON.parse(d.data) as DocData }));
      const listOnce = storage.list;
      storage.list = async (parent) => (parent === listParent ? listed : listOnce(parent));
    }
    if (listParents.length > 0 && opened.lists) {
      const fetched = new Map<string, { path: string; data: DocData }[]>();
      for (const [parent, rows] of Object.entries(opened.lists as Record<string, { path: string; data: string }[]>)) {
        fetched.set(parent, rows.map((d) => ({ path: d.path, data: JSON.parse(d.data) as DocData })));
      }
      const listOnce = storage.list;
      storage.list = async (parent) => fetched.get(parent) ?? listOnce(parent);
    }
    if (op === "changes") {
      const pre = { seq: opened.seq as number, paths: opened.full ? null : (opened.changed as string[]) };
      storage.changes = async () => pre;
    }
    const store = new Store(rulesFor(env), storage);
    if (op === "get") return reply(200, { doc: await store.get(auth, body.path) });
    if (op === "list") {
      return reply(200, { docs: await store.list(auth, body.collection, body.where, body.orderBy, body.limit) });
    }
    if (op === "batch") {
      // Several reads in one request: each runs the same rules as its own
      // get or list would, and fails on its own without failing the rest.
      const results = await Promise.all(
        items.map(async (it) => {
          try {
            if (it && typeof it.get === "string") return { doc: await store.get(auth, it.get) };
            if (it && it.list) {
              return { docs: await store.list(auth, it.list.collection, it.list.where, it.list.orderBy, it.list.limit) };
            }
            return { error: "Bad batch item.", code: "invalid-argument" };
          } catch (err) {
            if (err instanceof StoreError) return { error: err.message, code: err.code };
            throw err;
          }
        }),
      );
      return reply(200, { results });
    }
    if (op === "write") {
      // Note anything aimed at the Claude member, to wake Claude right away.
      const ping: { kinds: PingKind[]; seq: number; paths: string[] } = { kinds: [], seq: 0, paths: [] };
      const commitOnce = storage.commit;
      storage.commit = async (writes) => {
        const paths = new Set<string>();
        const kinds = claudeEvents(member.uid, writes, (p) => cache.get(p), paths);
        // Chat on a card Claude is assigned to or reviews wakes Claude even
        // without an @mention.
        for (const m of cardMessages(member.uid, writes, (p) => cache.get(p))) {
          try {
            if (claudeTask(await storage.get(m.taskPath))) {
              if (!kinds.includes("message")) kinds.push("message");
              paths.add(m.taskPath);
            }
          } catch (err) {
            console.warn("Cadence: could not check a card for a chat ping", err);
          }
        }
        const seq = await commitOnce(writes);
        ping.kinds = kinds;
        ping.seq = seq;
        ping.paths = Array.from(paths);
        return seq;
      };
      await store.write(auth, body.writes);
      if (ping.kinds.length > 0) await sendClaudePing(env, ping.kinds, ping.seq, ping.paths);
      return reply(200, { ok: true });
    }
    if (op === "changes") {
      // Long poll: with wait set and nothing new yet, keep checking for a
      // short while and answer as soon as anything changes, so other
      // people's edits show up within about half a second.
      if (body.wait === true && typeof body.since === "number" && body.since >= 0 && !opened.full && (opened.changed as string[]).length === 0) {
        const started = Date.now();
        const since = body.since;
        while (Date.now() - started < LONG_POLL_MS) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          const res = (await env.SPACE.action("storeChanges", { key, since })).data;
          if (res.full || (res.paths as string[]).length > 0) {
            const next = { seq: res.seq as number, paths: res.full ? null : (res.paths as string[]) };
            storage.changes = async () => next;
            break;
          }
        }
      }
      return reply(200, await store.changes(body.since));
    }
    return reply(400, { error: "Unknown request.", code: "invalid-argument" });
  } catch (err) {
    if (err instanceof StoreError) return reply(err.status, { error: err.message, code: err.code });
    console.error("store failed", err);
    return reply(500, { error: "The server hit a problem. Try again.", code: "internal" });
  }
}

/** Health check (daily cron): settings present, rules parse, database reachable. Shows no data. */
export async function GET(_request: Request, { env }: { env: Env }): Promise<Response> {
  const key = String(env.CADENCE_INTERNAL_KEY || "");
  const out: Record<string, unknown> = {
    keySet: key.length >= 16,
    keyLength: key.length,
    adminSet: !!env.CADENCE_ADMIN_EMAIL,
    pingSet: !!env.CADENCE_PING_GITHUB_TOKEN && !!env.CADENCE_PING_TARGET,
  };
  try {
    rulesFor(env);
    out.rules = "ok";
  } catch (err) {
    out.rules = String(err);
  }
  if (key.length > 0) {
    try {
      const res = await storageFor(env, key).changes(null);
      out.db = "ok";
      out.seq = res.seq;
    } catch (err) {
      out.db = String(err);
    }
  }
  return reply(200, out);
}
