import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent , type TouchEvent as ReactTouchEvent } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  AlertOctagon,
  BarChart3,
  AtSign,
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  Image as ImageIcon,
  Menu,
  MoreHorizontal,
  History,
  Inbox,
  Target,
  MessageSquare,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Undo2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AccessDeniedView } from './components/AccessDeniedView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { KanbanColumn } from './components/KanbanColumn';
import {
  BlockStatsModal,
  ActivityModal,
  MyWorkModal,
  AdminPage,
  AllChatsModal,
  BoardBackgroundModal,
  BoardModal,
  CalendarTimelineView,
  ColumnSettingsModal,
  CreateTaskModal,
  DocsModal,
  JoinBoardModal,
  NotificationsModal,
  ShareBoardModal,
  SprintsModal,
  TaskDetailModal,
  ThemeSettingsModal,
} from './components/lazy';
import { Sidebar } from './components/Sidebar';
import { SignInView } from './components/SignInView';
import { buildTaskNotifications } from './lib/notifications';
import { getMentionsSeenAt, mentionsOf } from './lib/mentions';
import { canTickSubtask } from './lib/checklist';
import { buildBlockedAlerts, getBlockedSeenAt } from './lib/blocked';
import { BlockedStrip } from './components/BlockedStrip';
import {
  buildUnlockedItems,
  checkPrereqGate,
  computeGatedColumnIds,
  getSeenUnlockKeys,
  getWaitingState,
  isGateListStale,
} from './lib/prerequisites';
import { sprintProgress } from './lib/sprints';
import { buildMyWork } from './lib/myWork';
import { DIGEST_GAP_MS, loadLastSeen, saveLastSeen } from './lib/workViews';
import {
  SORT_FIELDS,
  describeSort,
  flipSortDir,
  loadColumnSort,
  moveSortRule,
  saveColumnSort,
  sortColumnTasks,
  toggleSortField,
  type SortRule,
} from './lib/columnSort';
import { usePhoneBack } from './lib/usePhoneBack';
import { PhoneTabBar } from './components/PhoneTabBar';
import { phoneBackgroundVars } from './lib/backgroundPlacement';
import { resolveSafeBoardBackgroundUrl } from './lib/boardBackgrounds';
import { auth } from './lib/firebase';
import {
  applyFontsToDocument,
  loadStoredFonts,
  saveStoredFonts,
  type FontPreferences,
} from './lib/themeFonts';
import {
  applyPaletteToDocument,
  loadStoredPalettes,
  saveStoredPalettes,
  type AppColorPalettes,
} from './lib/themePalette';
import {
  applyEffectToDocument,
  isUiEffect,
  loadStoredEffect,
  saveStoredEffect,
  type UiEffect,
} from './lib/themeEffects';
import {
  checkIsAdmin,
  checkUserWhitelistAccess,
  claimPendingBoardGrants,
  createColumn,
  createTask,
  ensureUserAndStarterWorkspace,
  getTodayDateKey,
  moveTask,
  redeemAccessCode,
  redeemBoardInvite,
  resolveBoardCode,
  subscribeAccessibleBoards,
  subscribeAllBoardsMessages,
  subscribeAllBoardsTasks,
  subscribeAllBoardsColumns,
  subscribeBoardBackgrounds,
  subscribeBoardMembers,
  subscribeBoardMessages,
  subscribeSprints,
  subscribeMyBoardRoles,
  setBoardPrereqGate,
  subscribeBoardSubtasks,
  subscribeMyNotifications,
  deleteMyNotification,
  subscribeColumns,
  subscribeMyWhitelistEntry,
  subscribeTasks,
  subscribeUserProfile,
  toggleSubtaskCompleted,
  toggleTaskCompleted,
  tryWhitelistFromBoardInvite,
  updateUserActiveBoard,
  updateUserBoardOrder,
  updateUserEffect,
  updateUserTheme,
  updateBoardAnimation,
} from './lib/kanbanService';
import type { BoardAnimationPanelProps } from './components/BoardAnimationSettings';
import { BoardAnimationLayer } from './components/BoardAnimationLayer';
import { parseColumnColorToRgb } from './lib/colorUtils';
import { BackgroundEggLayer } from './components/BackgroundEggLayer';
import { eggsOnHere, getBackgroundEgg, prefersReducedMotion, setEggsOnHere } from './lib/backgroundEggs';
import {
  backgroundSupportsFiles,
  getBoardAnimation,
  isAnimationPausedHere,
  lowPowerReason,
  setAnimationPausedHere,
  type BoardAnimationSettings,
} from './lib/boardAnimation';
import {
  CODE_REGEX,
  hasAssignPermission,
  isColumnReviewGated,
  LIMITS,
  resolveRoleFromPermissions,
  type Board,
  type BoardBackground,
  type BoardMember,
  type BoardRole,
  type Column,
  type PendingBoardJoinTarget,
  type Priority,
  type Subtask,
  type UserNotification,
  type Task,
  type Sprint,
  type TaskMessage,
  type ThemeMode,
  type UserProfile,
} from './types/kanban';

function computeInsertPosition(sortedTasks: Task[], insertIndex: number): number {
  if (sortedTasks.length === 0) return 1000;
  if (insertIndex <= 0) {
    return Math.max(1, sortedTasks[0].position / 2);
  }
  if (insertIndex >= sortedTasks.length) {
    return Math.min(LIMITS.POSITION_MAX, sortedTasks[sortedTasks.length - 1].position + 1000);
  }
  const prev = sortedTasks[insertIndex - 1].position;
  const next = sortedTasks[insertIndex].position;
  return (prev + next) / 2;
}

const PENDING_ACCESS_STORAGE_KEY = 'cadence_pending_access';
const PENDING_JOIN_STORAGE_KEY = 'cadence_pending_join';
const BOARD_ZOOM_STORAGE_KEY = 'cadence_board_zoom';
const BOARD_ZOOM_MIN = 50;
const BOARD_ZOOM_MAX = 160;
const BOARD_ZOOM_STEP = 10;
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'cadence_sidebar_collapsed';
const COLUMN_WIDTH_STORAGE_KEY = 'cadence_column_width';
// v2: the old key was saved as 'false' for everyone, before one column became the default.
const PHONE_ONE_COLUMN_STORAGE_KEY = 'cadence_phone_one_column_v2';

// Column widths for big monitors and projectors. "fill" shares the screen.
const COLUMN_WIDTHS = [
  { key: 'normal', label: 'Normal columns', cls: 'w-[320px] shrink-0' },
  { key: 'wide', label: 'Wide columns', cls: 'w-[420px] shrink-0' },
  { key: 'wider', label: 'Extra wide columns', cls: 'w-[540px] shrink-0' },
  { key: 'fill', label: 'Fill the screen', cls: 'flex-1 min-w-[280px]' },
] as const;
type ColumnWidthKey = (typeof COLUMN_WIDTHS)[number]['key'];

function loadStoredColumnWidth(): ColumnWidthKey {
  if (typeof window === 'undefined') return 'normal';
  const raw = window.localStorage.getItem(COLUMN_WIDTH_STORAGE_KEY);
  return COLUMN_WIDTHS.some((w) => w.key === raw) ? (raw as ColumnWidthKey) : 'normal';
}

function loadStoredBoardZoom(): number {
  if (typeof window === 'undefined') return 100;
  const raw = Number(window.localStorage.getItem(BOARD_ZOOM_STORAGE_KEY));
  if (!Number.isFinite(raw) || raw < BOARD_ZOOM_MIN || raw > BOARD_ZOOM_MAX) {
    return 100;
  }
  return Math.round(raw / BOARD_ZOOM_STEP) * BOARD_ZOOM_STEP;
}

function loadStoredSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
}

function readStoredPendingJoin(): PendingBoardJoinTarget | null {
  if (typeof window === 'undefined') return null;
  const raw = window.sessionStorage.getItem(PENDING_JOIN_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      boardId?: unknown;
      inviteId?: unknown;
      boardCode?: unknown;
    };
    if (
      typeof parsed.boardCode === 'string' &&
      CODE_REGEX.test(parsed.boardCode.trim().toUpperCase())
    ) {
      return { boardCode: parsed.boardCode.trim().toUpperCase() };
    }
    if (
      typeof parsed.boardId === 'string' &&
      typeof parsed.inviteId === 'string' &&
      parsed.boardId &&
      parsed.inviteId
    ) {
      return { boardId: parsed.boardId, inviteId: parsed.inviteId };
    }
  } catch {
    // ignore malformed session storage
  }
  return null;
}

function readInitialInviteParams(): {
  accessCode: string | null;
  boardInvite: PendingBoardJoinTarget | null;
} {
  if (typeof window === 'undefined') {
    return { accessCode: null, boardInvite: null };
  }

  const params = new URLSearchParams(window.location.search);
  let mutatedUrl = false;

  const fromUrlAccess = params.get('access')?.trim().toUpperCase();
  if (fromUrlAccess) {
    window.sessionStorage.setItem(PENDING_ACCESS_STORAGE_KEY, fromUrlAccess);
    params.delete('access');
    mutatedUrl = true;
  }

  const rawJoin = params.get('join')?.trim() ?? '';
  const rawCode = params.get('code')?.trim() ?? '';
  let parsedBoardInvite: PendingBoardJoinTarget | null = null;
  if (rawJoin && rawCode) {
    parsedBoardInvite = { boardId: rawJoin, inviteId: rawCode };
  } else if (rawJoin && rawJoin.includes(':')) {
    const [b, c] = rawJoin.split(':').map((s) => s.trim());
    if (b && c) parsedBoardInvite = { boardId: b, inviteId: c };
  } else if (rawJoin && CODE_REGEX.test(rawJoin.toUpperCase())) {
    parsedBoardInvite = { boardCode: rawJoin.toUpperCase() };
  }
  if (parsedBoardInvite) {
    window.sessionStorage.setItem(PENDING_JOIN_STORAGE_KEY, JSON.stringify(parsedBoardInvite));
    params.delete('join');
    params.delete('code');
    mutatedUrl = true;
  }

  if (mutatedUrl) {
    const remaining = params.toString();
    const nextUrl = remaining
      ? `${window.location.pathname}?${remaining}`
      : window.location.pathname;
    window.history.replaceState({}, '', nextUrl);
  }

  return {
    accessCode: fromUrlAccess || window.sessionStorage.getItem(PENDING_ACCESS_STORAGE_KEY) || null,
    boardInvite: parsedBoardInvite || readStoredPendingJoin(),
  };
}

function WorkspaceApp() {
  const initialInvites = useMemo(() => readInitialInviteParams(), []);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isBootstrapAdmin, setIsBootstrapAdmin] = useState(false);
  const [canCreateBoards, setCanCreateBoards] = useState(false);
  const [accessStatus, setAccessStatus] = useState<'checking' | 'granted' | 'denied'>('checking');
  const [accessSuspended, setAccessSuspended] = useState(false);
  const [accessGateError, setAccessGateError] = useState<string | null>(null);
  const [pendingAccessCode, setPendingAccessCode] = useState<string | null>(initialInvites.accessCode);
  const [pendingBoardInvite, setPendingBoardInvite] =
    useState<PendingBoardJoinTarget | null>(initialInvites.boardInvite);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspacePage, setWorkspacePage] = useState<'workspace' | 'admin'>('workspace');
  const [asyncError, setAsyncError] = useState<Error | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [boards, setBoards] = useState<Board[]>([]);
  const [optimisticBoardOrder, setOptimisticBoardOrder] = useState<string[] | null>(null);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [columns, setColumns] = useState<Column[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [members, setMembers] = useState<BoardMember[]>([]);
  const [boardMessages, setBoardMessages] = useState<TaskMessage[]>([]);
  const [subtasksByTask, setSubtasksByTask] = useState<Record<string, Subtask[]>>({});
  const [allMessages, setAllMessages] = useState<TaskMessage[]>([]);
  const [checklistNotes, setChecklistNotes] = useState<UserNotification[]>([]);
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  const [allColumns, setAllColumns] = useState<Map<string, Column[]>>(() => new Map());
  const [boardBackgrounds, setBoardBackgrounds] = useState<BoardBackground[]>([]);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('cadence_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    }
    return 'light';
  });
  const [palettes, setPalettes] = useState<AppColorPalettes>(() => loadStoredPalettes());
  const [fonts, setFonts] = useState<FontPreferences>(() => loadStoredFonts());
  const [uiEffect, setUiEffect] = useState<UiEffect>(() => loadStoredEffect());
  const [themeSettingsOpen, setThemeSettingsOpen] = useState(false);

  // Filters, search & view mode
  const [viewMode, setViewMode] = useState<'board' | 'calendar'>('board');
  const [boardZoom, setBoardZoom] = useState<number>(() => loadStoredBoardZoom());
  const [columnWidth, setColumnWidth] = useState<ColumnWidthKey>(() => loadStoredColumnWidth());
  const [phoneOneColumn, setPhoneOneColumn] = useState<boolean>(
    () => typeof window !== 'undefined' && window.localStorage.getItem(PHONE_ONE_COLUMN_STORAGE_KEY) !== 'false'
  );
  const [phoneColumnIndex, setPhoneColumnIndex] = useState(0);
  const [phoneSlide, setPhoneSlide] = useState('');
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | Priority>('all');
  const [hideCompleted, setHideCompleted] = useState(false);
  const [myTasksOnly, setMyTasksOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // "Sort by" rules for the columns (Filters menu); empty = manual drag order.
  const [columnSort, setColumnSort] = useState<SortRule[]>([]);
  const filtersMenuRef = useRef<HTMLDivElement | null>(null);
  const boardCanvasRef = useRef<HTMLElement | null>(null);
  const [animationPausedHere, setAnimationPausedHereState] = useState<boolean>(() => isAnimationPausedHere());
  const [eggsHere, setEggsHereState] = useState<boolean>(() => eggsOnHere());

  // Modals & UI drawers
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [headerMoreOpen, setHeaderMoreOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    loadStoredSidebarCollapsed()
  );
  const [managerBgOpen, setManagerBgOpen] = useState(false);
  const [boardModalState, setBoardModalState] = useState<{
    mode: 'create' | 'edit';
    board?: Board;
    createTab?: 'template' | 'clone' | 'import';
    cloneSourceBoardId?: string;
  } | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [allChatsOpen, setAllChatsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [blockStatsOpen, setBlockStatsOpen] = useState(false);
  const [sprintsOpen, setSprintsOpen] = useState(false);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  // 'all' | 'backlog' | a sprint id
  const [sprintFilter, setSprintFilter] = useState<string>('all');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  // "My work" page / "Since you were away" digest (one modal, two tabs).
  const [myWorkState, setMyWorkState] = useState<{ tab: 'work' | 'digest'; since: number | null } | null>(null);
  const digestCheckedRef = useRef(false);
  const [notificationsTab, setNotificationsTab] = useState<'alerts' | 'mentions' | 'blocked'>('alerts');
  const [myBoardRoles, setMyBoardRoles] = useState<Record<string, BoardRole>>({});
  // Re-evaluated every minute so blocked cards escalate while the app is open.
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [docsOpen, setDocsOpen] = useState(false);
  const [joinModalState, setJoinModalState] = useState<{
    boardId?: string;
    inviteId?: string;
    boardCode?: string;
    initialError?: string;
  } | null>(null);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskModalFocusChat, setTaskModalFocusChat] = useState(false);
  const [pendingOpenTask, setPendingOpenTask] = useState<{
    boardId: string;
    taskId: string;
    focusChat: boolean;
  } | null>(null);
  const [editingColumnId, setEditingColumnId] = useState<string | null>(null);

  // Add column inline composer
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumnTitle, setNewColumnTitle] = useState('');
  const [savingColumn, setSavingColumn] = useState(false);

  // Drag state
  const [draggedTask, setDraggedTask] = useState<Task | null>(null);
  const [dropTarget, setDropTarget] = useState<{ columnId: string; index: number } | null>(null);

  // Checklist auto-move undo toast
  const [autoMoveToast, setAutoMoveToast] = useState<{
    id: string;
    boardId: string;
    taskId: string;
    taskTitle: string;
    fromColumnId: string;
    fromColumnTitle: string;
    fromPosition: number;
    toColumnId: string;
    toColumnTitle: string;
  } | null>(null);

  useEffect(() => {
    if (!autoMoveToast) return;
    const timer = window.setTimeout(() => {
      setAutoMoveToast(null);
    }, 7000);
    return () => window.clearTimeout(timer);
  }, [autoMoveToast]);

  const [reviewBlockToast, setReviewBlockToast] = useState<{
    id: string;
    taskId: string;
    taskTitle: string;
    targetColumnTitle: string;
    reason: 'move' | 'automove' | 'prereq';
    /** Prerequisite gate: how many tasks it waits on, and a manager override. */
    waitingCount?: number;
    override?: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    if (!reviewBlockToast) return;
    const timer = window.setTimeout(() => {
      setReviewBlockToast(null);
    }, 7000);
    return () => window.clearTimeout(timer);
  }, [reviewBlockToast]);

  // Sync theme, active mode color palette & fonts to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('cadence_theme', theme);
    applyPaletteToDocument(palettes, theme);
  }, [theme, palettes]);

  // Sync the UI effect (glass, neon, ...) to <html>; localStorage caches it for first paint.
  useEffect(() => {
    applyEffectToDocument(uiEffect);
    saveStoredEffect(uiEffect);
  }, [uiEffect]);

  useEffect(() => {
    applyFontsToDocument(fonts);
  }, [fonts]);

  useEffect(() => {
    window.localStorage.setItem(BOARD_ZOOM_STORAGE_KEY, String(boardZoom));
  }, [boardZoom]);

  useEffect(() => {
    window.localStorage.setItem(COLUMN_WIDTH_STORAGE_KEY, columnWidth);
  }, [columnWidth]);

  useEffect(() => {
    window.localStorage.setItem(PHONE_ONE_COLUMN_STORAGE_KEY, String(phoneOneColumn));
  }, [phoneOneColumn]);

  useEffect(() => {
    window.localStorage.setItem(
      SIDEBAR_COLLAPSED_STORAGE_KEY,
      sidebarCollapsed ? 'true' : 'false'
    );
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (!filtersOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (filtersMenuRef.current && !filtersMenuRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFiltersOpen(false);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [filtersOpen]);

  const verifyAndProvisionUser = async (
    nextUser: User,
    autoRedeemCode: string | null,
    autoJoinInvite: PendingBoardJoinTarget | null
  ) => {
    setAccessStatus('checking');
    setAccessSuspended(false);
    setAccessGateError(null);
    setWorkspaceReady(false);

    const adminStatus = await checkIsAdmin(nextUser);
    let wlStatus = await checkUserWhitelistAccess(nextUser, adminStatus.isAdmin);

    let resolvedAutoJoin: { boardId: string; inviteId: string } | null = null;
    let autoJoinResolutionError: string | null = null;
    if (autoJoinInvite) {
      if (autoJoinInvite.boardId && autoJoinInvite.inviteId) {
        resolvedAutoJoin = {
          boardId: autoJoinInvite.boardId,
          inviteId: autoJoinInvite.inviteId,
        };
      } else if (autoJoinInvite.boardCode) {
        try {
          const mapped = await resolveBoardCode(autoJoinInvite.boardCode);
          resolvedAutoJoin = { boardId: mapped.boardId, inviteId: mapped.inviteId };
        } catch (resolveErr) {
          autoJoinResolutionError =
            resolveErr instanceof Error
              ? resolveErr.message
              : 'Board invite code is invalid or no longer active.';
        }
      }
    }

    if (!wlStatus.allowed && !wlStatus.suspended && autoRedeemCode) {
      try {
        const redeemed = await redeemAccessCode(nextUser, autoRedeemCode);
        window.sessionStorage.removeItem(PENDING_ACCESS_STORAGE_KEY);
        setPendingAccessCode(null);
        wlStatus = {
          allowed: true,
          suspended: false,
          canCreateBoards: redeemed.canCreateBoards,
          email: wlStatus.email,
        };
      } catch (redeemErr) {
        setAccessGateError(
          redeemErr instanceof Error ? redeemErr.message : 'Unable to redeem access code.'
        );
      }
    } else if (wlStatus.allowed && autoRedeemCode) {
      window.sessionStorage.removeItem(PENDING_ACCESS_STORAGE_KEY);
      setPendingAccessCode(null);
    }

    if (!wlStatus.allowed && !wlStatus.suspended && autoJoinInvite) {
      if (resolvedAutoJoin) {
        try {
          const onboarded = await tryWhitelistFromBoardInvite(
            nextUser,
            resolvedAutoJoin.boardId,
            resolvedAutoJoin.inviteId
          );
          wlStatus = {
            allowed: true,
            suspended: false,
            canCreateBoards: onboarded.canCreateBoards,
            email: onboarded.email,
          };
        } catch (inviteErr) {
          window.sessionStorage.removeItem(PENDING_JOIN_STORAGE_KEY);
          setPendingBoardInvite(null);
          setAccessGateError(
            inviteErr instanceof Error ? inviteErr.message : 'Unable to join via board invite link.'
          );
        }
      } else if (autoJoinResolutionError) {
        window.sessionStorage.removeItem(PENDING_JOIN_STORAGE_KEY);
        setPendingBoardInvite(null);
        setAccessGateError(autoJoinResolutionError);
      }
    }

    if (!wlStatus.allowed) {
      setIsAdmin(false);
      setIsBootstrapAdmin(false);
      setCanCreateBoards(false);
      setAccessSuspended(wlStatus.suspended);
      setAccessStatus('denied');
      setWorkspaceReady(false);
      return;
    }

    const effectiveCanCreateBoards = adminStatus.isAdmin || wlStatus.canCreateBoards;
    const ensured = await ensureUserAndStarterWorkspace(nextUser, effectiveCanCreateBoards);

    // Automatically convert any pre-assigned email board grants into live memberships
    const claimedBoardIds = await claimPendingBoardGrants(nextUser);

    let targetBoardId = ensured.activeBoardId || '';

    // Auto-redeem any pending ?join= board code or invite link directly into the board
    if (autoJoinInvite) {
      if (resolvedAutoJoin) {
        try {
          const res = await redeemBoardInvite(
            nextUser,
            resolvedAutoJoin.boardId,
            resolvedAutoJoin.inviteId
          );
          targetBoardId = res.boardId;
          await updateUserActiveBoard(nextUser.uid, res.boardId).catch(() => {});
        } catch (joinErr) {
          setJoinModalState({
            boardId: resolvedAutoJoin.boardId,
            inviteId: resolvedAutoJoin.inviteId,
            boardCode: autoJoinInvite.boardCode,
            initialError:
              joinErr instanceof Error ? joinErr.message : 'Unable to join shared board.',
          });
        } finally {
          window.sessionStorage.removeItem(PENDING_JOIN_STORAGE_KEY);
          setPendingBoardInvite(null);
        }
      } else if (autoJoinResolutionError) {
        window.sessionStorage.removeItem(PENDING_JOIN_STORAGE_KEY);
        setPendingBoardInvite(null);
        setJoinModalState({
          boardCode: autoJoinInvite.boardCode,
          initialError: autoJoinResolutionError,
        });
      }
    }

    if (!targetBoardId && claimedBoardIds.length > 0) {
      targetBoardId = claimedBoardIds[0];
    }

    const effectiveProfile =
      targetBoardId && ensured.activeBoardId !== targetBoardId
        ? { ...ensured, activeBoardId: targetBoardId }
        : ensured;

    setProfile(effectiveProfile);
    setIsAdmin(adminStatus.isAdmin);
    setIsBootstrapAdmin(adminStatus.isBootstrapAdmin);
    setCanCreateBoards(effectiveCanCreateBoards);
    setAccessSuspended(false);
    setAccessGateError(null);
    setAccessStatus('granted');
    if (effectiveProfile.theme) setTheme(effectiveProfile.theme);
    setUiEffect(isUiEffect(effectiveProfile.effect) ? effectiveProfile.effect : 'none');
    if (targetBoardId) setActiveBoardId(targetBoardId);
    setWorkspaceReady(true);
  };

  // Listen to Firebase Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setWorkspaceReady(false);
      setWorkspacePage('workspace');

      if (!nextUser) {
        setIsAdmin(false);
        setIsBootstrapAdmin(false);
        setCanCreateBoards(false);
        setAccessStatus('checking');
        setAccessSuspended(false);
        setAccessGateError(null);
        setProfile(null);
        setBoards([]);
        setActiveBoardId(null);
        setColumns([]);
        setTasks([]);
        setMembers([]);
        setBoardMessages([]);
        setSubtasksByTask({});
        setAllMessages([]);
        setAllTasks([]);
        setBoardBackgrounds([]);
        return;
      }

      try {
        const storedCode = window.sessionStorage.getItem(PENDING_ACCESS_STORAGE_KEY);
        const storedJoin = readStoredPendingJoin();
        await verifyAndProvisionUser(
          nextUser,
          storedCode || pendingAccessCode,
          storedJoin || pendingBoardInvite
        );
      } catch (err) {
        setAsyncError(err instanceof Error ? err : new Error(String(err)));
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to profile, accessible boards, and admin-curated board backgrounds once workspace is provisioned
  useEffect(() => {
    if (!user || !workspaceReady) return;
    const unsubProfile = subscribeUserProfile(user.uid, (p) => {
      if (p) {
        setProfile(p);
        setTheme(p.theme);
        setUiEffect(isUiEffect(p.effect) ? p.effect : 'none');
        setOptimisticBoardOrder(null);
      }
    });
    const unsubBoards = subscribeAccessibleBoards(user.uid, isBootstrapAdmin, (nextBoards) => {
      setBoards(nextBoards);
      setActiveBoardId((prev) => {
        if (prev && nextBoards.some((b) => b.id === prev)) return prev;
        const preferred =
          profile?.activeBoardId && nextBoards.some((b) => b.id === profile.activeBoardId)
            ? profile.activeBoardId
            : nextBoards.find((b) => b.status === 'active')?.id ?? nextBoards[0]?.id ?? null;
        return preferred;
      });
    });
    const unsubBackgrounds = subscribeBoardBackgrounds(setBoardBackgrounds);

    return () => {
      unsubProfile();
      unsubBoards();
      unsubBackgrounds();
    };
  }, [user, workspaceReady, isBootstrapAdmin]);

  useEffect(() => {
    const id = window.setInterval(() => setClockNow(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  // My role on each shared board (for Board Manager blocked-card alerts)
  useEffect(() => {
    if (!user || !workspaceReady) {
      setMyBoardRoles({});
      return;
    }
    return subscribeMyBoardRoles(user.uid, setMyBoardRoles);
  }, [user, workspaceReady]);

  // Keep whitelist status & canCreateBoards permission in sync in real time
  useEffect(() => {
    if (!user || !workspaceReady || isAdmin || !user.email) return;
    const unsubWhitelist = subscribeMyWhitelistEntry(user.email, (entry) => {
      if (!entry || !entry.active) {
        setCanCreateBoards(false);
        setWorkspaceReady(false);
        setAccessSuspended(Boolean(entry && !entry.active));
        setAccessStatus('denied');
        return;
      }
      setCanCreateBoards(entry.canCreateBoards === true);
    });
    return () => unsubWhitelist();
  }, [user, workspaceReady, isAdmin]);

  // My inbox (checklist items teammates assigned to me). One small listener per user.
  useEffect(() => {
    if (!user || !workspaceReady) {
      setChecklistNotes([]);
      return;
    }
    return subscribeMyNotifications(user.uid, setChecklistNotes);
  }, [user, workspaceReady]);

  // Subscribe to all task chats & tasks across accessible boards for top-bar hubs
  useEffect(() => {
    if (!user || !workspaceReady) {
      setAllMessages([]);
      setAllTasks([]);
      setAllColumns(new Map());
      return;
    }
    const unsubAllMessages = subscribeAllBoardsMessages(boards, setAllMessages);
    const unsubAllTasks = subscribeAllBoardsTasks(boards, setAllTasks);
    const unsubAllColumns = subscribeAllBoardsColumns(boards, setAllColumns);
    return () => {
      unsubAllMessages();
      unsubAllTasks();
      unsubAllColumns();
    };
  }, [user, workspaceReady, boards]);

  // Subscribe to columns, tasks, members, and messages for active board
  useEffect(() => {
    if (!user || !workspaceReady || !activeBoardId) {
      setColumns([]);
      setTasks([]);
      setMembers([]);
      setBoardMessages([]);
      setSubtasksByTask({});
      return;
    }

    const unsubCols = subscribeColumns(activeBoardId, setColumns);
    const unsubTasks = subscribeTasks(activeBoardId, setTasks);
    const unsubMembers = subscribeBoardMembers(activeBoardId, setMembers);
    const unsubMessages = subscribeBoardMessages(activeBoardId, setBoardMessages);
    const unsubSprints = subscribeSprints(activeBoardId, setSprints);
    return () => {
      unsubCols();
      unsubTasks();
      unsubMembers();
      unsubMessages();
      unsubSprints();
    };
  }, [user, workspaceReady, activeBoardId]);

  // Sprint filter belongs to one board.
  useEffect(() => {
    setSprintFilter('all');
    if (!activeBoardId) setSprints([]);
  }, [activeBoardId]);

  const selectedSprint = useMemo(
    () => sprints.find((s) => s.id === sprintFilter) ?? null,
    [sprints, sprintFilter]
  );

  const taskIdsKey = useMemo(() => tasks.map((t) => t.id).sort().join(','), [tasks]);

  // Subscribe to checklist subtasks for active board tasks
  useEffect(() => {
    if (!user || !workspaceReady || !activeBoardId || !taskIdsKey) {
      setSubtasksByTask({});
      return;
    }
    const taskIds = taskIdsKey.split(',').filter(Boolean);
    const unsub = subscribeBoardSubtasks(activeBoardId, taskIds, setSubtasksByTask);
    return () => unsub();
  }, [user, workspaceReady, activeBoardId, taskIdsKey]);

  // Resolve cross-board task navigation from All Chats / Notifications modal
  useEffect(() => {
    if (!pendingOpenTask) return;
    if (activeBoardId === pendingOpenTask.boardId && tasks.some((t) => t.id === pendingOpenTask.taskId)) {
      setSelectedTaskId(pendingOpenTask.taskId);
      setTaskModalFocusChat(pendingOpenTask.focusChat);
      setPendingOpenTask(null);
    }
  }, [pendingOpenTask, activeBoardId, tasks]);

  if (asyncError) {
    throw asyncError;
  }

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) ?? null,
    [boards, activeBoardId]
  );

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId]
  );

  const editingColumn = useMemo(
    () => columns.find((c) => c.id === editingColumnId) ?? null,
    [columns, editingColumnId]
  );

  // Compute caller's effective permissions on activeBoard
  const effectivePermissions = useMemo(() => {
    if (!activeBoard || !user) {
      return {
        canCreateTasks: false,
        canEditTasks: false,
        canDeleteTasks: false,
        canManageColumns: false,
        canAssignTasks: false,
        canManageSharing: false,
        roleLabel: 'Viewer',
      };
    }

    const isBoardArchived = activeBoard.status === 'archived';
    if (isAdmin) {
      return {
        canCreateTasks: true,
        canEditTasks: true,
        canDeleteTasks: true,
        canManageColumns: true,
        canAssignTasks: true,
        canManageSharing: true,
        roleLabel: 'Admin',
      };
    }

    if (activeBoard.ownerId === user.uid) {
      return {
        canCreateTasks: !isBoardArchived,
        canEditTasks: !isBoardArchived,
        canDeleteTasks: !isBoardArchived,
        canManageColumns: !isBoardArchived,
        canAssignTasks: !isBoardArchived,
        canManageSharing: true,
        roleLabel: 'Creator',
      };
    }

    const myMembership = members.find((m) => m.uid === user.uid);
    if (!myMembership) {
      return {
        canCreateTasks: false,
        canEditTasks: false,
        canDeleteTasks: false,
        canManageColumns: false,
        canAssignTasks: false,
        canManageSharing: false,
        roleLabel: 'Viewer',
      };
    }

    return {
      canCreateTasks: !isBoardArchived && myMembership.canCreateTasks,
      canEditTasks: !isBoardArchived && myMembership.canEditTasks,
      canDeleteTasks: !isBoardArchived && myMembership.canDeleteTasks,
      canManageColumns: !isBoardArchived && myMembership.canManageColumns,
      canAssignTasks: !isBoardArchived && hasAssignPermission(myMembership),
      canManageSharing: false,
      roleLabel: resolveRoleFromPermissions(myMembership, activeBoard.customRoles ?? []).label,
    };
  }, [activeBoard, user, isAdmin, members]);

  // Board Managers who don't own the board can still change its background
  // (rules r15); owners and admins do it in Board Settings.
  const canManagerChangeBackground = useMemo(() => {
    if (!activeBoard || !user || isAdmin || activeBoard.ownerId === user.uid) return false;
    if (activeBoard.status !== 'active') return false;
    const mine = members.find((m) => m.uid === user.uid);
    return Boolean(mine && mine.canView && mine.role === 'manager');
  }, [activeBoard, user, isAdmin, members]);

  const canEditBoardAnimation = Boolean(
    activeBoard &&
      user &&
      activeBoard.status === 'active' &&
      (isAdmin || activeBoard.ownerId === user.uid || canManagerChangeBackground)
  );

  // Assignee dropdown options (Creator + Members + current Admin)
  const assigneeOptions = useMemo(() => {
    if (!activeBoard) return [];
    const options: Array<{ uid: string; label: string; shortName: string }> = [];
    const seen = new Set<string>();

    if (user && activeBoard.ownerId === user.uid) {
      const name = profile?.displayName || 'You';
      options.push({ uid: user.uid, label: `${name} (Creator)`, shortName: name });
      seen.add(user.uid);
    } else {
      const creatorName = activeBoard.ownerDisplayName || 'Board Creator';
      options.push({
        uid: activeBoard.ownerId,
        label: activeBoard.ownerDisplayName ? `${creatorName} (Creator)` : 'Board Creator',
        shortName: creatorName,
      });
      seen.add(activeBoard.ownerId);
    }

    members.forEach((m) => {
      if (!seen.has(m.uid)) {
        const roleLabel = resolveRoleFromPermissions(m, activeBoard.customRoles ?? []).label;
        options.push({
          uid: m.uid,
          label: `${m.displayName} (${roleLabel})`,
          shortName: m.displayName,
        });
        seen.add(m.uid);
      }
    });

    if (user && !seen.has(user.uid)) {
      const myName = profile?.displayName || 'You';
      options.push({
        uid: user.uid,
        label: isAdmin ? `${myName} (Admin)` : myName,
        shortName: myName,
      });
    }

    return options;
  }, [activeBoard, members, user, profile, isAdmin]);

  const assigneeNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    assigneeOptions.forEach((opt) => {
      map[opt.uid] = opt.shortName;
    });
    return map;
  }, [assigneeOptions]);

  const messageCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const msg of boardMessages) {
      counts[msg.taskId] = (counts[msg.taskId] ?? 0) + 1;
    }
    return counts;
  }, [boardMessages]);

  useEffect(() => {
    setColumnSort(loadColumnSort(activeBoardId));
  }, [activeBoardId]);
  const updateColumnSort = (next: SortRule[]) => {
    setColumnSort(next);
    saveColumnSort(activeBoardId, next);
  };

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (hideCompleted && t.completed) return false;
      if (myTasksOnly && t.assigneeId !== user?.uid) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (sprintFilter === 'backlog' && t.sprintId && sprints.some((s) => s.id === t.sprintId)) return false;
      if (sprintFilter !== 'all' && sprintFilter !== 'backlog' && t.sprintId !== sprintFilter) return false;
      if (q) {
        const matchesTitle = t.title.toLowerCase().includes(q);
        const matchesDesc = t.description.toLowerCase().includes(q);
        const matchesTag = t.tags.some((tag) => tag.toLowerCase().includes(q));
        const matchesAssignee = t.assigneeId
          ? (assigneeNameMap[t.assigneeId]?.toLowerCase().includes(q) ?? false)
          : false;
        if (!matchesTitle && !matchesDesc && !matchesTag && !matchesAssignee) return false;
      }
      return true;
    });
  }, [tasks, hideCompleted, myTasksOnly, user?.uid, priorityFilter, sprintFilter, sprints, searchQuery, assigneeNameMap]);

  const completedCount = useMemo(() => tasks.filter((t) => t.completed).length, [tasks]);

  const effectiveBoardOrder = optimisticBoardOrder ?? profile?.boardOrder;

  const orderedBoards = useMemo(() => {
    if (!effectiveBoardOrder || effectiveBoardOrder.length === 0) return boards;
    const rank = new Map<string, number>();
    effectiveBoardOrder.forEach((id, idx) => {
      if (!rank.has(id)) rank.set(id, idx);
    });
    return [...boards].sort((a, b) => {
      const idxA = rank.get(a.id);
      const idxB = rank.get(b.id);
      if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
      if (idxA !== undefined) return -1;
      if (idxB !== undefined) return 1;
      return 0;
    });
  }, [boards, effectiveBoardOrder]);

  const boardMap = useMemo(() => {
    const map = new Map<string, Board>();
    orderedBoards.forEach((b) => map.set(b.id, b));
    return map;
  }, [orderedBoards]);

  const upcomingNotificationsCount = useMemo(
    () => buildTaskNotifications(allTasks, boardMap, getTodayDateKey(), 7).length,
    [allTasks, boardMap]
  );

  const blockedAlerts = useMemo(() => {
    if (!user) return [];
    const managed = new Set(
      boards.filter((b) => b.ownerId === user.uid || myBoardRoles[b.id] === 'manager').map((b) => b.id)
    );
    return buildBlockedAlerts(allTasks, boardMap, { uid: user.uid, isAdmin, managedBoardIds: managed, now: clockNow });
  }, [allTasks, boardMap, boards, myBoardRoles, user, isAdmin, clockNow]);

  // Board list badges: my open cards per board (assigned, or Review as reviewer).
  const myWorkByBoard = useMemo(
    () => (user ? buildMyWork(allTasks, allColumns, user.uid) : new Map()),
    [allTasks, allColumns, user]
  );

  const myWorkTotal = useMemo(() => {
    let total = 0;
    for (const w of myWorkByBoard.values()) total += w.total;
    return total;
  }, [myWorkByBoard]);

  // Digest: when you come back after a long gap, show what changed. The app
  // records "last here" every minute while open.
  useEffect(() => {
    if (!user || digestCheckedRef.current || allColumns.size === 0) return;
    digestCheckedRef.current = true;
    const uid = user.uid;
    const last = loadLastSeen(uid);
    const timer = window.setTimeout(() => {
      if (last !== null && Date.now() - last > DIGEST_GAP_MS) setMyWorkState({ tab: 'digest', since: last });
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [user, allColumns]);
  useEffect(() => {
    if (!user) return;
    const uid = user.uid;
    // First mark comes after the digest check above has read the old value.
    const first = window.setTimeout(() => saveLastSeen(uid), 5000);
    const every = window.setInterval(() => {
      if (document.visibilityState === 'visible') saveLastSeen(uid);
    }, 60000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [user]);

  // My tasks whose prerequisites are all done ("unlocked"), shown in the Blocked tab.
  const unlockedItems = useMemo(() => {
    if (!user) return [];
    const columnsByBoard = new Map(activeBoardId ? [[activeBoardId, columns]] : []);
    return buildUnlockedItems(allTasks, boardMap, user.uid, columnsByBoard);
  }, [allTasks, boardMap, user, activeBoardId, columns]);

  const unseenUnlockedCount = useMemo(() => {
    if (!user || notificationsOpen) return 0;
    const seen = getSeenUnlockKeys(user.uid);
    return unlockedItems.filter((u) => !seen.has(u.key)).length;
  }, [unlockedItems, user, notificationsOpen]);

  // Blocked alerts that are new (raised or escalated) since I last opened the Blocked tab.
  const unseenBlockedCount = useMemo(() => {
    if (!user || notificationsOpen) return 0;
    const seenAt = getBlockedSeenAt(user.uid);
    return blockedAlerts.filter((b) => b.since > seenAt).length + unseenUnlockedCount;
  }, [blockedAlerts, user, notificationsOpen, unseenUnlockedCount]);

  // Mentions of me newer than the last time I opened the Mentions tab.
  const unseenMentionsCount = useMemo(() => {
    if (!user || notificationsOpen) return 0;
    const seenAt = getMentionsSeenAt(user.uid);
    return (
      mentionsOf(allMessages, user.uid).filter((m) => (m.createdAt?.toMillis?.() ?? Date.now()) > seenAt).length +
      checklistNotes.filter((n) => (n.createdAt?.toMillis?.() ?? Date.now()) > seenAt).length
    );
  }, [allMessages, checklistNotes, user, notificationsOpen]);

  const safeBoardBackgroundUrl = useMemo(
    () => resolveSafeBoardBackgroundUrl(activeBoard?.backgroundImageUrl),
    [activeBoard?.backgroundImageUrl]
  );

  const handleSetTheme = async (next: ThemeMode) => {
    setTheme(next);
    if (user && workspaceReady) {
      await updateUserTheme(user.uid, next);
    }
  };

  const handleToggleTheme = async () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    await handleSetTheme(next);
  };

  const handleReorderBoards = async (nextOrder: string[]) => {
    setOptimisticBoardOrder(nextOrder);
    if (user && workspaceReady) {
      await updateUserBoardOrder(user.uid, nextOrder);
    }
  };

  const handleChangePalettes = (next: AppColorPalettes) => {
    setPalettes(next);
    saveStoredPalettes(next);
  };

  const handleChangeEffect = async (next: UiEffect) => {
    setUiEffect(next);
    if (user) {
      await updateUserEffect(user.uid, next);
    }
  };

  const handleChangeBoardAnimation = async (next: BoardAnimationSettings) => {
    if (!activeBoard) return;
    await updateBoardAnimation(activeBoard.id, {
      animationEffect: next.effect,
      animationIntensity: next.intensity,
      animationAutoOff: next.autoOff,
      animationColor: next.color,
    });
  };

  const handleResumeAnimationHere = () => {
    setAnimationPausedHere(false);
    setAnimationPausedHereState(false);
  };

  const handleChangeFonts = (next: FontPreferences) => {
    setFonts(next);
    saveStoredFonts(next);
  };

  const handleSelectBoard = async (boardId: string) => {
    setWorkspacePage('workspace');
    setActiveBoardId(boardId);
    setSelectedTaskId(null);
    setTaskModalFocusChat(false);
    setEditingColumnId(null);
    if (user) {
      await updateUserActiveBoard(user.uid, boardId);
    }
  };

  const handleOpenTaskFromChats = async (boardId: string, taskId: string) => {
    setAllChatsOpen(false);
    if (activeBoardId === boardId) {
      setSelectedTaskId(taskId);
      setTaskModalFocusChat(true);
    } else {
      setPendingOpenTask({ boardId, taskId, focusChat: true });
      await handleSelectBoard(boardId);
    }
  };

  const handleOpenTaskFromNotification = async (boardId: string, taskId: string, focusChat = false) => {
    setNotificationsOpen(false);
    if (activeBoardId === boardId) {
      setSelectedTaskId(taskId);
      setTaskModalFocusChat(focusChat);
    } else {
      setPendingOpenTask({ boardId, taskId, focusChat });
      await handleSelectBoard(boardId);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleQuickCreateTask = async (columnId: string, title: string) => {
    if (!user || !activeBoard || !effectivePermissions.canCreateTasks) return;
    const colTasks = tasks.filter((t) => t.columnId === columnId);
    const maxPos = colTasks.reduce((m, t) => Math.max(m, t.position), 0);
    await createTask(user.uid, activeBoard, columnId, {
      title,
      position: maxPos + 1000,
      priority: 'medium',
      sprintId: selectedSprint?.id,
    });
  };

  const handleCreateColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !user ||
      !activeBoard ||
      !newColumnTitle.trim() ||
      savingColumn ||
      !effectivePermissions.canManageColumns
    ) {
      return;
    }
    setSavingColumn(true);
    try {
      const maxPos = columns.reduce((m, c) => Math.max(m, c.position), 0);
      await createColumn(user.uid, activeBoard, newColumnTitle, maxPos + 1000, 0);
      setNewColumnTitle('');
      setAddingColumn(false);
    } finally {
      setSavingColumn(false);
    }
  };

  const handleDragStartTask = (e: DragEvent<HTMLDivElement>, task: Task) => {
    if (!effectivePermissions.canEditTasks) return;
    setDraggedTask(task);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', task.id);
  };

  const handleDragEndTask = () => {
    setDraggedTask(null);
    setDropTarget(null);
  };

  const handleDragOverColumn = (
    e: DragEvent<HTMLElement>,
    columnId: string,
    index: number
  ) => {
    e.preventDefault();
    if (!draggedTask || !effectivePermissions.canEditTasks) return;
    setDropTarget((prev) =>
      prev && prev.columnId === columnId && prev.index === index
        ? prev
        : { columnId, index }
    );
  };

  const handleDragLeaveColumn = (columnId: string) => {
    setDropTarget((prev) => (prev?.columnId === columnId ? null : prev));
  };

  const boardTaskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const canOverridePrereqGate = isAdmin || effectivePermissions.canManageColumns;
  // Keep the board's gated-column list (used by the rules) in step with its columns.
  // Runs for whoever may change it (Board Managers, the creator, admins).
  const gateSyncKeyRef = useRef('');
  useEffect(() => {
    if (!activeBoard || activeBoard.status !== 'active' || !effectivePermissions.canManageColumns) return;
    if (columns.length === 0 || columns.some((c) => c.boardId !== activeBoard.id)) return;
    if (!isGateListStale(activeBoard, columns)) return;
    const gated = computeGatedColumnIds(activeBoard.prereqGateColumnId, columns);
    const gateId = gated.length > 0 ? activeBoard.prereqGateColumnId ?? '' : '';
    const key = `${activeBoard.id}:${gateId}:${gated.join(',')}`;
    if (gateSyncKeyRef.current === key) return;
    gateSyncKeyRef.current = key;
    setBoardPrereqGate(activeBoard.id, gateId, gated).catch((err) => {
      console.warn('[cadence] Could not sync the prerequisite gate', err);
    });
  }, [activeBoard, columns, effectivePermissions.canManageColumns]);

  const waitingByTask = useMemo(() => {
    const map: Record<string, { count: number; blocked: number }> = {};
    for (const t of tasks) {
      if (!t.prerequisiteIds?.length) continue;
      const w = getWaitingState(t, boardTaskById, columns);
      if (w.waitingOn.length) map[t.id] = { count: w.waitingOn.length, blocked: w.blockedUpstream.length };
    }
    return map;
  }, [tasks, boardTaskById, columns]);

  const handleDropOnColumn = async (
    e: DragEvent<HTMLElement>,
    targetColumnId: string,
    insertIndex: number
  ) => {
    e.preventDefault();
    if (!draggedTask || !activeBoardId || !effectivePermissions.canEditTasks) {
      setDraggedTask(null);
      setDropTarget(null);
      return;
    }

    const taskToMove = draggedTask;
    setDraggedTask(null);
    setDropTarget(null);

    // While a sort is on, the sort decides the order inside a column: a drop
    // in the same column changes nothing, and a card moved to another column
    // goes to the end of that column's drag order.
    if (columnSort.length > 0) {
      if (taskToMove.columnId === targetColumnId) return;
      insertIndex = Number.MAX_SAFE_INTEGER;
    }

    const targetColumn = columns.find((c) => c.id === targetColumnId);
    if (
      taskToMove.columnId !== targetColumnId &&
      targetColumn &&
      isColumnReviewGated(targetColumn) &&
      !taskToMove.reviewed
    ) {
      setReviewBlockToast({
        id: `${taskToMove.id}-${Date.now()}`,
        taskId: taskToMove.id,
        taskTitle: taskToMove.title,
        targetColumnTitle: targetColumn.title,
        reason: 'move',
      });
      return;
    }

    const runMove = async () => {
      const colTasks = tasks
        .filter((t) => t.columnId === targetColumnId && t.id !== taskToMove.id)
        .sort((a, b) => a.position - b.position);

      let adjustedIndex = insertIndex;
      if (taskToMove.columnId === targetColumnId) {
        const origColTasks = tasks
          .filter((t) => t.columnId === targetColumnId)
          .sort((a, b) => a.position - b.position);
        const origIdx = origColTasks.findIndex((t) => t.id === taskToMove.id);
        if (origIdx !== -1 && origIdx < insertIndex) {
          adjustedIndex = Math.max(0, insertIndex - 1);
        }
      }

      const nextPosition = computeInsertPosition(colTasks, adjustedIndex);
      await moveTask(
        activeBoardId,
        taskToMove.id,
        targetColumnId,
        nextPosition,
        taskToMove.columnId !== targetColumnId,
        taskToMove.title
      );
    };

    if (activeBoard && targetColumn) {
      const gateCheck = checkPrereqGate(taskToMove, targetColumnId, activeBoard, columns, boardTaskById);
      if (!gateCheck.allowed) {
        setReviewBlockToast({
          id: `${taskToMove.id}-${Date.now()}`,
          taskId: taskToMove.id,
          taskTitle: taskToMove.title,
          targetColumnTitle: targetColumn.title,
          reason: 'prereq',
          waitingCount: gateCheck.waitingOn.length,
          override: canOverridePrereqGate ? runMove : undefined,
        });
        return;
      }
    }

    await runMove();
  };

  const handleToggleSubtask = async (
    task: Task,
    subtask: Subtask,
    currentSubtasksOverride?: Subtask[]
  ) => {
    if (!activeBoard || !user || !canTickSubtask(subtask, task, user.uid, effectivePermissions)) return;
    const boardId = activeBoard.id;
    const nextCompleted = !subtask.completed;
    await toggleSubtaskCompleted(boardId, task.id, subtask.id, nextCompleted);

    // Assignees without edit rights may tick their own item, but not move the card.
    if (!nextCompleted || !effectivePermissions.canEditTasks) return;

    const taskSubtasks = currentSubtasksOverride ?? subtasksByTask[task.id] ?? [];
    if (taskSubtasks.length === 0) return;
    const allComplete = taskSubtasks.every((s) =>
      s.id === subtask.id ? true : s.completed
    );
    if (!allComplete) return;

    const sourceIndex = columns.findIndex((c) => c.id === task.columnId);
    if (sourceIndex === -1) return;
    const sourceColumn = columns[sourceIndex];
    if (!sourceColumn?.autoMoveOnComplete) return;

    const targetColumn = sourceColumn.autoMoveTargetColumnId
      ? columns.find(
          (c) => c.id === sourceColumn.autoMoveTargetColumnId && c.id !== sourceColumn.id
        )
      : columns[sourceIndex + 1];
    if (!targetColumn) return;

    if (isColumnReviewGated(targetColumn) && !task.reviewed) {
      setReviewBlockToast({
        id: `${task.id}-${Date.now()}`,
        taskId: task.id,
        taskTitle: task.title,
        targetColumnTitle: targetColumn.title,
        reason: 'automove',
      });
      return;
    }

    const autoGate = checkPrereqGate(task, targetColumn.id, activeBoard, columns, boardTaskById);
    if (!autoGate.allowed) {
      setReviewBlockToast({
        id: `${task.id}-${Date.now()}`,
        taskId: task.id,
        taskTitle: task.title,
        targetColumnTitle: targetColumn.title,
        reason: 'prereq',
        waitingCount: autoGate.waitingOn.length,
      });
      return;
    }

    const targetColTasks = tasks.filter(
      (t) => t.columnId === targetColumn.id && t.id !== task.id
    );
    const maxPos = targetColTasks.reduce((m, t) => Math.max(m, t.position), 0);
    const nextPos = Math.min(LIMITS.POSITION_MAX, maxPos + 1000);

    await moveTask(boardId, task.id, targetColumn.id, nextPos, true, task.title);

    setAutoMoveToast({
      id: `${task.id}-${Date.now()}`,
      boardId,
      taskId: task.id,
      taskTitle: task.title,
      fromColumnId: sourceColumn.id,
      fromColumnTitle: sourceColumn.title,
      fromPosition: task.position,
      toColumnId: targetColumn.id,
      toColumnTitle: targetColumn.title,
    });
  };

  const handleUndoAutoMove = async () => {
    if (!autoMoveToast) return;
    const toast = autoMoveToast;
    setAutoMoveToast(null);
    await moveTask(toast.boardId, toast.taskId, toast.fromColumnId, toast.fromPosition, true);
  };

  // Board animation lives with the board background (owner: Board Settings; Board
  // Manager: the Board background button).
  const activeEgg = getBackgroundEgg(activeBoard?.backgroundImageUrl);
  const boardAnimationPanel: BoardAnimationPanelProps | undefined = activeBoard
    ? {
        boardAnimation: getBoardAnimation(activeBoard),
        canEditBoardAnimation,
        onChangeBoardAnimation: handleChangeBoardAnimation,
        animationPausedHere,
        animationLowPowerReason: lowPowerReason(),
        onResumeAnimationHere: handleResumeAnimationHere,
        primaryAccent: palettes[theme].accent,
        filesAvailable: false,
        easterEgg: activeEgg || backgroundSupportsFiles(activeBoard.backgroundImageUrl)
          ? {
              title: activeEgg?.title ?? 'Rising files',
              onHere: eggsHere,
              onToggleHere: (on: boolean) => {
                setEggsOnHere(on);
                setEggsHereState(on);
              },
            }
          : null,
      }
    : undefined;

  const themeModal = themeSettingsOpen ? (
    <ThemeSettingsModal
      activeTheme={theme}
      palettes={palettes}
      fonts={fonts}
      onChangePalettes={handleChangePalettes}
      onChangeFonts={handleChangeFonts}
      effect={uiEffect}
      onChangeEffect={(next) => {
        void handleChangeEffect(next);
      }}
      onSwitchTheme={(nextMode) => {
        void handleSetTheme(nextMode);
      }}
      onClose={() => setThemeSettingsOpen(false)}
    />
  ) : null;

  const openNotifications = () => {
    setNotificationsTab(unseenBlockedCount > 0 ? 'blocked' : unseenMentionsCount > 0 ? 'mentions' : 'alerts');
    setNotificationsOpen(true);
  };

  // Phones: arrows or a sideways swipe change the column on screen.
  const stepPhoneColumn = (by: -1 | 1) => {
    const from = Math.min(phoneColumnIndex, columns.length - 1);
    const to = from + by;
    if (to < 0 || to >= columns.length) return;
    setPhoneSlide(by > 0 ? 'cadence-slide-from-right' : 'cadence-slide-from-left');
    setPhoneColumnIndex(to);
  };
  const handleColumnTouchStart = (e: ReactTouchEvent) => {
    const touch = e.touches[0];
    const inField = (e.target as HTMLElement).closest('input, textarea, select');
    swipeStartRef.current = e.touches.length === 1 && !inField ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const handleColumnTouchEnd = (e: ReactTouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || !window.matchMedia('(max-width: 639px)').matches) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    stepPhoneColumn(dx < 0 ? 1 : -1);
  };

  usePhoneBack(
    Boolean(selectedTaskId || createTaskOpen || myWorkState || notificationsOpen || allChatsOpen || mobileSidebarOpen),
    () => {
      setSelectedTaskId(null);
      setCreateTaskOpen(false);
      setMyWorkState(null);
      setNotificationsOpen(false);
      setAllChatsOpen(false);
      setMobileSidebarOpen(false);
    }
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500 dark:text-slate-400">Loading workspace...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <SignInView
          theme={theme}
          pendingAccessCode={pendingAccessCode}
          pendingBoardInvite={pendingBoardInvite}
          onToggleTheme={handleToggleTheme}
          onOpenThemeSettings={() => setThemeSettingsOpen(true)}
        />
        {themeModal}
      </>
    );
  }

  if (accessStatus === 'denied') {
    return (
      <>
        <AccessDeniedView
          user={user}
          suspended={accessSuspended}
          initialAccessCode={pendingAccessCode}
          pendingBoardInvite={pendingBoardInvite}
          initialError={accessGateError}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onOpenThemeSettings={() => setThemeSettingsOpen(true)}
          onAccessGranted={async () => {
            window.sessionStorage.removeItem(PENDING_ACCESS_STORAGE_KEY);
            setPendingAccessCode(null);
            await verifyAndProvisionUser(user, null, readStoredPendingJoin() || pendingBoardInvite);
          }}
          onRecheckAccess={async () => {
            await verifyAndProvisionUser(user, null, readStoredPendingJoin() || pendingBoardInvite);
          }}
          onSignOut={handleSignOut}
        />
        {themeModal}
      </>
    );
  }

  if (!workspaceReady) {
    return (
      <div className="h-screen max-sm:h-dvh bg-slate-50 dark:bg-slate-950 flex overflow-hidden">
        <div className="hidden lg:block w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="h-6 w-24 bg-slate-200 dark:bg-slate-800 rounded" />
          <div className="space-y-2 pt-4">
            <div className="h-8 bg-slate-100 dark:bg-slate-800/70 rounded-lg" />
            <div className="h-8 bg-slate-100 dark:bg-slate-800/70 rounded-lg" />
          </div>
        </div>
        <div className="flex-1 flex flex-col">
          <div className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 flex items-center justify-between">
            <div className="h-5 w-48 bg-slate-200 dark:bg-slate-800 rounded" />
            <div className="h-8 w-24 bg-slate-200 dark:bg-slate-800 rounded-lg" />
          </div>
          <div className="flex-1 p-6 flex gap-4 overflow-hidden">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="w-[320px] shrink-0 bg-slate-100/80 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
              >
                <div className="h-5 w-28 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg" />
                <div className="h-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const isArchived = activeBoard?.status === 'archived';

  const boardOpacityActive = Boolean(activeBoard?.surfaceOpacityEnabled);
  const phoneColumnPercent = Math.max(0, Math.min(100, activeBoard?.phoneColumnOpacity ?? 0));
  const boardOpacityPercent =
    typeof activeBoard?.surfaceOpacity === 'number'
      ? Math.max(0, Math.min(100, activeBoard.surfaceOpacity))
      : 80;

  const boardAnimation = getBoardAnimation(activeBoard);
  const animationActive =
    workspacePage !== 'admin' &&
    Boolean(activeBoard) &&
    viewMode === 'board' &&
    boardAnimation.effect !== 'none' &&
    !(boardAnimation.autoOff && (animationPausedHere || lowPowerReason() !== null));
  const canvasAnimation =
    animationActive &&
    boardAnimation.effect !== 'neon' &&
    boardAnimation.effect !== 'none' &&
    (boardAnimation.effect !== 'files' || backgroundSupportsFiles(activeBoard?.backgroundImageUrl))
      ? boardAnimation.effect
      : null;
  const neonActive = animationActive && boardAnimation.effect === 'neon';
  // Rising files: one color per column, left to right (each column's lowest-count color rule).
  const animationColumnColors =
    canvasAnimation !== 'files'
      ? []
      : [...columns]
      .sort((a, b) => a.position - b.position)
      .map((col) => [...(col.colorRules ?? [])].sort((a, b) => a.threshold - b.threshold)[0]?.color)
      .filter((c): c is string => typeof c === 'string' && c.length > 0)
      .map((c) => {
        const { r, g, b } = parseColumnColorToRgb(c);
        return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      });
  // Built-in easter egg for this background: plays on its own, whatever effect is picked.
  const eggActive =
    workspacePage !== 'admin' &&
    Boolean(activeBoard) &&
    viewMode === 'board' &&
    Boolean(safeBoardBackgroundUrl) &&
    activeEgg !== null &&
    eggsHere &&
    !prefersReducedMotion();

  // Rising files is built into the Cadence background (milo 2026-12-21: "pre baked
  // into that pic"): it plays on its own there, like an easter egg, and uses the
  // same per-device easter egg switch.
  const builtInFilesActive =
    workspacePage !== 'admin' &&
    Boolean(activeBoard) &&
    viewMode === 'board' &&
    backgroundSupportsFiles(safeBoardBackgroundUrl) &&
    canvasAnimation !== 'files' &&
    eggsHere &&
    !prefersReducedMotion();
  const builtInFilesColors = builtInFilesActive
    ? [...columns]
        .sort((a, b) => a.position - b.position)
        .map((col) => [...(col.colorRules ?? [])].sort((a, b) => a.threshold - b.threshold)[0]?.color)
        .filter((c): c is string => typeof c === 'string' && c.length > 0)
        .map((c) => {
          const { r, g, b } = parseColumnColorToRgb(c);
          return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
        })
    : [];

  const boardCanvasStyle: CSSProperties | undefined =
    workspacePage !== 'admin' && activeBoard && viewMode === 'board' && (safeBoardBackgroundUrl || boardOpacityActive)
      ? ({
          ...(safeBoardBackgroundUrl ? { '--board-bg-image': `url("${safeBoardBackgroundUrl}")`, ...phoneBackgroundVars(safeBoardBackgroundUrl), '--board-phone-column-alpha': `${phoneColumnPercent}%` } : {}),
          ...(boardOpacityActive ? { '--board-surface-alpha': `${boardOpacityPercent}%` } : {}),
        } as CSSProperties)
      : undefined;

  return (
    <div className="h-screen max-sm:h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex overflow-hidden">
      <Sidebar
        uid={user.uid}
        boards={orderedBoards}
        myWorkByBoard={myWorkByBoard}
        activeBoardId={activeBoardId}
        profile={profile}
        userEmail={user.email}
        isAdmin={isAdmin}
        canCreateBoards={isAdmin || canCreateBoards}
        isAdminPageActive={workspacePage === 'admin' && isAdmin}
        theme={theme}
        mobileOpen={mobileSidebarOpen}
        desktopCollapsed={sidebarCollapsed}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onToggleDesktopCollapse={() => setSidebarCollapsed((c) => !c)}
        onSelectBoard={handleSelectBoard}
        onReorderBoards={handleReorderBoards}
        onOpenNewBoard={() => setBoardModalState({ mode: 'create' })}
        onOpenJoinBoard={() => setJoinModalState({})}
        onOpenAdminPanel={() => setWorkspacePage('admin')}
        onOpenDocs={() => setDocsOpen(true)}
        onOpenThemeSettings={() => setThemeSettingsOpen(true)}
        onToggleTheme={handleToggleTheme}
        onSignOut={handleSignOut}
      />

      <div className="cadence-workspace-column flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Workspace Header */}
        <header className="cadence-app-header relative h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open boards navigation"
              className="hidden sm:block lg:hidden p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            {sidebarCollapsed && (
              <div className="hidden lg:flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(false)}
                  aria-label="Expand left panel"
                  title="Show left panel"
                  className="inline-flex items-center justify-center p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 shrink-0"
                >
                  <PanelLeftOpen className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-2 pr-0.5">
                  <img
                    src="/favicon.svg"
                    alt=""
                    aria-hidden="true"
                    className="w-5 h-5 rounded shrink-0"
                  />
                  <span className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    Cadence
                  </span>
                </div>
                <span aria-hidden="true" className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
              </div>
            )}

            <div className="flex items-center gap-2 text-[13px] min-w-0">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline whitespace-nowrap">
                {workspacePage === 'admin' && isAdmin ? 'Admin' : 'Boards'}
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-display text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                {workspacePage === 'admin' && isAdmin
                  ? 'Workspace Access & Admin'
                  : activeBoard
                    ? activeBoard.title
                    : 'Workspace'}
              </h1>
              {workspacePage !== 'admin' && isArchived && (
                <span className="text-xs font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap shrink-0">
                  · Archived
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMyWorkState({ tab: 'work', since: loadLastSeen(user.uid) })}
              aria-label={`My work${myWorkTotal > 0 ? `, ${myWorkTotal} open` : ''}`}
              title="My work: everything on you across all boards, and what changed while you were away"
              className={`hidden sm:inline-flex items-center gap-1 p-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                myWorkTotal > 0
                  ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Inbox className="w-4 h-4 shrink-0" />
              {myWorkTotal > 0 && <span>{myWorkTotal}</span>}
            </button>
            <button
              type="button"
              onClick={openNotifications}
              aria-label="Notifications"
              title={
                unseenBlockedCount > 0
                  ? `Notifications (${unseenBlockedCount} new blocked or unlocked card${unseenBlockedCount === 1 ? '' : 's'})`
                  : unseenMentionsCount > 0
                  ? `Notifications (${unseenMentionsCount} new mention${unseenMentionsCount === 1 ? '' : 's'})`
                  : upcomingNotificationsCount > 0
                    ? `Notifications (${upcomingNotificationsCount} upcoming)`
                    : 'Notifications'
              }
              className={`hidden sm:inline-flex items-center gap-1 p-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                upcomingNotificationsCount > 0
                  ? 'border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-950/50'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Bell className="w-4 h-4 shrink-0" />
              {upcomingNotificationsCount > 0 && (
                <span className="text-[11px] leading-none">{upcomingNotificationsCount}</span>
              )}
              {unseenBlockedCount > 0 && (
                <span className="inline-flex items-center gap-0.5 text-[11px] leading-none text-red-700 dark:text-red-300">
                  <AlertOctagon className="w-3 h-3" />
                  {unseenBlockedCount}
                </span>
              )}
              {unseenMentionsCount > 0 && (
                <span className="inline-flex items-center gap-0.5 text-[11px] leading-none text-blue-700 dark:text-blue-300">
                  <AtSign className="w-3 h-3" />
                  {unseenMentionsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setAllChatsOpen(true)}
              aria-label="All task chats"
              title={allMessages.length > 0 ? `Task chats (${allMessages.length})` : 'Task chats'}
              className="hidden sm:inline-flex items-center gap-1 p-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 tabular-nums"
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              {allMessages.length > 0 && (
                <span className="text-[11px] leading-none">{allMessages.length}</span>
              )}
            </button>

            {workspacePage !== 'admin' && activeBoard && (
              <button
                type="button"
                onClick={() => setHeaderMoreOpen((o) => !o)}
                aria-label="More board actions"
                aria-expanded={headerMoreOpen}
                title="More board actions"
                className="sm:hidden p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors shrink-0"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            )}

            {/* Board actions: inline from sm up; on phones a small menu under the header (More button). */}
            <div
              onClick={() => setHeaderMoreOpen(false)}
              className={`${
                headerMoreOpen ? 'flex' : 'hidden'
              } absolute right-3 top-14 z-40 flex-row flex-wrap gap-1.5 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg sm:static sm:z-auto sm:flex sm:flex-nowrap sm:items-center sm:gap-2 sm:p-0 sm:border-0 sm:bg-transparent sm:dark:bg-transparent sm:shadow-none sm:rounded-none`}
            >
            {workspacePage !== 'admin' && activeBoard && (
              <button
                type="button"
                onClick={() => setActivityOpen(true)}
                aria-label="Board activity"
                title="Board activity: who changed what"
                className="inline-flex items-center gap-1 p-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <History className="w-4 h-4 shrink-0" />
              </button>
            )}

            {workspacePage !== 'admin' && activeBoard && (
              <button
                type="button"
                onClick={() => setBlockStatsOpen(true)}
                aria-label="Block stats"
                title="Block stats: how often this team gets blocked and how fast it recovers"
                className="inline-flex items-center gap-1 p-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <BarChart3 className="w-4 h-4 shrink-0" />
              </button>
            )}

            {workspacePage !== 'admin' && activeBoard && (
              <button
                type="button"
                onClick={() => setShareModalOpen(true)}
                aria-label="Share and permissions"
                title={`Share & permissions (${members.length + 1})`}
                className="inline-flex items-center gap-1 p-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 tabular-nums"
              >
                <Users className="w-4 h-4 shrink-0" />
                {members.length > 0 && (
                  <span className="text-[11px] leading-none">{members.length + 1}</span>
                )}
              </button>
            )}

            {workspacePage !== 'admin' && activeBoard && (isAdmin || canCreateBoards) && (
              <button
                type="button"
                onClick={() =>
                  setBoardModalState({
                    mode: 'create',
                    createTab: 'clone',
                    cloneSourceBoardId: activeBoard.id,
                  })
                }
                aria-label="Clone board"
                title="Clone this board"
                className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors shrink-0"
              >
                <Copy className="w-4 h-4" />
              </button>
            )}

            {workspacePage !== 'admin' && activeBoard && canManagerChangeBackground && (
              <button
                type="button"
                onClick={() => setManagerBgOpen(true)}
                aria-label="Board background"
                title="Board background"
                className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors shrink-0"
              >
                <ImageIcon className="w-4 h-4" />
              </button>
            )}

            {workspacePage !== 'admin' && activeBoard && (isAdmin || activeBoard.ownerId === user.uid) && (
              <button
                type="button"
                onClick={() => setBoardModalState({ mode: 'edit', board: activeBoard })}
                aria-label="Board Settings"
                title="Board Settings"
                className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors shrink-0"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}

            </div>

            {workspacePage !== 'admin' && activeBoard && effectivePermissions.canCreateTasks && columns.length > 0 && (
              <button
                type="button"
                onClick={() => setCreateTaskOpen(true)}
                aria-label="New task"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">New task</span>
              </button>
            )}
          </div>
        </header>

        {/* Workspace Filter & Telemetry Bar */}
        {workspacePage !== 'admin' && activeBoard && (
          <div className="relative px-3 sm:px-6 py-2 sm:py-3 border-b border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 flex items-center justify-between gap-2 sm:gap-3 shrink-0 sm:flex-wrap">
            {/* Phones: one row (search, Filters, view icons). Sprint, zoom and
                telemetry move into the Filters sheet below sm. */}
            <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 sm:flex-wrap">
              <div className="relative flex-1 min-w-0 sm:flex-none sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search tasks..."
                  aria-label="Search tasks or tags"
                  className="w-full pl-8 pr-8 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {(() => {
                const activeFilterCount =
                  (priorityFilter !== 'all' ? 1 : 0) +
                  (hideCompleted ? 1 : 0) +
                  (myTasksOnly ? 1 : 0);

                const resetAllFilters = () => {
                  setPriorityFilter('all');
                  setHideCompleted(false);
                  setMyTasksOnly(false);
                };

                return (
                  <div ref={filtersMenuRef} className="sm:relative flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-expanded={filtersOpen}
                      aria-haspopup="dialog"
                      onClick={() => setFiltersOpen((prev) => !prev)}
                      aria-label={`Filters and view options${activeFilterCount > 0 ? `, ${activeFilterCount} active` : ''}`}
                      className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                        activeFilterCount > 0 || filtersOpen
                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">
                        Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                      </span>
                      {activeFilterCount > 0 && (
                        <span className="sm:hidden min-w-4 h-4 px-1 rounded-full bg-blue-600 text-white text-[10px] font-semibold leading-4 text-center">
                          {activeFilterCount}
                        </span>
                      )}
                      <ChevronDown
                        className={`hidden sm:block w-3.5 h-3.5 shrink-0 transition-transform ${
                          filtersOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        aria-label="Clear active filters"
                        title="Reset all filters"
                        className="hidden sm:block p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md transition-colors shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {columnSort.length > 0 && viewMode === 'board' && (
                      <span className="inline-flex items-center gap-1 pl-2 pr-1 py-1 text-[11px] font-medium rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 shrink-0 max-w-[14rem]">
                        <button
                          type="button"
                          onClick={() => setFiltersOpen(true)}
                          title={`Columns sorted by ${describeSort(columnSort)}. Dragging within a column is off while sorted.`}
                          aria-label={`Columns sorted by ${describeSort(columnSort)}. Open sort options`}
                          className="inline-flex items-center gap-1 min-w-0"
                        >
                          <ArrowUpDown className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden sm:inline truncate">Sorted by {describeSort(columnSort)}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => updateColumnSort([])}
                          aria-label="Turn off sorting and go back to drag order"
                          title="Back to drag order"
                          className="p-0.5 rounded hover:bg-violet-100 dark:hover:bg-violet-900/50"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    )}

                    {filtersOpen && (
                      <div
                        role="dialog"
                        aria-label="Task filters"
                        className="absolute left-3 right-3 sm:right-auto sm:left-0 top-full mt-1 sm:mt-2 sm:w-80 max-h-[70vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg z-30 p-4 space-y-4"
                      >
                        {/* Phone-only: controls that live in the bar on wider screens. */}
                        <div className="sm:hidden space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Sprint
                          </div>
                          <div className="flex items-center gap-2">
                            <select
                              value={sprintFilter}
                              onChange={(e) => setSprintFilter(e.target.value)}
                              aria-label="Show tasks from sprint"
                              className="flex-1 min-w-0 py-1.5 pl-2 pr-6 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                            >
                              <option value="all">All sprints</option>
                              <option value="backlog">Backlog</option>
                              {sprints.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                  {s.status === 'active' ? ' (active)' : s.status === 'closed' ? ' (closed)' : ''}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                setFiltersOpen(false);
                                setSprintsOpen(true);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg whitespace-nowrap"
                            >
                              <Target className="w-3.5 h-3.5" />
                              Plan
                            </button>
                          </div>
                          {selectedSprint && (() => {
                            const p = sprintProgress(selectedSprint.id, tasks);
                            return (
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {p.done}/{p.total} pts{selectedSprint.endDate ? ` · ends ${selectedSprint.endDate}` : ''}
                              </div>
                            );
                          })()}
                        </div>

                        {viewMode === 'board' && (
                          <div className="sm:hidden space-y-2">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                              Task size
                            </div>
                            <div
                              role="group"
                              aria-label="Board task zoom"
                              className="flex items-center justify-between gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                            >
                              <button
                                type="button"
                                onClick={() => setBoardZoom((z) => Math.max(BOARD_ZOOM_MIN, z - BOARD_ZOOM_STEP))}
                                disabled={boardZoom <= BOARD_ZOOM_MIN}
                                aria-label="Zoom out tasks"
                                className="p-1.5 text-slate-600 dark:text-slate-400 disabled:opacity-40 rounded-md"
                              >
                                <ZoomOut className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setBoardZoom(100)}
                                disabled={boardZoom === 100}
                                aria-label={`Task zoom ${boardZoom} percent. Tap to reset to 100 percent`}
                                className="px-2 py-1 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 rounded-md"
                              >
                                {boardZoom}%
                              </button>
                              <button
                                type="button"
                                onClick={() => setBoardZoom((z) => Math.min(BOARD_ZOOM_MAX, z + BOARD_ZOOM_STEP))}
                                disabled={boardZoom >= BOARD_ZOOM_MAX}
                                aria-label="Zoom in tasks"
                                className="p-1.5 text-slate-600 dark:text-slate-400 disabled:opacity-40 rounded-md"
                              >
                                <ZoomIn className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        )}

                        {viewMode === 'board' && (
                          <div className="sm:hidden space-y-2">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                              Columns
                            </div>
                            <div
                              role="group"
                              aria-label="How columns show on this phone"
                              className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                            >
                              {([false, true] as const).map((one) => (
                                <button
                                  key={String(one)}
                                  type="button"
                                  aria-pressed={phoneOneColumn === one}
                                  onClick={() => setPhoneOneColumn(one)}
                                  className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors ${
                                    phoneOneColumn === one
                                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  {one ? 'One at a time' : 'Scroll sideways'}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Priority
                          </div>
                          <div
                            role="group"
                            aria-label="Filter by priority"
                            className="grid grid-cols-5 gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                          >
                            {(['all', 'urgent', 'high', 'medium', 'low'] as const).map((level) => {
                              const active = priorityFilter === level;
                              return (
                                <button
                                  key={level}
                                  type="button"
                                  onClick={() => setPriorityFilter(level)}
                                  className={`px-1.5 py-1 text-[11px] font-medium rounded-md transition-colors capitalize whitespace-nowrap ${
                                    active
                                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                                  }`}
                                >
                                  {level}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Visibility
                          </div>
                          <div className="space-y-2">
                            <label className="flex items-start gap-2.5 p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors">
                              <input
                                type="checkbox"
                                checked={hideCompleted}
                                onChange={(e) => setHideCompleted(e.target.checked)}
                                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                                  Hide completed
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Conceal tasks already marked complete
                                </div>
                              </div>
                            </label>

                            <label className="flex items-start gap-2.5 p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors">
                              <input
                                type="checkbox"
                                checked={myTasksOnly}
                                onChange={(e) => setMyTasksOnly(e.target.checked)}
                                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                                  My Tasks Only
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Show only tasks assigned to you
                                </div>
                              </div>
                            </label>
                          </div>
                        </div>

                        {viewMode === 'board' && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Sort columns by
                              </div>
                              {columnSort.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => updateColumnSort([])}
                                  className="text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                                >
                                  Drag order
                                </button>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {columnSort.length === 0
                                ? 'Off: cards stay in the order you drag them. The first field you turn on is the main sort; each next one breaks ties.'
                                : 'Top field sorts first; the ones below break ties. Dragging within a column is off while sorted.'}
                            </div>
                            <ul className="space-y-1" aria-label="Sort fields">
                              {[
                                ...columnSort.map((r) => r.field),
                                ...SORT_FIELDS.map((f) => f.field).filter((f) => !columnSort.some((r) => r.field === f)),
                              ].map((field) => {
                                const info = SORT_FIELDS.find((f) => f.field === field)!;
                                const index = columnSort.findIndex((r) => r.field === field);
                                const rule = index >= 0 ? columnSort[index] : null;
                                return (
                                  <li
                                    key={field}
                                    className={`flex items-center gap-1.5 p-1.5 rounded-lg border ${
                                      rule
                                        ? 'border-violet-200 dark:border-violet-800 bg-violet-50/60 dark:bg-violet-950/30'
                                        : 'border-slate-200 dark:border-slate-800'
                                    }`}
                                  >
                                    <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={Boolean(rule)}
                                        onChange={() => updateColumnSort(toggleSortField(columnSort, field))}
                                        className="rounded border-slate-300 text-violet-600 focus:ring-violet-600"
                                      />
                                      <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                                        {rule ? `${index + 1}. ` : ''}
                                        {info.label}
                                      </span>
                                    </label>
                                    {rule && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => updateColumnSort(flipSortDir(columnSort, field))}
                                          title="Flip direction"
                                          aria-label={`${info.label}: ${info.dirLabels[rule.dir]}. Flip direction`}
                                          className="px-1.5 py-0.5 text-[10px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                                        >
                                          {info.dirLabels[rule.dir]}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={index === 0}
                                          onClick={() => updateColumnSort(moveSortRule(columnSort, field, -1))}
                                          aria-label={`Move ${info.label} up`}
                                          className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30"
                                        >
                                          <ArrowUp className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={index === columnSort.length - 1}
                                          onClick={() => updateColumnSort(moveSortRule(columnSort, field, 1))}
                                          aria-label={`Move ${info.label} down`}
                                          className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30"
                                        >
                                          <ArrowDown className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        )}

                        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            disabled={activeFilterCount === 0}
                            onClick={resetAllFilters}
                            className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
                          >
                            Reset filters
                          </button>
                          <button
                            type="button"
                            onClick={() => setFiltersOpen(false)}
                            className="px-3 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap"
                          >
                            Done
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                <select
                  value={sprintFilter}
                  onChange={(e) => setSprintFilter(e.target.value)}
                  aria-label="Show tasks from sprint"
                  title="Show tasks from a sprint"
                  className="py-1.5 pl-2 pr-6 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200 max-w-[160px]"
                >
                  <option value="all">All sprints</option>
                  <option value="backlog">Backlog</option>
                  {sprints.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.status === 'active' ? ' (active)' : s.status === 'closed' ? ' (closed)' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setSprintsOpen(true)}
                  title="Plan sprints"
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Target className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Sprints</span>
                </button>
                {selectedSprint && (() => {
                  const p = sprintProgress(selectedSprint.id, tasks);
                  return (
                    <span
                      className="hidden xl:inline text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap"
                      title={selectedSprint.goal || undefined}
                    >
                      {p.done}/{p.total} pts{selectedSprint.endDate ? ` · ends ${selectedSprint.endDate}` : ''}
                    </span>
                  );
                })()}
              </div>

              <div
                role="group"
                aria-label="Workspace view"
                className="flex items-center gap-0.5 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('board')}
                  aria-pressed={viewMode === 'board'}
                  aria-label="Board view"
                  title="Board view"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === 'board'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Columns3 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Board</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('calendar')}
                  aria-pressed={viewMode === 'calendar'}
                  aria-label="Calendar view"
                  title="Calendar view"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === 'calendar'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <CalendarDays className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Calendar</span>
                </button>
              </div>

              {viewMode === 'board' && (
                <select
                  value={columnWidth}
                  onChange={(e) => setColumnWidth(e.target.value as ColumnWidthKey)}
                  aria-label="Column width"
                  title="Column width (for big screens and projectors)"
                  className="hidden sm:block py-1.5 pl-2 pr-6 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                >
                  {COLUMN_WIDTHS.map((w) => (
                    <option key={w.key} value={w.key}>
                      {w.label}
                    </option>
                  ))}
                </select>
              )}

              {viewMode === 'board' && (
                <div
                  role="group"
                  aria-label="Board task zoom"
                  className="hidden sm:flex items-center gap-0.5 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setBoardZoom((z) => Math.max(BOARD_ZOOM_MIN, z - BOARD_ZOOM_STEP))}
                    disabled={boardZoom <= BOARD_ZOOM_MIN}
                    aria-label="Zoom out tasks"
                    title="Shrink tasks"
                    className="p-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none rounded-md transition-colors"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setBoardZoom(100)}
                    disabled={boardZoom === 100}
                    title={boardZoom === 100 ? 'Task zoom: 100%' : 'Reset task zoom to 100%'}
                    aria-label={`Task zoom ${boardZoom} percent. Click to reset to 100 percent`}
                    className="px-1.5 py-0.5 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:hover:text-slate-700 dark:disabled:hover:text-slate-300 rounded-md transition-colors whitespace-nowrap min-w-[3.1rem] text-center"
                  >
                    {boardZoom}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setBoardZoom((z) => Math.min(BOARD_ZOOM_MAX, z + BOARD_ZOOM_STEP))}
                    disabled={boardZoom >= BOARD_ZOOM_MAX}
                    aria-label="Zoom in tasks"
                    title="Enlarge tasks"
                    className="p-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none rounded-md transition-colors"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="hidden md:block text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                {effectivePermissions.roleLabel} · {tasks.length}{' '}
                {tasks.length === 1 ? 'task' : 'tasks'} · {completedCount} completed ·{' '}
                {columns.length} {columns.length === 1 ? 'column' : 'columns'}
              </div>
            </div>
          </div>
        )}

        {workspacePage !== 'admin' && activeBoard && (
          <BlockedStrip
            tasks={tasks}
            assigneeNames={assigneeNameMap}
            now={clockNow}
            onOpenTask={(task) => {
              setTaskModalFocusChat(false);
              setSelectedTaskId(task.id);
            }}
            actions={
              <button
                type="button"
                onClick={() => setBlockStatsOpen(true)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 dark:text-red-300 hover:underline"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Block stats
              </button>
            }
          />
        )}

        {/* Main Workspace Canvas or Admin Page */}
        {workspacePage === 'admin' && isAdmin ? (
          <AdminPage
            uid={user.uid}
            isBootstrapAdmin={isBootstrapAdmin}
            totalBoardsCount={boards.length}
            boardBackgrounds={boardBackgrounds}
            onBackToWorkspace={() => setWorkspacePage('workspace')}
          />
        ) : (
        <>
        {eggActive && activeBoard?.backgroundImageUrl && (
          <BackgroundEggLayer backgroundUrl={activeBoard.backgroundImageUrl} targetRef={boardCanvasRef} />
        )}
        {builtInFilesActive && (
          <BoardAnimationLayer
            effect="files"
            targetRef={boardCanvasRef}
            color={palettes[theme].accent}
            columnColors={builtInFilesColors}
            intensity="medium"
            watchSpeed
            onTooSlow={() => {
              setEggsOnHere(false);
              setEggsHereState(false);
            }}
          />
        )}
        {canvasAnimation && (
          <BoardAnimationLayer
            effect={canvasAnimation}
            targetRef={boardCanvasRef}
            color={boardAnimation.color || palettes[theme].accent}
            columnColors={animationColumnColors}
            intensity={boardAnimation.intensity}
            watchSpeed={boardAnimation.autoOff}
            onTooSlow={() => {
              setAnimationPausedHere(true);
              setAnimationPausedHereState(true);
            }}
          />
        )}
        <main
          ref={boardCanvasRef}
          style={
            neonActive
              ? ({
                  ...boardCanvasStyle,
                  '--anim-accent': boardAnimation.color || palettes[theme].accent,
                  '--neon-strength': boardAnimation.intensity === 'light' ? 0.55 : boardAnimation.intensity === 'heavy' ? 1.2 : 0.85,
                } as CSSProperties)
              : boardCanvasStyle
          }
          className={`cadence-board-canvas flex-1 p-4 sm:p-6 ${canvasAnimation || eggActive || builtInFilesActive ? 'cadence-anim-on' : ''} ${
            neonActive ? 'cadence-anim-neon' : ''
          } ${
            activeBoard && viewMode === 'calendar'
              ? 'overflow-hidden flex flex-col'
              : 'overflow-x-auto overflow-y-hidden'
          } ${
            activeBoard && viewMode === 'board' && safeBoardBackgroundUrl
              ? 'board-custom-bg cadence-phone-columns'
              : ''
          } ${
            activeBoard && viewMode === 'board' && boardOpacityActive ? 'board-translucent-surfaces' : ''
          }`}
        >
          {!activeBoard ? (
            <div className="h-full flex items-center justify-center">
              <div className="max-w-sm text-center space-y-3">
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  No Board Selected
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {isAdmin || canCreateBoards
                    ? "Create a new board or join a teammate's shared board with a board code or link."
                    : "Join a teammate's shared board with a board code or link, or ask an administrator for permission to create boards."}
                </p>
                <div className="flex items-center justify-center gap-3 pt-1">
                  {(isAdmin || canCreateBoards) && (
                    <button
                      type="button"
                      onClick={() => setBoardModalState({ mode: 'create' })}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Create Board</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setJoinModalState({})}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <span>Join Board</span>
                  </button>
                </div>
              </div>
            </div>
          ) : viewMode === 'calendar' ? (
            <CalendarTimelineView
              board={activeBoard}
              columns={columns}
              tasks={filteredTasks}
              assigneeNames={assigneeNameMap}
              messageCounts={messageCounts}
              canToggleComplete={effectivePermissions.canEditTasks}
              onSelectTask={(task) => {
                setTaskModalFocusChat(false);
                setSelectedTaskId(task.id);
              }}
              onToggleTaskComplete={(task) =>
                toggleTaskCompleted(activeBoard.id, task.id, !task.completed, task.title)
              }
            />
          ) : (
            <>
            <div
              onTouchStart={phoneOneColumn ? handleColumnTouchStart : undefined}
              onTouchEnd={phoneOneColumn ? handleColumnTouchEnd : undefined}
              className={`${phoneOneColumn ? 'cadence-phone-swipe' : ''} flex items-start gap-4 ${
                columnWidth === 'fill' ? 'w-full' : 'min-w-max'
              } ${phoneOneColumn ? 'max-sm:min-w-0 max-sm:w-full' : ''} h-full`}
            >
              {columns.map((col, colIndex) => {
                const baseWidth = COLUMN_WIDTHS.find((w) => w.key === columnWidth)?.cls ?? 'w-[320px] shrink-0';
                const shownOnPhone = colIndex === Math.min(phoneColumnIndex, columns.length - 1);
                const widthClassName = phoneOneColumn
                  ? shownOnPhone
                    ? `${baseWidth} max-sm:w-full max-sm:min-w-0 max-sm:flex-1 ${phoneSlide}`
                    : `${baseWidth} max-sm:hidden`
                  : baseWidth;
                const colTasks = sortColumnTasks(
                  filteredTasks.filter((t) => t.columnId === col.id),
                  columnSort,
                  assigneeNameMap
                );

                return (
                  <KanbanColumn
                    key={col.id}
                    column={col}
                    tasks={colTasks}
                    pointsTotal={colTasks.reduce((sum, t) => sum + (t.storyPoints ?? 0), 0)}
                    canCreateTasks={effectivePermissions.canCreateTasks}
                    canEditTasks={effectivePermissions.canEditTasks}
                    canManageColumns={effectivePermissions.canManageColumns}
                    assigneeNames={assigneeNameMap}
                    messageCounts={messageCounts}
                    subtasksByTask={subtasksByTask}
                    taskZoom={boardZoom / 100}
                    widthClassName={widthClassName}
                    phoneNav={
                      phoneOneColumn
                        ? {
                            index: colIndex,
                            count: columns.length,
                            onStep: stepPhoneColumn,
                          }
                        : undefined
                    }
                    draggedTaskId={draggedTask?.id ?? null}
                    dropTarget={dropTarget}
                    isReviewBlockedDrop={Boolean(
                      draggedTask &&
                        draggedTask.columnId !== col.id &&
                        isColumnReviewGated(col) &&
                        !draggedTask.reviewed
                    )}
                    isPrereqLockedDrop={Boolean(
                      draggedTask &&
                        !checkPrereqGate(draggedTask, col.id, activeBoard, columns, boardTaskById).allowed
                    )}
                    isPrereqGate={activeBoard.prereqGateColumnId === col.id}
                    waitingByTask={waitingByTask}
                    onDragStartTask={handleDragStartTask}
                    onDragEndTask={handleDragEndTask}
                    onDragOverColumn={handleDragOverColumn}
                    onDragLeaveColumn={handleDragLeaveColumn}
                    onDropOnColumn={handleDropOnColumn}
                    onSelectTask={(task) => {
                      setTaskModalFocusChat(false);
                      setSelectedTaskId(task.id);
                    }}
                    onToggleTaskComplete={(task) =>
                      toggleTaskCompleted(activeBoard.id, task.id, !task.completed, task.title)
                    }
                    onToggleSubtask={(task, sub) => void handleToggleSubtask(task, sub)}
                    canToggleSubtask={(task, sub) => !!user && canTickSubtask(sub, task, user.uid, effectivePermissions)}
                    onQuickCreateTask={handleQuickCreateTask}
                    onOpenColumnSettings={(column) => setEditingColumnId(column.id)}
                  />
                );
              })}

              {effectivePermissions.canManageColumns && (
                <div className={`w-[280px] shrink-0 ${phoneOneColumn ? 'max-sm:hidden' : ''}`}>
                  {addingColumn ? (
                    <form
                      onSubmit={handleCreateColumn}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5"
                    >
                      <input
                        type="text"
                        autoFocus
                        maxLength={LIMITS.COLUMN_TITLE_MAX}
                        value={newColumnTitle}
                        onChange={(e) => setNewColumnTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setAddingColumn(false);
                            setNewColumnTitle('');
                          }
                        }}
                        placeholder="Column name..."
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={savingColumn || !newColumnTitle.trim()}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md whitespace-nowrap"
                        >
                          {savingColumn ? 'Adding...' : 'Add column'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddingColumn(false);
                            setNewColumnTitle('');
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingColumn(true)}
                      className="w-full flex items-center justify-center gap-2 px-4 py-3 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100/60 dark:bg-slate-900/30 hover:bg-slate-100 dark:hover:bg-slate-900/60 border border-dashed border-slate-300 dark:border-slate-800 rounded-xl transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Add column</span>
                    </button>
                  )}
                </div>
              )}
            </div>
            </>
          )}
        </main>
        </>
        )}

        <PhoneTabBar
          myWorkCount={myWorkTotal}
          chatCount={allMessages.length}
          alertCount={upcomingNotificationsCount + unseenBlockedCount + unseenMentionsCount}
          alertUrgent={unseenBlockedCount > 0}
          onOpenBoards={() => setMobileSidebarOpen(true)}
          onOpenMyWork={() => setMyWorkState({ tab: 'work', since: loadLastSeen(user.uid) })}
          onNewTask={
            workspacePage !== 'admin' && activeBoard && effectivePermissions.canCreateTasks && columns.length > 0
              ? () => setCreateTaskOpen(true)
              : undefined
          }
          onOpenChats={() => setAllChatsOpen(true)}
          onOpenAlerts={openNotifications}
        />
      </div>

      {/* Modals */}
      {managerBgOpen && activeBoard && canManagerChangeBackground && (
        <BoardBackgroundModal
          board={activeBoard}
          backgrounds={boardBackgrounds}
          canEdit
          isAdmin={false}
          animation={boardAnimationPanel}
          onClose={() => setManagerBgOpen(false)}
        />
      )}
      {boardModalState && (
        <BoardModal
          key={`${boardModalState.mode}-${boardModalState.createTab ?? 'template'}-${boardModalState.cloneSourceBoardId ?? boardModalState.board?.id ?? 'new'}`}
          uid={user.uid}
          ownerDisplayName={profile?.displayName}
          mode={boardModalState.mode}
          board={boardModalState.board}
          boards={orderedBoards}
          boardBackgrounds={boardBackgrounds}
          initialCreateTab={boardModalState.createTab}
          initialCloneSourceBoardId={boardModalState.cloneSourceBoardId ?? activeBoard?.id}
          isAdmin={isAdmin}
          canCreateBoards={isAdmin || canCreateBoards}
          columns={boardModalState.mode === 'edit' ? columns : undefined}
          animation={
            boardModalState.mode === 'edit' && boardModalState.board?.id === activeBoard?.id
              ? boardAnimationPanel
              : undefined
          }
          tasks={boardModalState.mode === 'edit' ? tasks : undefined}
          subtasksByTask={boardModalState.mode === 'edit' ? subtasksByTask : undefined}
          messages={boardModalState.mode === 'edit' ? boardMessages : undefined}
          assigneeNames={boardModalState.mode === 'edit' ? assigneeNameMap : undefined}
          onCreated={handleSelectBoard}
          onRequestClone={(sourceBoard) =>
            setBoardModalState({
              mode: 'create',
              createTab: 'clone',
              cloneSourceBoardId: sourceBoard.id,
            })
          }
          onOpenAdminBackgrounds={
            isAdmin ? () => setWorkspacePage('admin') : undefined
          }
          onDeleted={(deletedId) => {
            if (activeBoardId === deletedId) {
              const remaining = boards.filter((b) => b.id !== deletedId);
              setActiveBoardId(remaining[0]?.id ?? null);
            }
          }}
          onClose={() => setBoardModalState(null)}
        />
      )}

      {docsOpen && <DocsModal onClose={() => setDocsOpen(false)} />}

      {notificationsOpen && (
        <NotificationsModal
          uid={user.uid}
          isAdmin={isAdmin}
          boards={orderedBoards}
          activeBoard={activeBoard}
          activeBoardCanEdit={effectivePermissions.canEditTasks}
          allTasks={allTasks}
          allMessages={allMessages}
          checklistNotes={checklistNotes}
          onDismissNote={(id) => void deleteMyNotification(user.uid, id).catch(() => undefined)}
          blockedAlerts={blockedAlerts}
          unlockedItems={unlockedItems}
          initialTab={notificationsTab}
          onOpenTask={handleOpenTaskFromNotification}
          onClose={() => setNotificationsOpen(false)}
        />
      )}

      {sprintsOpen && activeBoard && user && (
        <SprintsModal
          uid={user.uid}
          board={activeBoard}
          sprints={sprints}
          tasks={tasks}
          canManage={isAdmin || (activeBoard.status === 'active' && effectivePermissions.canManageColumns)}
          onClose={() => setSprintsOpen(false)}
        />
      )}

      {blockStatsOpen && activeBoard && (
        <BlockStatsModal board={activeBoard} onClose={() => setBlockStatsOpen(false)} />
      )}

      {myWorkState && (
        <MyWorkModal
          uid={user.uid}
          tasks={allTasks}
          messages={allMessages}
          boards={boardMap}
          columnsByBoard={allColumns}
          initialTab={myWorkState.tab}
          digestSince={myWorkState.since}
          onOpenTask={(boardId, taskId, focusChat) => {
            setMyWorkState(null);
            void handleOpenTaskFromNotification(boardId, taskId, focusChat);
          }}
          onClose={() => setMyWorkState(null)}
        />
      )}

      {activityOpen && activeBoard && (
        <ActivityModal
          board={activeBoard}
          columns={columns}
          tasks={tasks}
          members={members}
          onOpenTask={(boardId, taskId) => {
            setActivityOpen(false);
            void handleOpenTaskFromNotification(boardId, taskId);
          }}
          onClose={() => setActivityOpen(false)}
        />
      )}

      {allChatsOpen && (
        <AllChatsModal
          uid={user.uid}
          senderName={profile?.displayName || user.displayName || 'Team Member'}
          isAdmin={isAdmin}
          boards={orderedBoards}
          activeBoard={activeBoard}
          activeBoardColumns={columns}
          activeBoardTasks={tasks}
          allMessages={allMessages}
          onOpenTask={handleOpenTaskFromChats}
          onClose={() => setAllChatsOpen(false)}
        />
      )}

      {shareModalOpen && activeBoard && (
        <ShareBoardModal
          uid={user.uid}
          currentUserDisplayName={profile?.displayName}
          isAdmin={isAdmin}
          board={activeBoard}
          members={members}
          canManageSharing={effectivePermissions.canManageSharing}
          onClose={() => setShareModalOpen(false)}
        />
      )}

      {joinModalState && (
        <JoinBoardModal
          user={user}
          initialBoardId={joinModalState.boardId}
          initialInviteId={joinModalState.inviteId}
          initialBoardCode={joinModalState.boardCode}
          initialError={joinModalState.initialError}
          onJoined={handleSelectBoard}
          onClose={() => setJoinModalState(null)}
        />
      )}

      {createTaskOpen && activeBoard && (
        <CreateTaskModal
          uid={user.uid}
          board={activeBoard}
          columns={columns}
          tasks={tasks}
          assigneeOptions={assigneeOptions}
          canAssignTasks={effectivePermissions.canAssignTasks}
          defaultSprintId={selectedSprint?.id}
          defaultColumnId={
            phoneOneColumn && window.matchMedia('(max-width: 639px)').matches
              ? columns[Math.min(phoneColumnIndex, columns.length - 1)]?.id
              : undefined
          }
          onClose={() => setCreateTaskOpen(false)}
        />
      )}

      {selectedTask && activeBoard && (
        <TaskDetailModal
          key={selectedTask.id}
          uid={user.uid}
          senderName={profile?.displayName || user.displayName || 'Team Member'}
          isAdmin={isAdmin}
          board={activeBoard}
          task={selectedTask}
          columns={columns}
          allTasks={tasks}
          messages={boardMessages}
          assigneeOptions={assigneeOptions}
          sprints={sprints}
          canCreateTasks={effectivePermissions.canCreateTasks}
          canEditTasks={effectivePermissions.canEditTasks}
          canDeleteTasks={effectivePermissions.canDeleteTasks}
          canAssignTasks={effectivePermissions.canAssignTasks}
          roleLabel={effectivePermissions.roleLabel}
          canManageColumns={effectivePermissions.canManageColumns}
          onOpenTask={(taskId) => {
            setTaskModalFocusChat(false);
            setSelectedTaskId(taskId);
          }}
          initialFocusChat={taskModalFocusChat}
          onToggleSubtask={handleToggleSubtask}
          onClose={() => {
            setSelectedTaskId(null);
            setTaskModalFocusChat(false);
          }}
        />
      )}

      {editingColumn && activeBoard && (
        <ColumnSettingsModal
          boardId={activeBoard.id}
          prereqGateColumnId={activeBoard.prereqGateColumnId ?? ''}
          column={editingColumn}
          columns={columns}
          allTasks={tasks}
          onClose={() => setEditingColumnId(null)}
        />
      )}

      {autoMoveToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 sm:bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-[60] sm:max-w-md bg-slate-900 dark:bg-slate-100 text-slate-100 dark:text-slate-900 border border-slate-700 dark:border-slate-300 rounded-xl shadow-lg px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1 text-xs">
            <p className="font-medium truncate">
              Moved &ldquo;{autoMoveToast.taskTitle}&rdquo;
            </p>
            <p className="text-slate-300 dark:text-slate-600 flex items-center gap-1 truncate mt-0.5">
              <span className="truncate">{autoMoveToast.fromColumnTitle}</span>
              <ArrowRight className="w-3 h-3 shrink-0" />
              <span className="font-medium text-white dark:text-slate-950 truncate">
                {autoMoveToast.toColumnTitle}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleUndoAutoMove()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              onClick={() => setAutoMoveToast(null)}
              aria-label="Dismiss notification"
              className="p-1 text-slate-400 hover:text-white dark:text-slate-500 dark:hover:text-slate-900 rounded-md transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {reviewBlockToast && (
        <div
          role="alert"
          className="fixed bottom-20 sm:bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-[60] sm:max-w-md bg-slate-900 dark:bg-slate-100 text-slate-100 dark:text-slate-900 border border-amber-500/60 dark:border-amber-600 rounded-xl shadow-lg px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1 text-xs">
            <ShieldAlert className="w-4 h-4 text-amber-400 dark:text-amber-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-medium truncate">
                {reviewBlockToast.reason === 'prereq'
                  ? `"${reviewBlockToast.taskTitle}" is waiting on ${reviewBlockToast.waitingCount ?? 0} task${reviewBlockToast.waitingCount === 1 ? '' : 's'}`
                  : reviewBlockToast.reason === 'automove'
                    ? `Checklist done for "${reviewBlockToast.taskTitle}"`
                    : `"${reviewBlockToast.taskTitle}" needs review first`}
              </p>
              <p className="text-slate-300 dark:text-slate-600 mt-0.5">
                {reviewBlockToast.reason === 'prereq'
                  ? 'Finish its prerequisites before moving it to '
                  : 'Mark this task as Reviewed before moving to '}
                <span className="font-medium text-white dark:text-slate-950">
                  {reviewBlockToast.targetColumnTitle}
                </span>
                .
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setTaskModalFocusChat(false);
                setSelectedTaskId(reviewBlockToast.taskId);
                setReviewBlockToast(null);
              }}
              className="px-2.5 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              Open Task
            </button>
            {reviewBlockToast.override && (
              <button
                type="button"
                onClick={() => {
                  const run = reviewBlockToast.override;
                  setReviewBlockToast(null);
                  void run?.();
                }}
                title="Board Manager / teacher override"
                className="px-2.5 py-1.5 text-xs font-semibold border border-amber-500 text-amber-300 dark:text-amber-700 hover:bg-amber-500/20 rounded-lg transition-colors whitespace-nowrap"
              >
                Move anyway
              </button>
            )}
            <button
              type="button"
              onClick={() => setReviewBlockToast(null)}
              aria-label="Dismiss notification"
              className="p-1 text-slate-400 hover:text-white dark:text-slate-500 dark:hover:text-slate-900 rounded-md transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {themeModal}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
