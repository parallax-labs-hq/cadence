import { useMemo, useState, type ReactNode } from 'react';
import { AlertOctagon, Eye, Inbox, MessageSquare, Sparkles, CheckCircle2, ListTodo, X } from 'lucide-react';
import type { Board, Column, Task, TaskMessage } from '../types/kanban';
import { blockedReasonLabel } from '../lib/blocked';
import { buildDigest, buildMyWorkLists, type WorkItem } from '../lib/workViews';

interface MyWorkModalProps {
  uid: string;
  tasks: Task[];
  messages: TaskMessage[];
  boards: Map<string, Board>;
  columnsByBoard: Map<string, Column[]>;
  /** Start on the digest tab, showing changes since this time (ms). */
  initialTab: 'work' | 'digest';
  digestSince: number | null;
  onOpenTask: (boardId: string, taskId: string, focusChat?: boolean) => void;
  onClose: () => void;
}

const PRIORITY_DOT: Record<string, string> = {
  urgent: 'bg-red-500',
  high: 'bg-orange-500',
  medium: 'bg-amber-400',
  low: 'bg-slate-400',
};

function whenText(ms: number): string {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

function Row({ item, note, onOpen }: { item: WorkItem; note?: string; onOpen: () => void }) {
  const { task, board, column } = item;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="w-full text-left flex items-start gap-2.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
      >
        <span
          aria-hidden="true"
          className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${PRIORITY_DOT[task.priority] ?? 'bg-slate-400'}`}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-slate-900 dark:text-slate-100 truncate">{task.title}</span>
          <span className="block text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 break-words">
            {board.title} · {column.title}
            {task.dueDate ? ` · due ${task.dueDate}` : ''}
            {note ? ` · ${note}` : ''}
          </span>
        </span>
      </button>
    </li>
  );
}

function Section({
  icon,
  title,
  count,
  empty,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  empty?: string;
  children: ReactNode;
}) {
  if (count === 0 && !empty) return null;
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {icon}
        {title}
        <span className="tabular-nums">({count})</span>
      </h3>
      {count === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">{empty}</p>
      ) : (
        <ul className="space-y-1.5">{children}</ul>
      )}
    </section>
  );
}

/**
 * "My work": everything on you across all boards (cards to review, your blocked
 * cards, your assigned cards). "Since you were away": what changed while you
 * were gone. Opens on its own when you come back after a long gap.
 */
export function MyWorkModal({
  uid,
  tasks,
  messages,
  boards,
  columnsByBoard,
  initialTab,
  digestSince,
  onOpenTask,
  onClose,
}: MyWorkModalProps) {
  const [tab, setTab] = useState<'work' | 'digest'>(initialTab);
  const lists = useMemo(() => buildMyWorkLists(tasks, boards, columnsByBoard, uid), [tasks, boards, columnsByBoard, uid]);
  const since = digestSince ?? Date.now() - 24 * 3600 * 1000;
  const digest = useMemo(
    () => buildDigest(tasks, messages, boards, columnsByBoard, uid, since),
    [tasks, messages, boards, columnsByBoard, uid, since]
  );
  const open = (item: WorkItem, focusChat = false) => onOpenTask(item.board.id, item.task.id, focusChat);
  const workTotal = lists.toReview.length + lists.blocked.length + lists.assigned.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mywork-heading"
        className="w-full max-w-2xl max-h-[88vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Inbox className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 id="mywork-heading" className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              {tab === 'work' ? 'My work' : 'Since you were away'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close my work"
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div role="tablist" className="px-6 pt-3 flex gap-1 shrink-0">
          {(
            [
              ['work', `My work (${workTotal})`],
              ['digest', `Since you were away (${digest.total})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                tab === key
                  ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="px-6 py-4 overflow-y-auto space-y-5">
          {tab === 'work' ? (
            <>
              <Section
                icon={<Eye className="w-3.5 h-3.5" />}
                title="Waiting on your review"
                count={lists.toReview.length}
                empty="Nothing waiting on your review."
              >
                {lists.toReview.map((item) => (
                  <Row key={item.task.id} item={item} onOpen={() => open(item)} />
                ))}
              </Section>
              <Section
                icon={<AlertOctagon className="w-3.5 h-3.5 text-red-500" />}
                title="Your blocked cards"
                count={lists.blocked.length}
              >
                {lists.blocked.map((item) => (
                  <Row
                    key={item.task.id}
                    item={item}
                    note={`blocked: ${blockedReasonLabel(item.task.blockedReason)}${item.task.blockedNote ? `, ${item.task.blockedNote}` : ''}`}
                    onOpen={() => open(item)}
                  />
                ))}
              </Section>
              <Section
                icon={<ListTodo className="w-3.5 h-3.5" />}
                title="Assigned to you"
                count={lists.assigned.length}
                empty="No open cards assigned to you."
              >
                {lists.assigned.map((item) => (
                  <Row key={item.task.id} item={item} onOpen={() => open(item)} />
                ))}
              </Section>
            </>
          ) : (
            <>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Changes on your boards since {whenText(digest.since)}.
              </p>
              {digest.total === 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">Nothing changed while you were away.</p>
              )}
              <Section
                icon={<Eye className="w-3.5 h-3.5" />}
                title="Ready for your review"
                count={digest.readyForReview.length}
              >
                {digest.readyForReview.map((item) => (
                  <Row key={item.task.id} item={item} onOpen={() => open(item)} />
                ))}
              </Section>
              <Section
                icon={<MessageSquare className="w-3.5 h-3.5" />}
                title="New card chat"
                count={digest.chats.length}
              >
                {digest.chats.map((c) => (
                  <Row
                    key={c.item.task.id}
                    item={c.item}
                    note={`${c.count} new from ${c.from.join(', ')}: "${c.last.slice(0, 60)}${c.last.length > 60 ? '…' : ''}"`}
                    onOpen={() => open(c.item, true)}
                  />
                ))}
              </Section>
              <Section
                icon={<AlertOctagon className="w-3.5 h-3.5 text-red-500" />}
                title="Newly blocked"
                count={digest.blocked.length}
              >
                {digest.blocked.map((item) => (
                  <Row
                    key={item.task.id}
                    item={item}
                    note={`${blockedReasonLabel(item.task.blockedReason)}${item.task.blockedNote ? `: ${item.task.blockedNote}` : ''}`}
                    onOpen={() => open(item)}
                  />
                ))}
              </Section>
              <Section
                icon={<Sparkles className="w-3.5 h-3.5" />}
                title="New or changed for you"
                count={digest.newForYou.length}
              >
                {digest.newForYou.map((item) => (
                  <Row key={item.task.id} item={item} onOpen={() => open(item)} />
                ))}
              </Section>
              <Section
                icon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
                title="Finished"
                count={digest.finished.length}
              >
                {digest.finished.map((item) => (
                  <Row key={item.task.id} item={item} onOpen={() => open(item)} />
                ))}
              </Section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
