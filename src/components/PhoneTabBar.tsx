import type { ReactNode } from 'react';
import { Bell, Inbox, LayoutGrid, MessageSquare, Plus } from 'lucide-react';

interface PhoneTabBarProps {
  myWorkCount: number;
  chatCount: number;
  alertCount: number;
  /** Something blocked or a mention is waiting: the alert badge turns red. */
  alertUrgent: boolean;
  onOpenBoards: () => void;
  onOpenMyWork: () => void;
  /** Missing when this person can't add a card here. */
  onNewTask?: () => void;
  onOpenChats: () => void;
  onOpenAlerts: () => void;
}

function Tab({ label, count = 0, urgent = false, onClick, children }: {
  label: string;
  count?: number;
  urgent?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={count > 0 ? `${label}, ${count}` : label}
      className="relative flex-1 min-w-0 h-14 flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 active:bg-slate-100 dark:active:bg-slate-800"
    >
      <span className="relative">
        {children}
        {count > 0 && (
          <span
            className={`absolute -top-1.5 left-3 min-w-4 h-4 px-1 rounded-full text-white text-[10px] font-semibold leading-4 text-center tabular-nums ${
              urgent ? 'bg-red-600' : 'bg-blue-600'
            }`}
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

/** Phones only: the main buttons, within thumb reach at the bottom of the screen. */
export function PhoneTabBar(props: PhoneTabBarProps) {
  return (
    <nav
      aria-label="Main"
      // Spacefast's own floating toolbar hides while this bar is on screen, so it can't cover it.
      data-spacefast-suspend
      className="sm:hidden shrink-0 flex items-stretch border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pb-[env(safe-area-inset-bottom)]"
    >
      <Tab label="Boards" onClick={props.onOpenBoards}>
        <LayoutGrid className="w-5 h-5" />
      </Tab>
      <Tab label="My work" count={props.myWorkCount} onClick={props.onOpenMyWork}>
        <Inbox className="w-5 h-5" />
      </Tab>
      {props.onNewTask && (
        <div className="flex-1 flex items-center justify-center">
          <button
            type="button"
            onClick={props.onNewTask}
            aria-label="New task"
            className="w-12 h-11 flex items-center justify-center rounded-xl text-white bg-blue-600 active:bg-blue-700"
          >
            <Plus className="w-6 h-6" />
          </button>
        </div>
      )}
      <Tab label="Chats" count={props.chatCount} onClick={props.onOpenChats}>
        <MessageSquare className="w-5 h-5" />
      </Tab>
      <Tab label="Alerts" count={props.alertCount} urgent={props.alertUrgent} onClick={props.onOpenAlerts}>
        <Bell className="w-5 h-5" />
      </Tab>
    </nav>
  );
}
