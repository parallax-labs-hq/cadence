// "My work" page and the "Since you were away" digest. Both are worked out in
// the browser from every board's tasks, columns and card chat.
import type { Board, Column, Priority, Task, TaskMessage } from '../types/kanban';

export interface WorkItem {
  task: Task;
  board: Board;
  column: Column;
}

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const isReviewTitle = (title: string) => /review/i.test(title);
const isDoneTitle = (title: string) => /^\s*done\b/i.test(title);

/** The board's Done column: titled "Done", else the last column. */
export function doneColumnId(cols: Column[]): string | undefined {
  return (cols.find((c) => isDoneTitle(c.title)) ?? cols[cols.length - 1])?.id;
}

function tsMs(value: unknown): number {
  const v = value as { toMillis?: () => number } | null | undefined;
  const ms = v?.toMillis?.();
  return typeof ms === 'number' ? ms : 0;
}

function byUrgency(a: WorkItem, b: WorkItem): number {
  const p = (PRIORITY_RANK[a.task.priority] ?? 9) - (PRIORITY_RANK[b.task.priority] ?? 9);
  if (p !== 0) return p;
  const da = a.task.dueDate || '9999';
  const db = b.task.dueDate || '9999';
  if (da !== db) return da < db ? -1 : 1;
  return a.task.title.localeCompare(b.task.title);
}

function placed(
  tasks: Task[],
  boards: Map<string, Board>,
  columnsByBoard: Map<string, Column[]>
): (WorkItem & { done: boolean; review: boolean })[] {
  const out: (WorkItem & { done: boolean; review: boolean })[] = [];
  for (const task of tasks) {
    const board = boards.get(task.boardId);
    const cols = columnsByBoard.get(task.boardId);
    if (!board || !cols || cols.length === 0) continue;
    const column = cols.find((c) => c.id === task.columnId);
    if (!column) continue;
    out.push({ task, board, column, done: column.id === doneColumnId(cols), review: isReviewTitle(column.title) });
  }
  return out;
}

export interface MyWorkLists {
  toReview: WorkItem[];
  blocked: WorkItem[];
  assigned: WorkItem[];
}

/** Everything on you across all boards. */
export function buildMyWorkLists(
  tasks: Task[],
  boards: Map<string, Board>,
  columnsByBoard: Map<string, Column[]>,
  uid: string
): MyWorkLists {
  const toReview: WorkItem[] = [];
  const blocked: WorkItem[] = [];
  const assigned: WorkItem[] = [];
  for (const item of placed(tasks, boards, columnsByBoard)) {
    if (item.done) continue;
    const { task } = item;
    if (item.review) {
      if (task.reviewerId === uid && !task.reviewed) toReview.push(item);
      continue;
    }
    if (task.assigneeId !== uid || task.completed) continue;
    if (task.blocked) blocked.push(item);
    else assigned.push(item);
  }
  toReview.sort(byUrgency);
  blocked.sort(byUrgency);
  assigned.sort(byUrgency);
  return { toReview, blocked, assigned };
}

export interface DigestChat {
  item: WorkItem;
  count: number;
  from: string[];
  last: string;
}

export interface Digest {
  since: number;
  readyForReview: WorkItem[];
  newForYou: WorkItem[];
  finished: WorkItem[];
  blocked: WorkItem[];
  chats: DigestChat[];
  total: number;
}

/** What changed on your boards since `since` (ms), leaving out your own chat. */
export function buildDigest(
  tasks: Task[],
  messages: TaskMessage[],
  boards: Map<string, Board>,
  columnsByBoard: Map<string, Column[]>,
  uid: string,
  since: number
): Digest {
  const readyForReview: WorkItem[] = [];
  const newForYou: WorkItem[] = [];
  const finished: WorkItem[] = [];
  const blocked: WorkItem[] = [];
  const all = placed(tasks, boards, columnsByBoard);
  const byId = new Map(all.map((i) => [i.task.id, i]));
  for (const item of all) {
    const { task } = item;
    const changed = tsMs(task.updatedAt) > since || tsMs(task.createdAt) > since;
    if (task.blocked && tsMs(task.blockedAt) > since) blocked.push(item);
    if (!changed) continue;
    if (item.done) finished.push(item);
    else if (item.review && task.reviewerId === uid && !task.reviewed) readyForReview.push(item);
    else if (!item.review && task.assigneeId === uid && !task.completed) newForYou.push(item);
  }
  const chatMap = new Map<string, DigestChat>();
  for (const m of messages) {
    if (m.senderId === uid || tsMs(m.createdAt) <= since) continue;
    const item = byId.get(m.taskId);
    if (!item) continue;
    const entry = chatMap.get(m.taskId) ?? { item, count: 0, from: [], last: '' };
    entry.count += 1;
    if (!entry.from.includes(m.senderName)) entry.from.push(m.senderName);
    entry.last = m.text;
    chatMap.set(m.taskId, entry);
  }
  const chats = [...chatMap.values()].sort((a, b) => b.count - a.count);
  readyForReview.sort(byUrgency);
  newForYou.sort(byUrgency);
  return {
    since,
    readyForReview,
    newForYou,
    finished,
    blocked,
    chats,
    total: readyForReview.length + newForYou.length + finished.length + blocked.length + chats.length,
  };
}

// When you were last here. The app ticks this while it is open; a gap longer
// than DIGEST_GAP_MS on the next open shows the digest.
export const DIGEST_GAP_MS = 6 * 3600 * 1000;
const LAST_SEEN_PREFIX = 'cadence.lastSeen.';

export function loadLastSeen(uid: string): number | null {
  try {
    const raw = window.localStorage.getItem(LAST_SEEN_PREFIX + uid);
    const ms = raw ? Number(raw) : NaN;
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

export function saveLastSeen(uid: string, ms = Date.now()): void {
  try {
    window.localStorage.setItem(LAST_SEEN_PREFIX + uid, String(ms));
  } catch {
    // storage blocked: the digest just won't show
  }
}
