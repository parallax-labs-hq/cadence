import type { RouteCtx, RouteRequest, RouteResponse } from "spacepress/server";
import { ensureAccessDocs } from "../../../lib/store";
import { COOKIE, SESSION_DAYS, cookieToken, currentMember, isAllowedEmail, json, jsonWithCookie, sha256 } from "../../../lib/session";

// Sign-in for the Spacefast build (same pattern as Equity Picks): the page gets
// an ID token from Google's button, we ask Google to check it, then we start
// our own session with an HttpOnly cookie.
export const access = "anyone";

function userJson(m: { uid: string; email: string; name: string; photo: string }): Record<string, unknown> {
  return { uid: m.uid, email: m.email, displayName: m.name, photoURL: m.photo || null, emailVerified: true };
}

export async function GET(request: RouteRequest, { db }: RouteCtx): Promise<RouteResponse> {
  const op = request.query.get("op") || "";
  if (op === "session") {
    const member = await currentMember(request, db);
    if (member) await ensureAccessDocs(db, member);
    return json(200, { user: member ? userJson(member) : null, clientId: process.env.CADENCE_GOOGLE_CLIENT_ID || "" });
  }
  return json(400, { error: "Unknown request." });
}

export async function POST(request: RouteRequest, { db }: RouteCtx): Promise<RouteResponse> {
  const op = request.query.get("op") || "";
  if (op === "google") {
    const clientId = process.env.CADENCE_GOOGLE_CLIENT_ID || "";
    if (!clientId) return json(500, { error: "Sign-in is not set up on this server yet.", code: "failed-precondition" });
    let credential = "";
    try {
      const body = JSON.parse(request.body || "{}") as { credential?: string };
      credential = typeof body.credential === "string" ? body.credential : "";
    } catch (_e) {
      credential = "";
    }
    if (!credential) return json(400, { error: "Missing Google sign-in proof." });
    const res = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential));
    if (res.status !== 200) return json(401, { error: "Google did not accept that sign-in. Try again.", code: "unauthenticated" });
    const info = JSON.parse(await res.text()) as { aud?: string; email?: string; email_verified?: string; exp?: string; sub?: string; name?: string; picture?: string };
    const email = String(info.email || "").toLowerCase();
    if (info.aud !== clientId) return json(401, { error: "That sign-in was made for another app.", code: "unauthenticated" });
    if (String(info.email_verified) !== "true") return json(401, { error: "Google has not verified that email address.", code: "unauthenticated" });
    if (Number(info.exp || "0") * 1000 < Date.now()) return json(401, { error: "That sign-in expired. Try again.", code: "unauthenticated" });
    if (!(await isAllowedEmail(db, email))) return json(403, { error: "This account is not on this Cadence team.", code: "permission-denied" });
    const token = crypto.randomUUID() + crypto.randomUUID();
    const member = { uid: "g" + String(info.sub || ""), email: email, name: String(info.name || email), photo: String(info.picture || "") };
    await db.system.sessions.create({
      tokenHash: sha256(token),
      uid: member.uid,
      email: member.email,
      name: member.name,
      photo: member.photo,
      expires: Date.now() + SESSION_DAYS * 86400000,
    });
    await ensureAccessDocs(db, member);
    const cookie = COOKIE + "=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + String(SESSION_DAYS * 86400);
    return jsonWithCookie(200, { user: userJson(member) }, cookie);
  }
  if (op === "signout") {
    const token = cookieToken(request);
    if (token) {
      const rows = await db.system.sessions.list({ where: { tokenHash: sha256(token) }, limit: 1 });
      const row = rows[0];
      if (row) await db.system.sessions.delete(row.id);
    }
    return jsonWithCookie(200, { ok: true }, COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
  }
  return json(400, { error: "Unknown request." });
}
