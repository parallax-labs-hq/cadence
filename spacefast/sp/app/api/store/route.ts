"use worker";

// The Cadence document store: every read and write from the browser app
// (src/backend/spacefast/firestore.ts) comes here. It runs Cadence's own
// firestore.rules (engine/rules.ts) before touching the database, so this
// copy keeps exactly the Firebase copy's access model. Database access goes
// through the key-protected actions in sp/actions.ts.

import { Rules, Store, StoreError, type Auth, type DocData, type Storage } from "../../../../engine/store";
import { RULES_TEMPLATE } from "../../../../engine/rules-source";

type Env = Record<string, unknown> & {
  SPACE: { action: (name: string, input: unknown) => Promise<{ data: any }> };
};

let cached: { key: string; rules: Rules } | null = null;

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

function storageFor(env: Env, key: string): Storage {
  const act = async (name: string, input: Record<string, unknown>) => (await env.SPACE.action(name, { key, ...input })).data;
  return {
    async get(path) {
      const res = await act("storeGet", { path });
      return res.data ? (JSON.parse(res.data) as DocData) : null;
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
    const session = (await env.SPACE.action("storeSession", { key, token: cookieToken(request) })).data;
    const member = session && session.member;
    if (!member) return reply(401, { error: "Please sign in again.", code: "unauthenticated" });
    const auth: Auth = {
      uid: member.uid,
      token: { sub: member.uid, email: member.email, email_verified: true, name: member.name },
    };
    const store = new Store(rulesFor(env), storageFor(env, key));
    if (op === "get") return reply(200, { doc: await store.get(auth, body.path) });
    if (op === "list") {
      return reply(200, { docs: await store.list(auth, body.collection, body.where, body.orderBy, body.limit) });
    }
    if (op === "write") {
      await store.write(auth, body.writes);
      return reply(200, { ok: true });
    }
    if (op === "changes") return reply(200, await store.changes(body.since));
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
  const out: Record<string, unknown> = { keySet: key.length >= 16, keyLength: key.length, adminSet: !!env.CADENCE_ADMIN_EMAIL };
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
