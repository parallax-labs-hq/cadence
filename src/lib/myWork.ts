// "My work" badge per board in the board list: cards assigned to me that are
// not done yet (To do, Doing, any other working column), plus cards in a
// Review column where I am the reviewer. Done = a column titled "Done", or the
// last column when none is.
import type { Column, Task } from '../types/kanban';

export interface MyWorkPart {
  columnTitle: string;
  count: number;
  asReviewer: boolean;
}
export interface MyWork {
  total: number;
  parts: MyWorkPart[];
}

const isReviewTitle = (title: string) => /review/i.test(title);
const isDoneTitle = (title: string) => /^\s*done\b/i.test(title);

export function buildMyWork(
  tasks: Task[],
  columnsByBoard: Map<string, Column[]>,
  uid: string
): Map<string, MyWork> {
  const out = new Map<string, MyWork>();
  for (const [boardId, cols] of columnsByBoard) {
    if (cols.length === 0) continue;
    const doneId = (cols.find((c) => isDoneTitle(c.title)) ?? cols[cols.length - 1])?.id;
    const counts = new Map<string, number>();
    for (const t of tasks) {
      if (t.boardId !== boardId || t.columnId === doneId) continue;
      const col = cols.find((c) => c.id === t.columnId);
      if (!col) continue;
      const mine = isReviewTitle(col.title)
        ? t.reviewerId === uid && !t.reviewed
        : t.assigneeId === uid && !t.completed;
      if (mine) counts.set(col.id, (counts.get(col.id) ?? 0) + 1);
    }
    const parts = cols
      .filter((c) => (counts.get(c.id) ?? 0) > 0)
      .map((c) => ({ columnTitle: c.title, count: counts.get(c.id) ?? 0, asReviewer: isReviewTitle(c.title) }));
    const total = parts.reduce((sum, p) => sum + p.count, 0);
    if (total > 0) out.set(boardId, { total, parts });
  }
  return out;
}

// "To do 2, Doing 1, Review 3 (as reviewer)"
export function describeMyWork(work: MyWork): string {
  return work.parts
    .map((p) => `${p.columnTitle} ${p.count}${p.asReviewer ? ' (as reviewer)' : ''}`)
    .join(', ');
}
