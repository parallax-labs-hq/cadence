import type { Timestamp } from 'firebase/firestore';

export type Priority = 'low' | 'medium' | 'high' | 'urgent';
export type ThemeMode = 'light' | 'dark';
export type BoardStatus = 'active' | 'archived';
export type BuiltInBoardRole = 'viewer' | 'contributor' | 'editor' | 'manager';
export type BoardRole = BuiltInBoardRole | 'custom';

export const ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
export const CODE_REGEX = /^[A-Z0-9]{8}$/;

// School-specific values come from .env.local (see .env.example) so the public
// repo holds no personal or school details. firestore.rules gets the same values
// at deploy time via scripts/build-rules.mjs.
const envAdminEmail = String(import.meta.env.VITE_BOOTSTRAP_ADMIN_EMAIL ?? '').trim().toLowerCase();
const envSchoolDomain = String(import.meta.env.VITE_SCHOOL_DOMAIN ?? '')
  .trim()
  .toLowerCase()
  .replace(/^@/, '');

if (!envAdminEmail || !envSchoolDomain) {
  console.warn(
    '[cadence] VITE_BOOTSTRAP_ADMIN_EMAIL and/or VITE_SCHOOL_DOMAIN are not set. ' +
      'Admin and self-join features stay off until you add them to .env.local.'
  );
}

export const BOOTSTRAP_ADMIN_EMAIL = envAdminEmail;
export const BOOTSTRAP_ADMIN_EMAILS: readonly string[] = envAdminEmail ? [envAdminEmail] : [];

export const ALLOWED_SELF_JOIN_DOMAIN = envSchoolDomain;
/** Domain to show in input placeholders and help text. */
export const DISPLAY_SCHOOL_DOMAIN = envSchoolDomain || 'school.example';

export function isBootstrapAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return BOOTSTRAP_ADMIN_EMAILS.includes(normalized);
}

export function isAllowedDomainEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  if (!ALLOWED_SELF_JOIN_DOMAIN) return false;
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf('@');
  return at > 0 && !/[\s/]/.test(normalized) && normalized.slice(at + 1) === ALLOWED_SELF_JOIN_DOMAIN && normalized.indexOf('@') === at;
}

export const LIMITS = {
  ID_MAX: 128,
  USER_DISPLAY_NAME_MAX: 80,
  USER_PHOTO_URL_MAX: 500,
  USER_EMAIL_MAX: 254,
  USER_BOARD_ORDER_MAX: 200,
  BOARD_TITLE_MAX: 80,
  BOARD_DESC_MAX: 300,
  BOARD_BG_URL_MAX: 500,
  BOARD_BG_LABEL_MAX: 60,
  BOARD_CUSTOM_ROLES_MAX: 8,
  CUSTOM_ROLE_NAME_MAX: 40,
  COLUMN_TITLE_MAX: 50,
  COLUMN_WIP_MAX: 100,
  COLUMN_COLOR_RULES_MAX: 6,
  TASK_TITLE_MAX: 140,
  TASK_DESC_MAX: 2000,
  TASK_TAGS_MAX: 5,
  TASK_TAG_LENGTH_MAX: 24,
  TASK_DUE_DATE_MAX: 32,
  TASK_LINKS_MAX: 8,
  TASK_LINK_LABEL_MAX: 60,
  TASK_LINK_URL_MAX: 500,
  TASK_MILESTONES_MAX: 8,
  TASK_MILESTONE_TITLE_MAX: 60,
  SUBTASK_TITLE_MAX: 140,
  MESSAGE_TEXT_MAX: 1000,
  MESSAGE_MENTIONS_MAX: 10,
  ACTIVITY_DETAIL_MAX: 200,
  SPRINT_NAME_MAX: 60,
  SPRINT_GOAL_MAX: 300,
  STORY_POINTS_MAX: 100,
  BLOCKED_NOTE_MAX: 300,
  TASK_PREREQS_MAX: 5,
  BLOCKED_MENTIONS_MAX: 10,
  UNBLOCK_NOTE_MAX: 200,
  ACTIVITY_FEED_MAX: 150,
  INVITE_LABEL_MAX: 60,
  WHITELIST_LABEL_MAX: 80,
  CODE_LENGTH: 8,
  POSITION_MAX: 1000000,
} as const;

export type TaskLinkKind = 'pr' | 'repo' | 'file' | 'doc' | 'other';

export interface TaskLink {
  label: string;
  url: string;
  kind: TaskLinkKind;
}

export interface TaskMilestone {
  id: string;
  title: string;
  date: string;
}

export type PresetColumnBgColor = 'slate' | 'amber' | 'red' | 'emerald' | 'blue' | 'violet';
export type ColumnBgColor = PresetColumnBgColor | (string & {});

export interface ColumnColorRule {
  threshold: number;
  color: ColumnBgColor;
}

export interface BoardPermissions {
  canView: boolean;
  canCreateTasks: boolean;
  canEditTasks: boolean;
  canDeleteTasks: boolean;
  canManageColumns: boolean;
  canAssignTasks: boolean;
}

export const BUILTIN_ROLE_KEYS: BuiltInBoardRole[] = [
  'viewer',
  'contributor',
  'editor',
  'manager',
];

export const ROLE_PRESETS: Record<
  BoardRole,
  { label: string; description: string; permissions: BoardPermissions }
> = {
  viewer: {
    label: 'Viewer',
    description: 'View board, columns, and tasks only',
    permissions: {
      canView: true,
      canCreateTasks: false,
      canEditTasks: false,
      canDeleteTasks: false,
      canManageColumns: false,
      canAssignTasks: false,
    },
  },
  contributor: {
    label: 'Contributor',
    description: 'View, create tasks, edit & move cards',
    permissions: {
      canView: true,
      canCreateTasks: true,
      canEditTasks: true,
      canDeleteTasks: false,
      canManageColumns: false,
      canAssignTasks: false,
    },
  },
  editor: {
    label: 'Editor',
    description: 'Create, edit, move, and delete tasks',
    permissions: {
      canView: true,
      canCreateTasks: true,
      canEditTasks: true,
      canDeleteTasks: true,
      canManageColumns: false,
      canAssignTasks: false,
    },
  },
  manager: {
    label: 'Board Manager',
    description: 'Create, edit, delete tasks, assign people/reviewers, plus add & manage columns',
    permissions: {
      canView: true,
      canCreateTasks: true,
      canEditTasks: true,
      canDeleteTasks: true,
      canManageColumns: true,
      canAssignTasks: true,
    },
  },
  custom: {
    label: 'Custom',
    description: 'Custom permission set (does not match a saved role)',
    permissions: {
      canView: true,
      canCreateTasks: false,
      canEditTasks: false,
      canDeleteTasks: false,
      canManageColumns: false,
      canAssignTasks: false,
    },
  },
};

export interface BoardCustomRole {
  id: string;
  name: string;
  canCreateTasks: boolean;
  canEditTasks: boolean;
  canDeleteTasks: boolean;
  canManageColumns: boolean;
  canAssignTasks?: boolean;
}

export interface PermissionShape {
  canCreateTasks: boolean;
  canEditTasks: boolean;
  canDeleteTasks: boolean;
  canManageColumns: boolean;
  canAssignTasks?: boolean;
  role?: BoardRole;
}

export function hasAssignPermission(
  item: { canAssignTasks?: boolean; role?: BoardRole } | null | undefined
): boolean {
  if (!item) return false;
  if (item.role === 'manager') return true;
  return Boolean(item.canAssignTasks);
}

export function permissionsMatch(a: PermissionShape, b: PermissionShape): boolean {
  return (
    a.canCreateTasks === b.canCreateTasks &&
    a.canEditTasks === b.canEditTasks &&
    a.canDeleteTasks === b.canDeleteTasks &&
    a.canManageColumns === b.canManageColumns &&
    hasAssignPermission(a) === hasAssignPermission(b)
  );
}

export interface ResolvedBoardRole {
  role: BoardRole;
  customRoleId?: string;
  customRoleName?: string;
  selectValue: string;
  label: string;
  description: string;
}

export function resolveRoleFromPermissions(
  perms: PermissionShape,
  customRoles: BoardCustomRole[] = []
): ResolvedBoardRole {
  for (const key of BUILTIN_ROLE_KEYS) {
    if (permissionsMatch(perms, ROLE_PRESETS[key].permissions)) {
      return {
        role: key,
        selectValue: key,
        label: ROLE_PRESETS[key].label,
        description: ROLE_PRESETS[key].description,
      };
    }
  }

  for (const cr of customRoles) {
    if (permissionsMatch(perms, cr)) {
      return {
        role: 'custom',
        customRoleId: cr.id,
        customRoleName: cr.name,
        selectValue: `custom:${cr.id}`,
        label: cr.name,
        description: `Custom board role (${cr.name})`,
      };
    }
  }

  return {
    role: 'custom',
    selectValue: 'custom',
    label: ROLE_PRESETS.custom.label,
    description: ROLE_PRESETS.custom.description,
  };
}

export function getRoleSelectionForValue(
  selectValue: string,
  currentPerms: BoardPermissions,
  customRoles: BoardCustomRole[] = []
): { role: BoardRole; customRoleName?: string; permissions: BoardPermissions } {
  if (
    selectValue === 'viewer' ||
    selectValue === 'contributor' ||
    selectValue === 'editor' ||
    selectValue === 'manager'
  ) {
    return {
      role: selectValue,
      permissions: { ...ROLE_PRESETS[selectValue].permissions },
    };
  }

  if (selectValue.startsWith('custom:')) {
    const targetId = selectValue.slice('custom:'.length);
    const matched = customRoles.find((cr) => cr.id === targetId);
    if (matched) {
      return {
        role: 'custom',
        customRoleName: matched.name,
        permissions: {
          canView: true,
          canCreateTasks: matched.canCreateTasks,
          canEditTasks: matched.canEditTasks,
          canDeleteTasks: matched.canDeleteTasks,
          canManageColumns: matched.canManageColumns,
          canAssignTasks: Boolean(matched.canAssignTasks),
        },
      };
    }
  }

  return {
    role: 'custom',
    permissions: { ...currentPerms, canView: true },
  };
}

export interface AdminRecord {
  uid: string;
  displayName: string;
  addedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface WhitelistEntry {
  email: string;
  label: string;
  active: boolean;
  canCreateBoards?: boolean;
  addedBy: string;
  inviteCode?: string;
  boardInviteBoardId?: string;
  boardInviteId?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AccessCode {
  id: string;
  label: string;
  active: boolean;
  canCreateBoards?: boolean;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface WhitelistAccessStatus {
  allowed: boolean;
  suspended: boolean;
  canCreateBoards: boolean;
  email: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  photoUrl?: string;
  activeBoardId?: string;
  boardOrder?: string[];
  theme: ThemeMode;
  /** UI Effect (glass, neon, ...) layered over the color theme; missing means 'none'. */
  effect?: import('../lib/themeEffects').UiEffect;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface BoardRef {
  boardId: string;
  userId: string;
  boardTitle: string;
  boardOwnerId: string;
  role: BoardRole;
  customRoleName?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type BoardBackgroundSourceType = 'build' | 'url';

export interface BoardBackground {
  id: string;
  label: string;
  imageUrl: string;
  sourceType: BoardBackgroundSourceType;
  active: boolean;
  sortOrder: number;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type BoardAnimationEffect = 'none' | 'fog' | 'rain' | 'neon' | 'packets' | 'files';
export type BoardAnimationIntensity = 'light' | 'medium' | 'heavy';

export interface Board {
  id: string;
  ownerId: string;
  ownerDisplayName?: string;
  title: string;
  description: string;
  status: BoardStatus;
  backgroundImageUrl?: string;
  surfaceOpacityEnabled?: boolean;
  surfaceOpacity?: number;
  /** Column panel opacity on phones, 0-100, over a background picture. Missing = 0: only the cards. */
  phoneColumnOpacity?: number;
  /** Board animation (Theme > Animation). 'none' or missing = off. */
  animationEffect?: BoardAnimationEffect;
  animationIntensity?: BoardAnimationIntensity;
  /** Turn the animation off on devices that can't keep up (default on). */
  animationAutoOff?: boolean;
  /** Animation color ('#rrggbb'); '' or missing = each person's Primary Accent. */
  animationColor?: string;
  customRoles?: BoardCustomRole[];
  /**
   * Prerequisite gate: tasks with unfinished prerequisites can't move into this
   * column or any column after it. '' or missing = no gate.
   */
  prereqGateColumnId?: string;
  /**
   * The gate column and every column after it, in board order (last entry = the
   * board's last column). The rules use it to enforce the gate; the app keeps it in
   * sync whenever a Board Manager has the board open.
   */
  prereqGatedColumnIds?: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface BoardMember {
  uid: string;
  boardId: string;
  ownerId: string;
  displayName: string;
  role: BoardRole;
  customRoleName?: string;
  canView: boolean;
  canCreateTasks: boolean;
  canEditTasks: boolean;
  canDeleteTasks: boolean;
  canManageColumns: boolean;
  canAssignTasks?: boolean;
  inviteId?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface BoardInvite {
  id: string;
  boardId: string;
  boardTitle?: string;
  joinCode?: string;
  ownerId: string;
  createdBy: string;
  label: string;
  role: BoardRole;
  customRoleName?: string;
  canCreateTasks: boolean;
  canEditTasks: boolean;
  canDeleteTasks: boolean;
  canManageColumns: boolean;
  canAssignTasks?: boolean;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface BoardCode {
  id: string;
  boardId: string;
  inviteId: string;
  ownerId: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PendingBoardJoinTarget {
  boardId?: string;
  inviteId?: string;
  boardCode?: string;
}

export interface PendingBoardGrant {
  boardId: string;
  email: string;
  emailHash: string;
  boardTitle: string;
  ownerId: string;
  createdBy: string;
  role: BoardRole;
  customRoleName?: string;
  canCreateTasks: boolean;
  canEditTasks: boolean;
  canDeleteTasks: boolean;
  canManageColumns: boolean;
  canAssignTasks?: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PendingBoardMemberNotice {
  emailHash: string;
  boardId: string;
  ownerId: string;
  createdBy: string;
  maskedEmail: string;
  role: BoardRole;
  customRoleName?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Column {
  id: string;
  boardId: string;
  ownerId: string;
  createdBy?: string;
  title: string;
  position: number;
  wipLimit: number;
  colorRules?: ColumnColorRule[];
  autoMoveOnComplete?: boolean;
  autoMoveTargetColumnId?: string;
  requireReviewBeforeMove?: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export function isColumnReviewGated(
  column: Pick<Column, 'title' | 'requireReviewBeforeMove'>
): boolean {
  if (typeof column.requireReviewBeforeMove === 'boolean') {
    return column.requireReviewBeforeMove;
  }
  return column.title.trim().toLowerCase() === 'done';
}

export interface Task {
  id: string;
  boardId: string;
  columnId: string;
  ownerId: string;
  createdBy?: string;
  assigneeId?: string;
  title: string;
  description: string;
  priority: Priority;
  position: number;
  tags: string[];
  dueDate: string;
  completed: boolean;
  placedOnColumnAt?: string;
  completedAt?: string;
  links?: TaskLink[];
  milestones?: TaskMilestone[];
  notificationsEnabled?: boolean;
  reviewerId?: string;
  reviewed?: boolean;
  reviewedAt?: string;
  reviewedBy?: string;
  /** Sprint this task is planned for; '' or missing = backlog. */
  sprintId?: string;
  /** Story point estimate; 0 or missing = not estimated. */
  storyPoints?: number;
  /** Tasks that must be done before this one can pass the board's gate column ("Blocked by"). */
  prerequisiteIds?: string[];
  /** Blocked flag: raised by the assignee or an editor when work hits a wall. */
  blocked?: boolean;
  blockedReason?: BlockedReason | '';
  blockedNote?: string;
  /** Who raised the flag. */
  blockedBy?: string;
  blockedAt?: Timestamp | null;
  /** Optional teammate the card is waiting on. */
  blockerUserId?: string;
  /** Optional task on the same board that the card is waiting on. */
  blockerTaskId?: string;
  /** UIDs @mentioned in the block note. */
  blockedMentions?: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type BlockedReason = 'teammate' | 'technical' | 'requirements' | 'other';

export const BLOCKED_REASONS: Record<BlockedReason, string> = {
  teammate: 'Waiting on a teammate',
  technical: 'Technical problem',
  requirements: 'Unclear requirements',
  other: 'Other',
};

export type SprintStatus = 'planned' | 'active' | 'closed';

/** A time-boxed iteration on a board (boards/{boardId}/sprints). */
export interface Sprint {
  id: string;
  boardId: string;
  ownerId: string;
  name: string;
  goal: string;
  startDate: string;
  endDate: string;
  status: SprintStatus;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

/** Fibonacci-style estimates offered in the UI (rules accept whole numbers 0-100). */
export const STORY_POINT_OPTIONS = [1, 2, 3, 5, 8, 13, 21] as const;

export interface Subtask {
  id: string;
  boardId: string;
  taskId: string;
  ownerId: string;
  createdBy?: string;
  title: string;
  /** Board member this checklist item belongs to ('' or missing = anyone). */
  assigneeId?: string;
  completed: boolean;
  position: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

/**
 * A note in someone's inbox (users/{uid}/notifications/{subtaskId}). Written by a teammate
 * when a checklist item is assigned to that person; only the recipient can read or delete it.
 */
export interface UserNotification {
  id: string;
  userId: string;
  kind: 'checklist_assigned';
  boardId: string;
  taskId: string;
  taskTitle: string;
  itemTitle: string;
  actorId: string;
  actorName: string;
  createdAt: Timestamp | null;
}

export interface TaskMessage {
  id: string;
  boardId: string;
  taskId: string;
  taskTitle: string;
  ownerId: string;
  senderId: string;
  senderName: string;
  text: string;
  /** UIDs of people @mentioned in the text (max LIMITS.MESSAGE_MENTIONS_MAX). */
  mentions?: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type ActivityAction =
  | 'created'
  | 'moved'
  | 'edited'
  | 'completed'
  | 'reopened'
  | 'assigned'
  | 'reviewer_set'
  | 'reviewed'
  | 'unreviewed'
  | 'deleted'
  | 'blocked'
  | 'unblocked';

/**
 * One entry in a board's activity log (boards/{boardId}/activity). Written by the
 * app after a task change succeeds. The rules guarantee actorId is the signed-in
 * user; `detail` holds a column id (moved), a user id (assigned, reviewer_set),
 * the block reason key (blocked) or how the block was solved (unblocked).
 */
export interface ActivityEntry {
  id: string;
  boardId: string;
  actorId: string;
  actorName: string;
  action: ActivityAction;
  taskId: string;
  taskTitle: string;
  detail: string;
  createdAt: Timestamp | null;
}

export type BoardTemplate = 'standard' | 'engineering' | 'minimal';

export const BOARD_TEMPLATES: Record<BoardTemplate, { label: string; columns: string[] }> = {
  standard: {
    label: 'Standard (Backlog, In Progress, Review, Done)',
    columns: ['Backlog', 'In Progress', 'Review', 'Done'],
  },
  engineering: {
    label: 'Engineering (Triage, Ready, Building, QA, Shipped)',
    columns: ['Triage', 'Ready', 'Building', 'QA', 'Shipped'],
  },
  minimal: {
    label: 'Minimal (To Do, Doing, Done)',
    columns: ['To Do', 'Doing', 'Done'],
  },
};
