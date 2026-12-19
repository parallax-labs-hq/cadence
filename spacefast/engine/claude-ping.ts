// Claude ping: when a write in the Parallax Cadence aims something at the
// Claude member (uid "claude"), the store route posts a short comment on one
// GitHub pull request that Claude's session watches. That wakes Claude right
// away instead of at the next hourly check. The comment names only the kind
// of event, the change number and the document paths it touched (opaque
// ids such as boards/brd_x/tasks/tsk_y), never card titles or text, because
// the repository is public. The paths let Claude open the right card at once
// instead of searching for it; Claude reads the details from Cadence itself.
//
// Settings (Space secrets), both needed or nothing is sent:
//   CADENCE_PING_GITHUB_TOKEN  fine-grained token, this repo only,
//                              "Pull requests: read and write"
//   CADENCE_PING_TARGET        "owner/repo#number" of the watched PR

import type { DocData } from "./store";

export const CLAUDE_UID = "claude";

export type PingKind = "assigned" | "reviewer" | "moved" | "reviewed" | "unreviewed" | "completed" | "reopened" | "mention" | "message" | "notification";

type Write = { path: string; data: DocData | null };

function has(list: unknown, uid: string): boolean {
  return Array.isArray(list) && list.includes(uid);
}

/** Which ping-worthy events a committed batch holds, given each path's data before the write. */
export function claudeEvents(
  actorUid: string,
  writes: Write[],
  before: (path: string) => DocData | null | undefined,
  outPaths?: Set<string>
): PingKind[] {
  if (actorUid === CLAUDE_UID) return [];
  const out = new Set<PingKind>();
  for (const w of writes) {
    const segs = w.path.split("/");
    const now = w.data;
    if (!now) continue;
    const was = before(w.path) || null;
    const n = out.size;
    if (segs.length === 4 && segs[0] === "boards" && segs[2] === "tasks") {
      if (now.assigneeId === CLAUDE_UID && (!was || was.assigneeId !== CLAUDE_UID)) out.add("assigned");
      if (now.reviewerId === CLAUDE_UID && (!was || was.reviewerId !== CLAUDE_UID)) out.add("reviewer");
      const mine = now.assigneeId === CLAUDE_UID || now.reviewerId === CLAUDE_UID;
      if (mine && was && was.columnId !== now.columnId) out.add("moved");
      // Status changes on Claude's cards: a review mark tells Claude to move
      // the card to Done; a cleared mark or reopen sends it back to work.
      if (mine && was && Boolean(was.reviewed) !== Boolean(now.reviewed)) out.add(now.reviewed ? "reviewed" : "unreviewed");
      if (mine && was && Boolean(was.completed) !== Boolean(now.completed)) out.add(now.completed ? "completed" : "reopened");
      if (has(now.blockedMentions, CLAUDE_UID) && !(was && has(was.blockedMentions, CLAUDE_UID))) out.add("mention");
    } else if (segs.length === 4 && segs[0] === "boards" && segs[2] === "messages") {
      if (!was && has(now.mentions, CLAUDE_UID)) out.add("mention");
    } else if (segs.length === 4 && segs[0] === "users" && segs[1] === CLAUDE_UID && segs[2] === "notifications") {
      if (!was) out.add("notification");
    }
    if (outPaths && out.size > n) outPaths.add(w.path);
  }
  return Array.from(out);
}

/**
 * New card chat messages that carry no Claude mention, paired with the task
 * they belong to. The caller reads each task and calls claudeTaskMessage, so
 * any chat on a card Claude is assigned to or reviews wakes Claude too.
 */
export function cardMessages(
  actorUid: string,
  writes: Write[],
  before: (path: string) => DocData | null | undefined
): { path: string; taskPath: string }[] {
  if (actorUid === CLAUDE_UID) return [];
  const out: { path: string; taskPath: string }[] = [];
  for (const w of writes) {
    const segs = w.path.split("/");
    const now = w.data;
    if (!now || segs.length !== 4 || segs[0] !== "boards" || segs[2] !== "messages") continue;
    if (before(w.path) || has(now.mentions, CLAUDE_UID)) continue;
    const taskId = now.taskId;
    if (typeof taskId !== "string" || !/^[A-Za-z0-9_-]+$/.test(taskId)) continue;
    out.push({ path: w.path, taskPath: `boards/${segs[1]}/tasks/${taskId}` });
  }
  return out;
}

/** Whether a task document is Claude's (assignee or reviewer). */
export function claudeTask(task: DocData | null | undefined): boolean {
  return !!task && (task.assigneeId === CLAUDE_UID || task.reviewerId === CLAUDE_UID);
}

/** Parses "owner/repo#123". */
export function parseTarget(target: string): { owner: string; repo: string; number: number } | null {
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/.exec(target.trim());
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null;
}

/** The comment text: kinds, change number, then at most 5 document paths. */
export function pingText(kinds: PingKind[], seq: number, paths: string[] = []): string {
  const shown = paths.slice(0, 5).join(" ");
  return `Cadence ping: ${kinds.join(", ")} (change ${seq}).` + (shown ? ` ${shown}` : "");
}

/** Posts the ping comment. Never throws; a failed ping must not fail the user's write. */
export async function sendClaudePing(
  env: Record<string, unknown>,
  kinds: PingKind[],
  seq: number,
  paths: string[] = []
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
        body: JSON.stringify({ body: pingText(kinds, seq, paths) }),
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
