// Modals and secondary views load on demand so the first page load stays
// small. Each export keeps the original component's name and props; a
// Suspense boundary renders nothing while its code downloads (usually
// a few milliseconds after the first click).
import { lazy, Suspense, type ComponentProps, type ComponentType } from 'react';

function lazyNamed<M extends Record<string, unknown>, K extends keyof M & string>(
  load: () => Promise<M>,
  name: K
) {
  type C = M[K] extends ComponentType<infer P> ? ComponentType<P> : never;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Lazy = lazy(async () => ({ default: (await load())[name] as ComponentType<any> }));
  function Wrapped(props: ComponentProps<C>) {
    return (
      <Suspense fallback={null}>
        <Lazy {...(props as Record<string, unknown>)} />
      </Suspense>
    );
  }
  Wrapped.displayName = `Lazy(${name})`;
  return Wrapped;
}

export const ActivityModal = lazyNamed(() => import('./ActivityModal'), 'ActivityModal');
export const AdminPage = lazyNamed(() => import('./AdminPage'), 'AdminPage');
export const AllChatsModal = lazyNamed(() => import('./AllChatsModal'), 'AllChatsModal');
export const BlockStatsModal = lazyNamed(() => import('./BlockStatsModal'), 'BlockStatsModal');
export const BoardModal = lazyNamed(() => import('./BoardModal'), 'BoardModal');
export const BoardBackgroundModal = lazyNamed(() => import('./BoardBackgroundModal'), 'BoardBackgroundModal');
export const CalendarTimelineView = lazyNamed(() => import('./CalendarTimelineView'), 'CalendarTimelineView');
export const ColumnSettingsModal = lazyNamed(() => import('./ColumnSettingsModal'), 'ColumnSettingsModal');
export const CreateTaskModal = lazyNamed(() => import('./CreateTaskModal'), 'CreateTaskModal');
export const DocsModal = lazyNamed(() => import('./DocsModal'), 'DocsModal');
export const JoinBoardModal = lazyNamed(() => import('./JoinBoardModal'), 'JoinBoardModal');
export const MyWorkModal = lazyNamed(() => import('./MyWorkModal'), 'MyWorkModal');
export const NotificationsModal = lazyNamed(() => import('./NotificationsModal'), 'NotificationsModal');
export const ShareBoardModal = lazyNamed(() => import('./ShareBoardModal'), 'ShareBoardModal');
export const SprintsModal = lazyNamed(() => import('./SprintsModal'), 'SprintsModal');
export const TaskDetailModal = lazyNamed(() => import('./TaskDetailModal'), 'TaskDetailModal');
export const ThemeSettingsModal = lazyNamed(() => import('./ThemeSettingsModal'), 'ThemeSettingsModal');
