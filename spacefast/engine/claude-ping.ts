// Claude ping: when a write in the Parallax Cadence aims something at the
// Claude member (uid "claude"), the store route posts a short comment on one
// GitHub pull request that Claude's session watches. That wakes Claude right
// away instead of at the next hourly check. The comment names only the kind
// of event and the change number, never card titles or text, because the
// repository is public; Claude reads the details from Cadence itself.
//
// Settings (Space secrets), both needed or nothing is sent:
//   CADENCE_PING_GITHUB_TOKEN  fine-grained token, this repo only,
//                              "Pull requests: read and write"
//   CADENCE_PING_TARGET        "owner/repo#number" of the watched PR

import type { DocData } from "./store";

export const CLAUDE_UID = "claude";

export type PingKind = "assigned" | "reviewer" | "moved" | "mention" | "notification";

type Write = { path: string; data: DocData | null };

function has(list: unknown, uid: string): boolean {
  return Array.isArray(list) && list.includes(uid);
}

/** Which ping-worthy events a committed batch holds, given each path's data before the write. */
export function claudeEvents(
  actorUid: string,
  writes: Write[],
  before: (path: string) => DocData | null | undefined
): PingKind[] {
  if (actorUid === CLAUDE_UID) return [];
  const out = new Set<PingKind>();
  for (const w of writes) {
    const segs = w.path.split("/");
    const now = w.data;
    if (!now) continue;
    const was = before(w.path) || null;
    if (segs.length === 4 && segs[0] === "boards" && segs[2] === "tasks") {
      if (now.assigneeId === CLAUDE_UID && (!was || was.assigneeId !== CLAUDE_UID)) out.add("assigned");
      if (now.reviewerId === CLAUDE_UID && (!was || was.reviewerId !== CLAUDE_UID)) out.add("reviewer");
      const mine = now.assigneeId === CLAUDE_UID || now.reviewerId === CLAUDE_UID;
      if (mine && was && was.columnId !== now.columnId) out.add("moved");
      if (has(now.blockedMentions, CLAUDE_UID) && !(was && has(was.blockedMentions, CLAUDE_UID))) out.add("mention");
    } else if (segs.length === 4 && segs[0] === "boards" && segs[2] === "messages") {
      if (!was && has(now.mentions, CLAUDE_UID)) out.add("mention");
    } else if (segs.length === 4 && segs[0] === "users" && segs[1] === CLAUDE_UID && segs[2] === "notifications") {
      if (!was) out.add("notification");
    }
  }
  return Array.from(out);
}

/** Parses "owner/repo#123". */
export function parseTarget(target: string): { owner: string; repo: string; number: number } | null {
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/.exec(target.trim());
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null;
}

/** Posts the ping comment. Never throws; a failed ping must not fail the user's write. */
export async function sendClaudePing(
  env: Record<string, unknown>,
  kinds: PingKind[],
  seq: number
): Promise<boolean> {
  const token = String(env.CADENCE_PING_GITHUB_TOKEN || "");
  const target = parseTarget(String(env.CADENCE_PING_TARGET || ""));
  if (!token || !target || kinds.length === 0) return false;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${target.owner}/${target.repo}/issues/${target.number}/comments`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "user-agent": "cadence-claude-ping",
          "x-github-api-version": "2022-11-28",
        },
        body: JSON.stringify({ body: `Cadence ping: ${kinds.join(", ")} (change ${seq}).` }),
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) console.error("claude ping failed", res.status);
    return res.ok;
  } catch (err) {
    console.error("claude ping failed", err);
    return false;
  }
}
