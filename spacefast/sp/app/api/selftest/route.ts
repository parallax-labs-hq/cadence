import type { RouteCtx, RouteRequest, RouteResponse } from "spacepress/server";
import { json } from "../../../lib/session";

// Health check that the daily cron (and Claude, through the cron runner) can
// call on a private Space: reports settings presence and Google reachability.
// Returns no user data.
export const access = "anyone";

export async function GET(_request: RouteRequest, { db }: RouteCtx): Promise<RouteResponse> {
  const started = Date.now();
  let google = 0;
  try {
    const res = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=selftest");
    google = res.status;
  } catch (_e) {
    google = -1;
  }
  const docCount = await db.system.docs.count();
  return json(200, {
    google: google,
    googleOk: google === 400,
    clientIdSet: (process.env.CADENCE_GOOGLE_CLIENT_ID || "").length > 0,
    adminSet: (process.env.CADENCE_ADMIN_EMAIL || "").length > 0,
    docs: docCount,
    ms: Date.now() - started,
  });
}
