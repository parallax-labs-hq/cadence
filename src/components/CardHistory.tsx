import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { subscribeBoardActivity } from '../lib/kanbanService';
import type { ActivityEntry } from '../types/kanban';

const ACTION_TEXT: Record<string, string> = {
  created: 'created the card',
  moved: 'moved it',
  edited: 'edited it',
  completed: 'marked it complete',
  reopened: 'reopened it',
  assigned: 'changed the assignee',
  reviewer_set: 'set the reviewer',
  reviewed: 'marked it reviewed',
  unreviewed: 'took back the review',
  deleted: 'deleted it',
  blocked: 'flagged it blocked',
  unblocked: 'cleared the block',
};

function when(entry: ActivityEntry): string {
  const d = entry.createdAt?.toDate?.();
  if (!d) return 'just now';
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** This card's own history, from the board activity log (newest first). */
export function CardHistory({ boardId, taskId, className = '' }: { boardId: string; taskId: string; className?: string }) {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const unsub = subscribeBoardActivity(
      boardId,
      (all) => setEntries(all.filter((e) => e.taskId === taskId)),
      () => setEntries([])
    );
    return () => unsub();
  }, [boardId, taskId]);

  const shown = entries ? (showAll ? entries : entries.slice(0, 6)) : [];
  return (
    <div className={`pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 ${className}`}>
      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
        <History className="w-3.5 h-3.5" />
        History
      </div>
      {entries === null ? (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">No recorded changes yet.</p>
      ) : (
        <ol className="space-y-1">
          {shown.map((e) => (
            <li key={e.id} className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
              <span className="font-medium text-slate-800 dark:text-slate-200">{e.actorName}</span>{' '}
              {ACTION_TEXT[e.action] ?? e.action}
              {e.detail ? <span className="text-slate-500 dark:text-slate-400">: {e.detail}</span> : null}
              <span className="text-slate-400 dark:text-slate-500"> · {when(e)}</span>
            </li>
          ))}
        </ol>
      )}
      {entries && entries.length > 6 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
        >
          {showAll ? 'Show less' : `Show all ${entries.length}`}
        </button>
      )}
    </div>
  );
}
