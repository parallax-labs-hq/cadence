import type { RouteCtx, RouteRequest, RouteResponse } from "spacepress/server";
import { createHash } from "node:crypto";

export const COOKIE = "cadence_s";
export const SESSION_DAYS = 30;

export interface Member {
  uid: string;
  email: string;
  name: string;
  photo: string;
}

export function json(status: number, data: unknown): RouteResponse {
  return { status: status, headers: { "content-type": "application/json", "cache-control": "private, no-store" }, body: JSON.stringify(data) };
}

export function jsonWithCookie(status: number, data: unknown, cookie: string): RouteResponse {
  return {
    status: status,
    headers: { "content-type": "application/json", "cache-control": "private, no-store", "set-cookie": cookie },
    body: JSON.stringify(data),
  };
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function cookieToken(request: RouteRequest): string {
  const raw = request.headers["cookie"] || request.headers["Cookie"] || "";
  const prefix = COOKIE + "=";
  const parts = raw.split(";").map((p) => p.trim()).filter((p) => p.indexOf(prefix) === 0);
  const hit = parts[0];
  return hit ? hit.slice(prefix.length) : "";
}

/** Who may use this copy of Cadence: the admin email plus CADENCE_MEMBERS (comma separated). */
export function isMemberEmail(email: string): boolean {
  const wanted = email.trim().toLowerCase();
  if (!wanted) return false;
  const admin = (process.env.CADENCE_ADMIN_EMAIL || "").trim().toLowerCase();
  const list = (process.env.CADENCE_MEMBERS || "").split(",").map((e) => e.trim().toLowerCase()).filter((e) => e.length > 0);
  return wanted === admin || list.indexOf(wanted) >= 0;
}

export async function currentMember(request: RouteRequest, db: RouteCtx["db"]): Promise<Member | null> {
  const token = cookieToken(request);
  if (!token) return null;
  const rows = await db.system.sessions.list({ where: { tokenHash: sha256(token) }, limit: 1 });
  const row = rows[0];
  if (!row) return null;
  if (row.expires < Date.now()) return null;
  if (!isMemberEmail(row.email)) return null;
  return { uid: row.uid, email: row.email, name: row.name, photo: row.photo };
}
