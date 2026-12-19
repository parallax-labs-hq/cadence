// Column sort: optional "Sort by" rules from the Filters menu. With no rules
// a column keeps its manual drag order (task.position). Rules apply in order:
// the first is the main sort and each later one breaks ties; position breaks
// any tie left. Saved per board in this browser only.
import type { Priority, Task } from '../types/kanban';

export type SortField = 'priority' | 'storyPoints' | 'dueDate' | 'assignee' | 'createdAt';
export type SortDir = 'asc' | 'desc';
export interface SortRule {
  field: SortField;
  dir: SortDir;
}

export const SORT_FIELDS: {
  field: SortField;
  label: string;
  short: string;
  defaultDir: SortDir;
  dirLabels: Record<SortDir, string>;
}[] = [
  { field: 'priority', label: 'Priority', short: 'priority', defaultDir: 'desc', dirLabels: { desc: 'Urgent first', asc: 'Low first' } },
  { field: 'storyPoints', label: 'Sprint points', short: 'points', defaultDir: 'desc', dirLabels: { desc: 'Most first', asc: 'Fewest first' } },
  { field: 'dueDate', label: 'Due date', short: 'due date', defaultDir: 'asc', dirLabels: { asc: 'Soonest first', desc: 'Latest first' } },
  { field: 'assignee', label: 'Assignee', short: 'assignee', defaultDir: 'asc', dirLabels: { asc: 'A to Z', desc: 'Z to A' } },
  { field: 'createdAt', label: 'Created', short: 'created', defaultDir: 'desc', dirLabels: { desc: 'Newest first', asc: 'Oldest first' } },
];

const PRIORITY_RANK: Record<Priority, number> = { low: 0, medium: 1, high: 2, urgent: 3 };

const fieldInfo = (field: SortField) => SORT_FIELDS.find((f) => f.field === field);

// Value used for sorting; null = "not set", which always sorts last.
function sortValue(task: Task, field: SortField, names: Record<string, string>): number | string | null {
  switch (field) {
    case 'priority':
      return PRIORITY_RANK[task.priority] ?? null;
    case 'storyPoints':
      return typeof task.storyPoints === 'number' ? task.storyPoints : null;
    case 'dueDate':
      return task.dueDate ? task.dueDate : null;
    case 'assignee': {
      const name = task.assigneeId ? names[task.assigneeId] ?? '' : '';
      return name.trim() ? name.trim().toLowerCase() : null;
    }
    case 'createdAt': {
      const ms = task.createdAt?.toMillis?.();
      return typeof ms === 'number' ? ms : null;
    }
  }
}

export function sortColumnTasks(tasks: Task[], rules: SortRule[], names: Record<string, string> = {}): Task[] {
  const byPosition = (a: Task, b: Task) => a.position - b.position;
  if (rules.length === 0) return [...tasks].sort(byPosition);
  return [...tasks].sort((a, b) => {
    for (const rule of rules) {
      const va = sortValue(a, rule.field, names);
      const vb = sortValue(b, rule.field, names);
      if (va === vb) continue;
      if (va === null) return 1;
      if (vb === null) return -1;
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
      if (cmp !== 0) return rule.dir === 'asc' ? cmp : -cmp;
    }
    return byPosition(a, b);
  });
}

// "Sorted by priority, points" for the board tag.
export function describeSort(rules: SortRule[]): string {
  return rules.map((r) => fieldInfo(r.field)?.short ?? r.field).join(', ');
}

// Turning a field on adds it after the ones already on (it breaks ties);
// turning it off removes it.
export function toggleSortField(rules: SortRule[], field: SortField): SortRule[] {
  if (rules.some((r) => r.field === field)) return rules.filter((r) => r.field !== field);
  return [...rules, { field, dir: fieldInfo(field)?.defaultDir ?? 'asc' }];
}

export function flipSortDir(rules: SortRule[], field: SortField): SortRule[] {
  return rules.map((r) => (r.field === field ? { ...r, dir: r.dir === 'asc' ? 'desc' : 'asc' } : r));
}

export function moveSortRule(rules: SortRule[], field: SortField, delta: -1 | 1): SortRule[] {
  const i = rules.findIndex((r) => r.field === field);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= rules.length) return rules;
  const next = [...rules];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

const STORAGE_PREFIX = 'cadence.columnSort.';

export function loadColumnSort(boardId: string | null | undefined): SortRule[] {
  if (!boardId || typeof window === 'undefined') return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_PREFIX + boardId) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    return raw.filter((r): r is SortRule => {
      const ok =
        r && fieldInfo(r.field) !== undefined && (r.dir === 'asc' || r.dir === 'desc') && !seen.has(r.field);
      if (ok) seen.add(r.field);
      return Boolean(ok);
    });
  } catch {
    return [];
  }
}

export function saveColumnSort(boardId: string | null | undefined, rules: SortRule[]): void {
  if (!boardId || typeof window === 'undefined') return;
  try {
    if (rules.length === 0) window.localStorage.removeItem(STORAGE_PREFIX + boardId);
    else window.localStorage.setItem(STORAGE_PREFIX + boardId, JSON.stringify(rules));
  } catch {
    // storage full or blocked: the sort still works for this visit
  }
}
