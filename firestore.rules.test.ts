import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import fs from 'node:fs';
import { renderRules } from './scripts/rules-template.mjs';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

let testEnv: RulesTestEnvironment;

const ADMIN = { uid: 'admin_1', email: 'teacher@school.example', email_verified: true };
const ADMIN_ALT = { uid: 'admin_2', email: 'co_admin@school.example', email_verified: true };
const STUDENT_PERSONAL = { uid: 'student_personal', email: 'student.personal@gmail.example', email_verified: true };
const SPOOF_ADMIN = { uid: 'spoof_1', email: 'teacher@school.example', email_verified: false };
const CREATOR = { uid: 'creator_a', email: 'creator@example.com', email_verified: true };
const MEMBER_VIEWER = { uid: 'viewer_b', email: 'viewer@example.com', email_verified: true };
const MEMBER_CONTRIB = { uid: 'contrib_c', email: 'contrib@example.com', email_verified: true };
const MEMBER_MANAGER = { uid: 'manager_m', email: 'manager@example.com', email_verified: true };
const OUTSIDER = { uid: 'outsider_d', email: 'outsider@example.com', email_verified: true };
const UNWHITELISTED_EXTERNAL = { uid: 'blocked_ext', email: 'blocked@example.com', email_verified: true };
const UNWHITELISTED_DOMAIN = { uid: 'blocked_org', email: 'student_new@school.example', email_verified: true };

async function runTests() {
  testEnv = await initializeTestEnvironment({
    projectId: 'cadence-rbac-test',
    firestore: {
      // Fill the template placeholders with test values, the same way
      // scripts/build-rules.mjs does for deploys.
      rules: renderRules(fs.readFileSync('firestore.rules', 'utf8'), {
        adminEmail: 'teacher@school.example',
        domain: 'school.example',
      }),
    },
  });

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'boards', 'board_1'), {
      id: 'board_1',
      ownerId: CREATOR.uid,
      title: 'Shared Board',
      description: 'Team roadmap',
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'boards', 'board_archived'), {
      id: 'board_archived',
      ownerId: CREATOR.uid,
      title: 'Archived Board',
      description: 'Locked',
      status: 'archived',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'boards', 'board_1', 'columns', 'col_1'), {
      id: 'col_1',
      boardId: 'board_1',
      ownerId: CREATOR.uid,
      createdBy: CREATOR.uid,
      title: 'To Do',
      position: 1000,
      wipLimit: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'boards', 'board_1', 'tasks', 'task_1'), {
      id: 'task_1',
      boardId: 'board_1',
      columnId: 'col_1',
      ownerId: CREATOR.uid,
      createdBy: CREATOR.uid,
      assigneeId: '',
      title: 'Existing Task',
      description: '',
      priority: 'medium',
      position: 1000,
      tags: [],
      dueDate: '',
      completed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'boards', 'board_1', 'members', MEMBER_VIEWER.uid), {
      uid: MEMBER_VIEWER.uid,
      boardId: 'board_1',
      ownerId: CREATOR.uid,
      displayName: 'Viewer',
      role: 'viewer',
      canView: true,
      canCreateTasks: false,
      canEditTasks: false,
      canDeleteTasks: false,
      canManageColumns: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'boards', 'board_1', 'members', MEMBER_CONTRIB.uid), {
      uid: MEMBER_CONTRIB.uid,
      boardId: 'board_1',
      ownerId: CREATOR.uid,
      displayName: 'Contributor',
      role: 'contributor',
      canView: true,
      canCreateTasks: true,
      canEditTasks: true,
      canDeleteTasks: false,
      canManageColumns: false,
      canAssignTasks: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'boards', 'board_1', 'members', MEMBER_MANAGER.uid), {
      uid: MEMBER_MANAGER.uid,
      boardId: 'board_1',
      ownerId: CREATOR.uid,
      displayName: 'Board Manager',
      role: 'manager',
      canView: true,
      canCreateTasks: true,
      canEditTasks: true,
      canDeleteTasks: true,
      canManageColumns: true,
      canAssignTasks: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'boards', 'board_1', 'invites', 'inv_viewer'), {
      id: 'inv_viewer',
      boardId: 'board_1',
      ownerId: CREATOR.uid,
      createdBy: CREATOR.uid,
      label: 'Read only',
      role: 'viewer',
      canCreateTasks: false,
      canEditTasks: false,
      canDeleteTasks: false,
      canManageColumns: false,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'users', CREATOR.uid, 'private', 'info'), {
      uid: CREATOR.uid,
      email: CREATOR.email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    for (const allowedEmail of [CREATOR.email, MEMBER_VIEWER.email, MEMBER_CONTRIB.email, MEMBER_MANAGER.email, OUTSIDER.email]) {
      await setDoc(doc(db, 'whitelist', allowedEmail), {
        email: allowedEmail,
        label: 'Test Cohort',
        active: true,
        canCreateBoards: allowedEmail === CREATOR.email,
        addedBy: ADMIN.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await setDoc(doc(db, 'accessCodes', 'CADINACT'), {
      id: 'CADINACT',
      label: 'Expired Cohort',
      active: false,
      createdBy: ADMIN.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'admins', ADMIN_ALT.uid), {
      uid: ADMIN_ALT.uid,
      displayName: 'Co-Admin',
      addedBy: ADMIN.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  const dbAdmin = testEnv.authenticatedContext(ADMIN.uid, { email: ADMIN.email, email_verified: true }).firestore();
  const dbAdminAlt = testEnv.authenticatedContext(ADMIN_ALT.uid, { email: ADMIN_ALT.email, email_verified: true }).firestore();
  const dbStudentPersonal = testEnv.authenticatedContext(STUDENT_PERSONAL.uid, { email: STUDENT_PERSONAL.email, email_verified: true }).firestore();
  const dbSpoof = testEnv.authenticatedContext(SPOOF_ADMIN.uid, { email: SPOOF_ADMIN.email, email_verified: false }).firestore();
  const dbCreator = testEnv.authenticatedContext(CREATOR.uid, { email: CREATOR.email, email_verified: true }).firestore();
  const dbViewer = testEnv.authenticatedContext(MEMBER_VIEWER.uid, { email: MEMBER_VIEWER.email, email_verified: true }).firestore();
  const dbContrib = testEnv.authenticatedContext(MEMBER_CONTRIB.uid, { email: MEMBER_CONTRIB.email, email_verified: true }).firestore();
  const dbManager = testEnv.authenticatedContext(MEMBER_MANAGER.uid, { email: MEMBER_MANAGER.email, email_verified: true }).firestore();
  const dbOutsider = testEnv.authenticatedContext(OUTSIDER.uid, { email: OUTSIDER.email, email_verified: true }).firestore();
  const dbBlockedExt = testEnv.authenticatedContext(UNWHITELISTED_EXTERNAL.uid, { email: UNWHITELISTED_EXTERNAL.email, email_verified: true }).firestore();
  const dbBlockedDomain = testEnv.authenticatedContext(UNWHITELISTED_DOMAIN.uid, { email: UNWHITELISTED_DOMAIN.email, email_verified: true }).firestore();

  // 1. Admin Email Spoofing
  await assertFails(getDocs(collection(dbSpoof, 'boards')));

  // 2. Self-Assigned Global Admin
  await assertFails(
    setDoc(doc(dbOutsider, 'admins', OUTSIDER.uid), {
      uid: OUTSIDER.uid,
      displayName: 'Hack',
      addedBy: OUTSIDER.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // 3. Self-Assigned Board Membership
  await assertFails(
    setDoc(doc(dbOutsider, 'boards', 'board_1', 'members', OUTSIDER.uid), {
      uid: OUTSIDER.uid,
      boardId: 'board_1',
      ownerId: CREATOR.uid,
      displayName: 'Intruder',
      role: 'manager',
      canView: true,
      canCreateTasks: true,
      canEditTasks: true,
      canDeleteTasks: true,
      canManageColumns: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // 4. Invite Privilege Escalation
  await assertFails(
    setDoc(doc(dbOutsider, 'boards', 'board_1', 'members', OUTSIDER.uid), {
      uid: OUTSIDER.uid,
      boardId: 'board_1',
      ownerId: CREATOR.uid,
      displayName: 'Escalated',
      role: 'viewer',
      canView: true,
      canCreateTasks: true,
      canEditTasks: false,
      canDeleteTasks: false,
      canManageColumns: false,
      inviteId: 'inv_viewer',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // 5. Viewer Task Creation Bypass
  await assertFails(
    setDoc(doc(dbViewer, 'boards', 'board_1', 'tasks', 'task_v'), {
      id: 'task_v',
      boardId: 'board_1',
      columnId: 'col_1',
      ownerId: CREATOR.uid,
      createdBy: MEMBER_VIEWER.uid,
      assigneeId: '',
      title: 'Unauthorized',
      description: '',
      priority: 'low',
      position: 2000,
      tags: [],
      dueDate: '',
      completed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // 6. Contributor Column Tampering
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'columns', 'col_1'), {
      title: 'Renamed by Contrib',
      wipLimit: 0,
      updatedAt: serverTimestamp(),
    })
  );

  // 7. Unauthorized Task Deletion
  await assertFails(deleteDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1')));

  // 8. Non-Admin Archived Board Mutation
  await assertFails(
    updateDoc(doc(dbCreator, 'boards', 'board_archived'), {
      title: 'Reopened',
      description: 'Nope',
      updatedAt: serverTimestamp(),
    })
  );

  // 9. Blanket List Scraping
  await assertFails(getDocs(collection(dbOutsider, 'boards')));
  await assertFails(getDocs(collection(dbOutsider, 'emailLookup')));
  await assertFails(getDocs(collection(dbOutsider, 'users')));
  await assertFails(getDocs(collection(dbOutsider, 'boards', 'board_1', 'invites')));

  // 10. BoardRef Orphan Spoofing
  await assertFails(
    setDoc(doc(dbOutsider, 'users', OUTSIDER.uid, 'boardRefs', 'board_1'), {
      boardId: 'board_1',
      userId: OUTSIDER.uid,
      boardTitle: 'Shared Board',
      boardOwnerId: CREATOR.uid,
      role: 'viewer',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // 11. Shadow Field & Value Poisoning
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), {
      description: 'a'.repeat(3000),
      updatedAt: serverTimestamp(),
    })
  );

  // 12. PII Leak Attempt
  await assertFails(getDoc(doc(dbContrib, 'users', CREATOR.uid, 'private', 'info')));

  // 13. Outsider Assignee Injection
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), {
      assigneeId: OUTSIDER.uid,
      title: 'Existing Task',
      description: '',
      priority: 'medium',
      tags: [],
      dueDate: '',
      completed: false,
      updatedAt: serverTimestamp(),
    })
  );

  // 14. Chat Sender Spoofing & Outsider Chat Post
  await assertFails(
    setDoc(doc(dbOutsider, 'boards', 'board_1', 'messages', 'msg_bad1'), {
      id: 'msg_bad1',
      boardId: 'board_1',
      taskId: 'task_1',
      taskTitle: 'Existing Task',
      ownerId: CREATOR.uid,
      senderId: OUTSIDER.uid,
      senderName: 'Outsider',
      text: 'Hello',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    setDoc(doc(dbContrib, 'boards', 'board_1', 'messages', 'msg_bad2'), {
      id: 'msg_bad2',
      boardId: 'board_1',
      taskId: 'task_1',
      taskTitle: 'Existing Task',
      ownerId: CREATOR.uid,
      senderId: CREATOR.uid,
      senderName: 'Spoofed',
      text: 'Impersonated message',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // 15. Unsafe Task Link Injection
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), {
      links: [{ label: 'Bad', url: 'javascript:alert(1)', kind: 'other' }],
      updatedAt: serverTimestamp(),
    })
  );

  // 16. Column Color Rule Poisoning
  await assertFails(
    updateDoc(doc(dbCreator, 'boards', 'board_1', 'columns', 'col_1'), {
      title: 'To Do',
      wipLimit: 0,
      colorRules: [{ threshold: -1, color: 'javascript:alert(1)' }],
      updatedAt: serverTimestamp(),
    })
  );

  // 17. Unwhitelisted Access Bypass
  await assertFails(
    setDoc(doc(dbBlockedExt, 'users', UNWHITELISTED_EXTERNAL.uid), {
      uid: UNWHITELISTED_EXTERNAL.uid,
      displayName: 'Blocked User',
      theme: 'light',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(getDocs(collection(dbBlockedExt, 'whitelist')));
  await assertFails(getDoc(doc(dbBlockedExt, 'whitelist', CREATOR.email)));
  await assertFails(
    setDoc(doc(dbBlockedExt, 'whitelist', UNWHITELISTED_EXTERNAL.email), {
      email: UNWHITELISTED_EXTERNAL.email,
      label: 'Self-added',
      active: true,
      addedBy: UNWHITELISTED_EXTERNAL.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(getDocs(collection(dbBlockedExt, 'accessCodes')));
  await assertFails(
    setDoc(doc(dbBlockedDomain, 'whitelist', UNWHITELISTED_DOMAIN.email), {
      email: UNWHITELISTED_DOMAIN.email,
      label: 'Expired Cohort',
      active: true,
      addedBy: UNWHITELISTED_DOMAIN.uid,
      inviteCode: 'CADINACT',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // 18. Contributor Without canAssignTasks Assignment Attempt
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), {
      assigneeId: MEMBER_CONTRIB.uid,
      title: 'Existing Task',
      description: '',
      priority: 'medium',
      tags: [],
      dueDate: '',
      completed: false,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), {
      reviewerId: MEMBER_CONTRIB.uid,
      updatedAt: serverTimestamp(),
    })
  );

  // Positive assertions: Admin sees all boards; Contributor creates unassigned task; Creator & Board Manager assign tasks/reviewers; Viewer posts task chat; Outsider redeems viewer invite atomically
  await assertSucceeds(getDocs(collection(dbAdmin, 'boards')));
  await assertSucceeds(getDoc(doc(dbAdmin, 'boards', 'board_1')));
  await assertSucceeds(
    setDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_ok'), {
      id: 'task_ok',
      boardId: 'board_1',
      columnId: 'col_1',
      ownerId: CREATOR.uid,
      createdBy: MEMBER_CONTRIB.uid,
      assigneeId: '',
      title: 'Allowed Task',
      description: '',
      priority: 'medium',
      position: 2000,
      tags: ['team'],
      dueDate: '',
      completed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbCreator, 'boards', 'board_1', 'tasks', 'task_1'), {
      assigneeId: MEMBER_CONTRIB.uid,
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbCreator, 'boards', 'board_1', 'tasks', 'task_1'), {
      reviewerId: MEMBER_MANAGER.uid,
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_1'), {
      assigneeId: MEMBER_MANAGER.uid,
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_1'), {
      reviewerId: CREATOR.uid,
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_ok'), {
      title: 'Manager Updated Title',
      description: 'Updated notes from board manager',
      priority: 'high',
      tags: ['sprint'],
      dueDate: '2026-12-20',
      completed: false,
      completedAt: '',
      placedOnColumnAt: '2026-12-12',
      assigneeId: '',
      links: [],
      milestones: [{ id: 'ms_1', title: 'Review Gate', date: '2026-12-18' }],
      notificationsEnabled: true,
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_ok'), {
      columnId: 'col_1',
      position: 3000,
      placedOnColumnAt: '2026-12-12',
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_ok'), {
      title: 'Contributor Updated Title',
      description: '',
      priority: 'medium',
      tags: [],
      dueDate: '',
      completed: false,
      completedAt: '',
      placedOnColumnAt: '2026-12-12',
      assigneeId: '',
      links: [],
      milestones: [],
      notificationsEnabled: true,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(dbViewer, 'boards', 'board_1', 'tasks', 'task_ok'), {
      title: 'Viewer Forbidden',
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(dbViewer, 'boards', 'board_1', 'messages', 'msg_ok1'), {
      id: 'msg_ok1',
      boardId: 'board_1',
      taskId: 'task_1',
      taskTitle: 'Existing Task',
      ownerId: CREATOR.uid,
      senderId: MEMBER_VIEWER.uid,
      senderName: 'Viewer',
      text: 'Looks good to me!',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  const joinBatch = writeBatch(dbOutsider);
  joinBatch.set(doc(dbOutsider, 'boards', 'board_1', 'members', OUTSIDER.uid), {
    uid: OUTSIDER.uid,
    boardId: 'board_1',
    ownerId: CREATOR.uid,
    displayName: 'New Viewer',
    role: 'viewer',
    canView: true,
    canCreateTasks: false,
    canEditTasks: false,
    canDeleteTasks: false,
    canManageColumns: false,
    inviteId: 'inv_viewer',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  joinBatch.set(doc(dbOutsider, 'users', OUTSIDER.uid, 'boardRefs', 'board_1'), {
    boardId: 'board_1',
    userId: OUTSIDER.uid,
    boardTitle: 'Shared Board',
    boardOwnerId: CREATOR.uid,
    role: 'viewer',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(joinBatch.commit());
  await assertSucceeds(getDocs(query(collection(dbViewer, 'boards', 'board_1', 'tasks'), where('boardId', '==', 'board_1'))));
  await assertSucceeds(
    updateDoc(doc(dbCreator, 'boards', 'board_1', 'columns', 'col_1'), {
      title: 'To Do',
      wipLimit: 4,
      colorRules: [{ threshold: 3, color: '#f59e0b' }, { threshold: 4, color: '#ef4444' }],
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(getDoc(doc(dbBlockedExt, 'whitelist', UNWHITELISTED_EXTERNAL.email)));
  await assertFails(getDocs(collection(dbStudentPersonal, 'boards')));
  await assertSucceeds(getDocs(collection(dbAdmin, 'whitelist')));
  await assertSucceeds(getDocs(collection(dbAdminAlt, 'whitelist')));
  await assertSucceeds(
    setDoc(doc(dbAdminAlt, 'whitelist', 'external_guest@partner.org'), {
      email: 'external_guest@partner.org',
      label: 'External Partner',
      active: true,
      canCreateBoards: false,
      addedBy: ADMIN_ALT.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(deleteDoc(doc(dbAdminAlt, 'whitelist', 'external_guest@partner.org')));
  await assertSucceeds(
    setDoc(doc(dbAdmin, 'whitelist', 'student1@school.example'), {
      email: 'student1@school.example',
      label: 'Period 2',
      active: true,
      canCreateBoards: false,
      addedBy: ADMIN.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbAdmin, 'whitelist', 'student1@school.example'), {
      canCreateBoards: true,
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(dbAdmin, 'whitelist', 'student1@school.example'), {
      label: 'Period 3',
      active: false,
      canCreateBoards: false,
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(deleteDoc(doc(dbAdmin, 'whitelist', 'student1@school.example')));
  // Invalid non-8-char access codes rejected
  await assertFails(
    setDoc(doc(dbAdmin, 'accessCodes', 'SHORT'), {
      id: 'SHORT',
      label: 'Too Short',
      active: true,
      canCreateBoards: false,
      createdBy: ADMIN.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(dbAdmin, 'accessCodes', 'CADSP26A'), {
      id: 'CADSP26A',
      label: 'Spring 26',
      active: true,
      canCreateBoards: false,
      createdBy: ADMIN.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  // External user blocked from self-whitelisting even with an active 8-char code
  await assertFails(
    setDoc(doc(dbBlockedExt, 'whitelist', UNWHITELISTED_EXTERNAL.email), {
      email: UNWHITELISTED_EXTERNAL.email,
      label: 'Spring 26',
      active: true,
      canCreateBoards: false,
      addedBy: UNWHITELISTED_EXTERNAL.uid,
      inviteCode: 'CADSP26A',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  // @school.example user cannot escalate canCreateBoards on self-join
  await assertFails(
    setDoc(doc(dbBlockedDomain, 'whitelist', UNWHITELISTED_DOMAIN.email), {
      email: UNWHITELISTED_DOMAIN.email,
      label: 'Spring 26',
      active: true,
      canCreateBoards: true,
      addedBy: UNWHITELISTED_DOMAIN.uid,
      inviteCode: 'CADSP26A',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  // @school.example user can self-whitelist with active 8-char code
  await assertSucceeds(
    setDoc(doc(dbBlockedDomain, 'whitelist', UNWHITELISTED_DOMAIN.email), {
      email: UNWHITELISTED_DOMAIN.email,
      label: 'Spring 26',
      active: true,
      canCreateBoards: false,
      addedBy: UNWHITELISTED_DOMAIN.uid,
      inviteCode: 'CADSP26A',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    setDoc(doc(dbOutsider, 'boards', 'board_denied'), {
      id: 'board_denied',
      ownerId: OUTSIDER.uid,
      title: 'Unauthorized Board',
      description: 'No create permission',
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(dbCreator, 'boards', 'board_allowed'), {
      id: 'board_allowed',
      ownerId: CREATOR.uid,
      title: 'Creator Board',
      description: 'Allowed to create',
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  // Option C: Non-admin board creators cannot probe or add to whitelist, nor get emailLookup hashes
  await assertFails(getDoc(doc(dbCreator, 'whitelist', 'student2@school.example')));
  await assertFails(
    setDoc(doc(dbCreator, 'whitelist', 'student2@school.example'), {
      email: 'student2@school.example',
      label: 'Unauthorized',
      active: true,
      canCreateBoards: false,
      addedBy: CREATOR.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  const viewerHash = 'a'.repeat(64);
  await assertSucceeds(
    setDoc(doc(dbViewer, 'emailLookup', viewerHash), {
      emailHash: viewerHash,
      uid: MEMBER_VIEWER.uid,
      displayName: 'Viewer',
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(dbViewer, 'emailLookup', viewerHash), {
      emailHash: viewerHash,
      uid: MEMBER_VIEWER.uid,
      displayName: 'Viewer Updated',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(getDoc(doc(dbCreator, 'emailLookup', viewerHash)));
  await assertSucceeds(getDoc(doc(dbAdmin, 'emailLookup', viewerHash)));

  await assertSucceeds(deleteDoc(doc(dbAdmin, 'accessCodes', 'CADSP26A')));

  // ---------------------------------------------------------------------------
  // Regression: Firestore's 1,000-expression limit. Full TaskDetailModal saves and
  // large new tasks used to exceed it, denying every non-admin user
  // ("Missing or insufficient permissions" even for Board Managers and creators).
  // ---------------------------------------------------------------------------
  const bigLinks = Array.from({ length: 8 }, (_, k) => ({ label: `Link ${k}`, url: `https://example.com/${k}`, kind: 'doc' }));
  const bigMilestones = Array.from({ length: 8 }, (_, k) => ({ id: `ms_${k}`, title: `Milestone ${k}`, date: `2026-12-1${k}` }));
  const fullSave = (assigneeId: string) => ({
    title: 'Full save',
    description: 'Saved from the task detail modal',
    priority: 'high',
    tags: ['a', 'b', 'c', 'd', 'e'],
    dueDate: '2026-12-20',
    completed: false,
    completedAt: '',
    placedOnColumnAt: '2026-12-09',
    assigneeId,
    links: bigLinks,
    milestones: bigMilestones,
    notificationsEnabled: true,
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_1'), fullSave(CREATOR.uid)));
  await assertSucceeds(updateDoc(doc(dbCreator, 'boards', 'board_1', 'tasks', 'task_1'), fullSave(MEMBER_MANAGER.uid)));
  await assertSucceeds(
    updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_1'), {
      columnId: 'col_1',
      position: 5000,
      placedOnColumnAt: '2026-12-10',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(updateDoc(doc(dbViewer, 'boards', 'board_1', 'tasks', 'task_1'), fullSave('')));
  // Grouped update paths (rules r5): admins may save everything at once; members must
  // stay within one key group, and each group still validates its own fields.
  await assertSucceeds(updateDoc(doc(dbAdmin, 'boards', 'board_1', 'tasks', 'task_1'), { ...fullSave(CREATOR.uid), columnId: 'col_1', position: 4000 }));
  await assertFails(
    updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_1'), { title: 'Edit and move at once', position: 4500, updatedAt: serverTimestamp() })
  );
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { columnId: 'col_missing', position: 10, updatedAt: serverTimestamp() })
  );
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { reviewed: true, reviewedBy: MEMBER_MANAGER.uid, reviewedAt: '2026-12-10', updatedAt: serverTimestamp() })
  );
  await assertSucceeds(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { reviewed: true, reviewedBy: MEMBER_CONTRIB.uid, reviewedAt: '2026-12-10', updatedAt: serverTimestamp() })
  );
  await assertFails(
    updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { title: '', updatedAt: serverTimestamp() })
  );
  for (const [actor, actorDb] of [[MEMBER_MANAGER, dbManager], [CREATOR, dbCreator]] as const) {
    const bigTaskId = `task_big_${actor.uid}`;
    await assertSucceeds(
      setDoc(doc(actorDb, 'boards', 'board_1', 'tasks', bigTaskId), {
        id: bigTaskId,
        boardId: 'board_1',
        columnId: 'col_1',
        ownerId: CREATOR.uid,
        createdBy: actor.uid,
        assigneeId: CREATOR.uid,
        reviewerId: '',
        title: 'Big new task',
        description: 'Many links, milestones and tags',
        priority: 'medium',
        position: 9000,
        tags: ['a', 'b', 'c', 'd', 'e'],
        dueDate: '2026-12-31',
        completed: false,
        placedOnColumnAt: '2026-12-09',
        completedAt: '',
        links: bigLinks,
        milestones: bigMilestones,
        notificationsEnabled: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  // Regression: deleting a task also deletes its chat, including other people's messages.
  // A Board Manager (canDeleteTasks) must be able to do that; a viewer must not.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'boards', 'board_1', 'messages', 'msg_other'), {
      id: 'msg_other', boardId: 'board_1', taskId: 'task_1', taskTitle: 'Task', ownerId: CREATOR.uid,
      senderId: MEMBER_CONTRIB.uid, senderName: 'Contributor', text: 'hello',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
  });
  await assertFails(deleteDoc(doc(dbViewer, 'boards', 'board_1', 'messages', 'msg_other')));
  await assertSucceeds(deleteDoc(doc(dbManager, 'boards', 'board_1', 'messages', 'msg_other')));

  // @mentions in task chat (rules r7): up to 10 mentioned uids per message.
  const mentionMsg = (id: string, mentions: string[]) => ({
    id, boardId: 'board_1', taskId: 'task_1', taskTitle: 'Existing Task', ownerId: CREATOR.uid,
    senderId: MEMBER_CONTRIB.uid, senderName: 'Contributor', text: '@Viewer can you check this?', mentions,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  await assertSucceeds(setDoc(doc(dbContrib, 'boards', 'board_1', 'messages', 'msg_mention'), mentionMsg('msg_mention', [MEMBER_VIEWER.uid])));
  await assertFails(
    setDoc(doc(dbContrib, 'boards', 'board_1', 'messages', 'msg_mention_spam'), mentionMsg('msg_mention_spam', Array.from({ length: 11 }, (_, k) => `u${k}`)))
  );
  await assertFails(setDoc(doc(dbContrib, 'boards', 'board_1', 'messages', 'msg_mention_bad'), mentionMsg('msg_mention_bad', 'not-a-list' as unknown as string[])));

  // Sprints + story points (rules r8): managers plan sprints; editors set sprint/points.
  const sprint = (id: string, by: string, extra: Record<string, unknown> = {}) => ({
    id, boardId: 'board_1', ownerId: CREATOR.uid, name: 'Sprint 1', goal: 'Ship login', startDate: '2026-12-01',
    endDate: '2026-12-14', status: 'active', createdBy: by, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
  });
  await assertSucceeds(setDoc(doc(dbManager, 'boards', 'board_1', 'sprints', 'spr_1'), sprint('spr_1', MEMBER_MANAGER.uid)));
  await assertFails(setDoc(doc(dbContrib, 'boards', 'board_1', 'sprints', 'spr_2'), sprint('spr_2', MEMBER_CONTRIB.uid)));
  await assertFails(setDoc(doc(dbManager, 'boards', 'board_1', 'sprints', 'spr_3'), sprint('spr_3', MEMBER_MANAGER.uid, { status: 'someday' })));
  await assertSucceeds(getDocs(collection(dbViewer, 'boards', 'board_1', 'sprints')));
  await assertSucceeds(updateDoc(doc(dbCreator, 'boards', 'board_1', 'sprints', 'spr_1'), { status: 'closed', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1', 'sprints', 'spr_1'), { name: 'Mine now', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { sprintId: 'spr_1', storyPoints: 5, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { sprintId: 'spr_missing', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { storyPoints: 2.5, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { storyPoints: 8, title: 'Mixed groups', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(dbViewer, 'boards', 'board_1', 'tasks', 'task_1'), { storyPoints: 3, updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1'), { sprintId: '', storyPoints: 0, updatedAt: serverTimestamp() }));
  await assertSucceeds(
    setDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_sprint'), {
      id: 'task_sprint', boardId: 'board_1', columnId: 'col_1', ownerId: CREATOR.uid, createdBy: MEMBER_CONTRIB.uid,
      assigneeId: '', title: 'Planned task', description: '', priority: 'medium', position: 7000, tags: [], dueDate: '',
      completed: false, sprintId: 'spr_1', storyPoints: 3, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    setDoc(doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_sprint_bad'), {
      id: 'task_sprint_bad', boardId: 'board_1', columnId: 'col_1', ownerId: CREATOR.uid, createdBy: MEMBER_CONTRIB.uid,
      assigneeId: '', title: 'Planned task', description: '', priority: 'medium', position: 7000, tags: [], dueDate: '',
      completed: false, sprintId: 'spr_nope', storyPoints: 3, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    })
  );
  await assertFails(deleteDoc(doc(dbContrib, 'boards', 'board_1', 'sprints', 'spr_1')));
  await assertSucceeds(deleteDoc(doc(dbManager, 'boards', 'board_1', 'sprints', 'spr_1')));

  // Activity log (rules r6): members log their own changes; entries are append-only.
  const activity = (id: string, actorId: string, extra: Record<string, unknown> = {}) => ({
    id, boardId: 'board_1', actorId, actorName: 'Someone', action: 'moved', taskId: 'task_1',
    taskTitle: 'Existing Task', detail: 'col_1', createdAt: serverTimestamp(), ...extra,
  });
  const STRANGER = { uid: 'stranger_s', email: 'stranger@example.com' };
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'whitelist', STRANGER.email), {
      email: STRANGER.email, label: 'Test Cohort', active: true, canCreateBoards: false,
      addedBy: ADMIN.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
  });
  const dbStranger = testEnv.authenticatedContext(STRANGER.uid, { email: STRANGER.email, email_verified: true }).firestore();
  await assertSucceeds(setDoc(doc(dbContrib, 'boards', 'board_1', 'activity', 'act_1'), activity('act_1', MEMBER_CONTRIB.uid)));
  await assertSucceeds(getDocs(collection(dbViewer, 'boards', 'board_1', 'activity')));
  await assertFails(getDocs(collection(dbStranger, 'boards', 'board_1', 'activity')));
  await assertFails(setDoc(doc(dbContrib, 'boards', 'board_1', 'activity', 'act_2'), activity('act_2', CREATOR.uid)));
  await assertFails(setDoc(doc(dbContrib, 'boards', 'board_1', 'activity', 'act_3'), activity('act_3', MEMBER_CONTRIB.uid, { action: 'hacked' })));
  await assertFails(setDoc(doc(dbStranger, 'boards', 'board_1', 'activity', 'act_4'), activity('act_4', STRANGER.uid)));
  await assertFails(setDoc(doc(dbContrib, 'boards', 'board_archived', 'activity', 'act_5'), { ...activity('act_5', MEMBER_CONTRIB.uid), boardId: 'board_archived' }));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1', 'activity', 'act_1'), { detail: 'rewritten' }));
  await assertFails(deleteDoc(doc(dbContrib, 'boards', 'board_1', 'activity', 'act_1')));
  await assertSucceeds(deleteDoc(doc(dbCreator, 'boards', 'board_1', 'activity', 'act_1')));

  // Blocked flag (rules r9): editors, managers and the assignee raise and clear it.
  const blockOn = (by: string, extra: Record<string, unknown> = {}) => ({
    blocked: true, blockedReason: 'teammate', blockedNote: 'Waiting on @Viewer for the API keys', blockedBy: by,
    blockedAt: serverTimestamp(), blockerUserId: MEMBER_VIEWER.uid, blockerTaskId: '', blockedMentions: [MEMBER_VIEWER.uid],
    updatedAt: serverTimestamp(), ...extra,
  });
  const blockOff = {
    blocked: false, blockedReason: '', blockedNote: '', blockedBy: '', blockedAt: null, blockerUserId: '',
    blockerTaskId: '', blockedMentions: [], updatedAt: serverTimestamp(),
  };
  const task1 = () => doc(dbContrib, 'boards', 'board_1', 'tasks', 'task_1');
  await assertSucceeds(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid)));
  // Editing only the note keeps the original flagger and time.
  await assertSucceeds(updateDoc(task1(), { blockedNote: 'Still waiting on keys', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(task1(), blockOff));
  await assertFails(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { blockedReason: 'bored' })));
  await assertFails(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { blockedNote: '' })));
  await assertFails(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { blockedNote: 'x'.repeat(301) })));
  await assertFails(updateDoc(task1(), blockOn(CREATOR.uid)));
  await assertFails(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { blockerUserId: 'not_on_board_z' })));
  await assertFails(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { blockerTaskId: 'task_missing' })));
  await assertFails(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { blockerTaskId: 'task_1' })));
  await assertFails(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { blockedMentions: Array.from({ length: 11 }, (_, k) => `u${k}`) })));
  await assertFails(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { title: 'Mixed groups' })));
  await assertFails(updateDoc(task1(), { ...blockOff, blocked: false, blockedNote: 'left over' }));
  await assertSucceeds(updateDoc(task1(), blockOn(MEMBER_CONTRIB.uid, { blockerTaskId: 'task_sprint', blockerUserId: '' })));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_1'), blockOff));
  // A viewer may flag only a card assigned to them.
  await assertFails(updateDoc(doc(dbViewer, 'boards', 'board_1', 'tasks', 'task_1'), blockOn(MEMBER_VIEWER.uid, { blockerUserId: '', blockedMentions: [] })));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1', 'tasks', 'task_1'), { assigneeId: MEMBER_VIEWER.uid, updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(dbViewer, 'boards', 'board_1', 'tasks', 'task_1'), blockOn(MEMBER_VIEWER.uid, { blockerUserId: '', blockedMentions: [] })));
  await assertFails(updateDoc(doc(dbViewer, 'boards', 'board_1', 'tasks', 'task_1'), { title: 'Viewer edit', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(dbViewer, 'boards', 'board_1', 'tasks', 'task_1'), blockOff));
  await assertSucceeds(updateDoc(doc(dbAdmin, 'boards', 'board_1', 'tasks', 'task_1'), blockOn(ADMIN.uid)));
  await assertFails(updateDoc(doc(dbAdmin, 'boards', 'board_1', 'tasks', 'task_1'), blockOn(ADMIN.uid, { blockedReason: 'bored' })));
  await assertSucceeds(updateDoc(doc(dbAdmin, 'boards', 'board_1', 'tasks', 'task_1'), { ...blockOff, assigneeId: '' }));
  await assertSucceeds(setDoc(doc(dbContrib, 'boards', 'board_1', 'activity', 'act_block'), activity('act_block', MEMBER_CONTRIB.uid, { action: 'blocked', detail: 'teammate' })));
  await assertSucceeds(setDoc(doc(dbContrib, 'boards', 'board_1', 'activity', 'act_unblock'), activity('act_unblock', MEMBER_CONTRIB.uid, { action: 'unblocked', detail: 'Got the keys from IT' })));
  // Block stats read the board's blocked/unblocked history.
  await assertSucceeds(getDocs(query(collection(dbViewer, 'boards', 'board_1', 'activity'), where('action', 'in', ['blocked', 'unblocked']))));
  await assertFails(getDocs(query(collection(dbStranger, 'boards', 'board_1', 'activity'), where('action', 'in', ['blocked', 'unblocked']))));

  // Prerequisites (rules r10/r11): Board Managers link "blocked by" tasks and pick the gate.
  const prereqs = (ids: string[]) => ({ prerequisiteIds: ids, updatedAt: serverTimestamp() });
  const mkTask = (id: string, extra: Record<string, unknown> = {}) => ({
    id, boardId: 'board_1', columnId: 'col_1', ownerId: CREATOR.uid, createdBy: CREATOR.uid, assigneeId: '',
    title: id, description: '', priority: 'medium', position: 9000, tags: [], dueDate: '', completed: false,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'boards', 'board_1', 'columns', 'col_2'), {
      id: 'col_2', boardId: 'board_1', ownerId: CREATOR.uid, createdBy: CREATOR.uid, title: 'In Progress',
      position: 2000, wipLimit: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'boards', 'board_1', 'columns', 'col_3'), {
      id: 'col_3', boardId: 'board_1', ownerId: CREATOR.uid, createdBy: CREATOR.uid, title: 'Done',
      position: 3000, wipLimit: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    for (const id of ['pre_a', 'pre_b', 'pre_c', 'pre_d', 'pre_e', 'pre_f']) await setDoc(doc(db, 'boards', 'board_1', 'tasks', id), mkTask(id));
    await setDoc(doc(db, 'boards', 'board_1', 'tasks', 'pre_loop'), mkTask('pre_loop', { prerequisiteIds: ['dep_1'] }));
    await setDoc(doc(db, 'boards', 'board_1', 'tasks', 'dep_1'), mkTask('dep_1', { assigneeId: MEMBER_CONTRIB.uid }));
  });
  const dep = (db: typeof dbManager) => doc(db, 'boards', 'board_1', 'tasks', 'dep_1');
  await assertSucceeds(updateDoc(dep(dbManager), prereqs(['pre_a'])));
  await assertSucceeds(updateDoc(dep(dbCreator), prereqs(['pre_a', 'pre_b', 'pre_c', 'pre_d', 'pre_e'])));
  await assertFails(updateDoc(dep(dbCreator), prereqs(['pre_a', 'pre_b', 'pre_c', 'pre_d', 'pre_e', 'pre_f'])));
  await assertFails(updateDoc(dep(dbContrib), prereqs(['pre_a'])));
  await assertFails(updateDoc(dep(dbManager), prereqs(['dep_1'])));
  await assertFails(updateDoc(dep(dbManager), prereqs(['task_missing'])));
  // Two-task loop: pre_loop already waits on dep_1.
  await assertFails(updateDoc(dep(dbManager), prereqs(['pre_a', 'pre_loop'])));
  await assertFails(updateDoc(dep(dbAdmin), prereqs(['pre_loop'])));
  await assertFails(updateDoc(dep(dbManager), { ...prereqs([]), title: 'Mixed groups' }));
  await assertSucceeds(updateDoc(dep(dbAdmin), prereqs(['pre_a', 'pre_b', 'pre_c', 'pre_d', 'pre_e'])));

  // Gate setting: gate id plus the ordered gated column list (gate first, last column last).
  const gate = (col: string, list: string[]) => ({ prereqGateColumnId: col, prereqGatedColumnIds: list, updatedAt: serverTimestamp() });
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1'), gate('col_2', ['col_2', 'col_3'])));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), gate('col_missing', ['col_missing'])));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), gate('col_2', ['col_3'])));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), gate('', ['col_3'])));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), { ...gate('col_2', ['col_2', 'col_3']), title: 'Renamed by manager' }));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_archived'), gate('', [])));
  await assertSucceeds(updateDoc(doc(dbCreator, 'boards', 'board_1'), gate('', [])));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), gate('col_2', ['col_2', 'col_3'])));

  // Board background (r15): Board Managers may change it, contributors may not, and only the background fields.
  const bg = (url: string) => ({ backgroundImageUrl: url, surfaceOpacityEnabled: true, surfaceOpacity: 76, updatedAt: serverTimestamp() });
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), bg('/src/assets/backgrounds/inside-pc.webp')));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1'), bg('/src/assets/backgrounds/inside-pc.webp')));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), { ...bg(''), title: 'Renamed by manager' }));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_archived'), bg('')));
  await assertSucceeds(updateDoc(doc(dbCreator, 'boards', 'board_1'), bg('')));

  // Column opacity on phones (r19): saved with the background, 0 to 100.
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), { ...bg(''), phoneColumnOpacity: 0 }));
  await assertSucceeds(updateDoc(doc(dbCreator, 'boards', 'board_1'), { ...bg(''), phoneColumnOpacity: 100 }));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), { ...bg(''), phoneColumnOpacity: 101 }));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1'), { ...bg(''), phoneColumnOpacity: 20 }));

  // Board animation (r17): same people as the background; only known effects and intensities.
  const anim = (effect: string, intensity: string) => ({ animationEffect: effect, animationIntensity: intensity, animationAutoOff: true, updatedAt: serverTimestamp() });
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), anim('fog', 'medium')));
  await assertSucceeds(updateDoc(doc(dbCreator, 'boards', 'board_1'), anim('none', 'heavy')));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1'), anim('fog', 'light')));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), anim('rain', 'light')));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), anim('neon', 'heavy')));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), anim('packets', 'medium')));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), anim('files', 'heavy'))); // r18
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), anim('snow', 'light')));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), { ...anim('fog', 'light'), animationColor: '#ff01ff' }));
  await assertSucceeds(updateDoc(doc(dbManager, 'boards', 'board_1'), { ...anim('fog', 'light'), animationColor: '' }));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), { ...anim('fog', 'light'), animationColor: 'red' }));
  await assertFails(updateDoc(doc(dbContrib, 'boards', 'board_1'), { animationColor: '#00c0ff', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), anim('fog', 'max')));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_1'), { ...anim('fog', 'light'), animationAutoOff: 'yes' }));
  await assertFails(updateDoc(doc(dbManager, 'boards', 'board_archived'), anim('fog', 'light')));

  // Gate on moves: a contributor can't move dep_1 (5 prerequisites, none done) past the gate.
  const move = (db: typeof dbManager, col: string) => updateDoc(dep(db), { columnId: col, position: 100, placedOnColumnAt: '2026-12-10', updatedAt: serverTimestamp() });
  await assertFails(move(dbContrib, 'col_2'));
  await assertFails(move(dbContrib, 'col_3'));
  await assertSucceeds(updateDoc(dep(dbContrib), { position: 200, updatedAt: serverTimestamp() }));
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await updateDoc(doc(db, 'boards', 'board_1', 'tasks', 'pre_a'), { completed: true });
    await updateDoc(doc(db, 'boards', 'board_1', 'tasks', 'pre_b'), { completed: true });
    await updateDoc(doc(db, 'boards', 'board_1', 'tasks', 'pre_c'), { columnId: 'col_3' });
    await updateDoc(doc(db, 'boards', 'board_1', 'tasks', 'pre_d'), { completed: true });
  });
  await assertFails(move(dbContrib, 'col_2'));
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    // Deleting a task also takes it off every list that names it (kanbanService.deleteTask).
    // Firebase can't read a missing task within the read budget, so the app does this step.
    await deleteDoc(doc(ctx.firestore(), 'boards', 'board_1', 'tasks', 'pre_e'));
    await updateDoc(doc(ctx.firestore(), 'boards', 'board_1', 'tasks', 'dep_1'), { prerequisiteIds: ['pre_a', 'pre_b', 'pre_c', 'pre_d'] });
  });
  // All done (complete, in the last column, or deleted): the move is allowed (10 reads: at the limit).
  await assertSucceeds(move(dbContrib, 'col_2'));
  await assertSucceeds(move(dbContrib, 'col_1'));
  // Managers, the owner and admins override the gate.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), 'boards', 'board_1', 'tasks', 'pre_a'), { completed: false });
  });
  await assertFails(move(dbContrib, 'col_2'));
  await assertSucceeds(move(dbManager, 'col_2'));
  await assertSucceeds(move(dbCreator, 'col_1'));
  await assertSucceeds(move(dbAdmin, 'col_3'));
  // Columns before the gate stay open.
  await assertSucceeds(move(dbContrib, 'col_1'));

  // UI Effects (rules r12, embossed added in r13): each user saves their own effect on their profile.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', CREATOR.uid), {
      uid: CREATOR.uid,
      displayName: 'Creator',
      theme: 'dark',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
  const creatorProfile = doc(dbCreator, 'users', CREATOR.uid);
  await assertSucceeds(updateDoc(creatorProfile, { effect: 'glass', updatedAt: serverTimestamp() }));
  await assertSucceeds(
    updateDoc(creatorProfile, { theme: 'light', effect: 'neon', updatedAt: serverTimestamp() })
  );
  await assertSucceeds(updateDoc(creatorProfile, { effect: 'embossed', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(creatorProfile, { effect: 'none', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(creatorProfile, { effect: 'sparkles', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(creatorProfile, { effect: 42, updatedAt: serverTimestamp() }));
  await assertFails(
    updateDoc(creatorProfile, { effect: 'glass', displayName: 'Renamed', updatedAt: serverTimestamp() })
  );
  await assertFails(
    updateDoc(doc(dbContrib, 'users', CREATOR.uid), { effect: 'matte', updatedAt: serverTimestamp() })
  );

  // Checklist assignees and the notifications inbox (rules r14).
  // A whitelisted student who is not on board_1 (OUTSIDER joined it earlier in this file).
  const LONER = { uid: 'loner_l', email: 'loner@example.com' };
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'whitelist', LONER.email), {
      email: LONER.email,
      label: 'Test Cohort',
      active: true,
      canCreateBoards: false,
      addedBy: ADMIN.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
  const dbLoner = testEnv.authenticatedContext(LONER.uid, { email: LONER.email, email_verified: true }).firestore();
  const subPath = (id: string) => ['boards', 'board_1', 'tasks', 'task_1', 'subtasks', id] as const;
  const newSub = (id: string, by: string, assigneeId?: string) => ({
    id,
    boardId: 'board_1',
    taskId: 'task_1',
    ownerId: CREATOR.uid,
    createdBy: by,
    title: 'Sign the permission slip',
    ...(assigneeId === undefined ? {} : { assigneeId }),
    completed: false,
    position: 1000,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  // Old-style items (no assigneeId) still work for contributors.
  await assertSucceeds(setDoc(doc(dbContrib, ...subPath('sub_plain')), newSub('sub_plain', MEMBER_CONTRIB.uid)));
  await assertSucceeds(
    updateDoc(doc(dbContrib, ...subPath('sub_plain')), { completed: true, updatedAt: serverTimestamp() })
  );
  await assertFails(
    updateDoc(doc(dbViewer, ...subPath('sub_plain')), { completed: false, updatedAt: serverTimestamp() })
  );
  // Only people who can assign may create assigned items.
  await assertFails(
    setDoc(doc(dbContrib, ...subPath('sub_c1')), newSub('sub_c1', MEMBER_CONTRIB.uid, MEMBER_VIEWER.uid))
  );
  await assertSucceeds(
    setDoc(doc(dbContrib, ...subPath('sub_c2')), newSub('sub_c2', MEMBER_CONTRIB.uid, ''))
  );
  await assertSucceeds(
    setDoc(doc(dbManager, ...subPath('sub_v')), newSub('sub_v', MEMBER_MANAGER.uid, MEMBER_VIEWER.uid))
  );
  await assertSucceeds(
    setDoc(doc(dbCreator, ...subPath('sub_c')), newSub('sub_c', CREATOR.uid, MEMBER_CONTRIB.uid))
  );
  // The assignee must belong to the board.
  await assertFails(
    setDoc(doc(dbManager, ...subPath('sub_x')), newSub('sub_x', MEMBER_MANAGER.uid, LONER.uid))
  );
  // Ticking an assigned item: the assignee (even a viewer) or a manager, not other teammates.
  const tick = (db: any, id: string, completed: boolean) =>
    updateDoc(doc(db, ...subPath(id)), { completed, updatedAt: serverTimestamp() });
  await assertFails(tick(dbContrib, 'sub_v', true));
  await assertSucceeds(tick(dbViewer, 'sub_v', true));
  await assertSucceeds(tick(dbManager, 'sub_v', false));
  await assertSucceeds(tick(dbCreator, 'sub_v', true));
  await assertFails(tick(dbViewer, 'sub_c', true));
  await assertSucceeds(tick(dbContrib, 'sub_c', true));
  // The task's assignee (collecting the slips) and reviewer (counting them) can tick members' items.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'boards', 'board_1', 'tasks', 'task_slips'), {
      id: 'task_slips', boardId: 'board_1', columnId: 'col_1', ownerId: CREATOR.uid, createdBy: CREATOR.uid,
      assigneeId: MEMBER_CONTRIB.uid, reviewerId: '', title: 'Permission slips', description: '',
      priority: 'medium', position: 5000, tags: [], dueDate: '', completed: false,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await setDoc(doc(ctx.firestore(), 'boards', 'board_1', 'tasks', 'task_slips', 'subtasks', 'slip_v'), {
      ...newSub('slip_v', CREATOR.uid, MEMBER_VIEWER.uid), taskId: 'task_slips',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
  });
  const slip = (db: any, completed: boolean) =>
    updateDoc(doc(db, 'boards', 'board_1', 'tasks', 'task_slips', 'subtasks', 'slip_v'), { completed, updatedAt: serverTimestamp() });
  const setSlipTask = (assigneeId: string, reviewerId: string) =>
    testEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'boards', 'board_1', 'tasks', 'task_slips'), { assigneeId, reviewerId });
    });
  await assertSucceeds(slip(dbContrib, true)); // task assignee
  await setSlipTask('', MEMBER_CONTRIB.uid);
  await assertSucceeds(slip(dbContrib, false)); // task reviewer
  await setSlipTask('', LONER.uid);
  await assertFails(slip(dbContrib, true)); // plain teammate
  await assertFails(slip(dbLoner, true)); // reviewer who is not on the board

  // The assignee cannot sneak other changes in with the tick.
  await assertFails(
    updateDoc(doc(dbViewer, ...subPath('sub_v')), { completed: false, title: 'Renamed', updatedAt: serverTimestamp() })
  );
  // Reassigning needs the assign right.
  const reassign = (db: any, id: string, assigneeId: string) =>
    updateDoc(doc(db, ...subPath(id)), { assigneeId, updatedAt: serverTimestamp() });
  await assertFails(reassign(dbContrib, 'sub_v', MEMBER_CONTRIB.uid));
  await assertFails(reassign(dbViewer, 'sub_v', ''));
  await assertFails(reassign(dbManager, 'sub_v', LONER.uid));
  await assertSucceeds(reassign(dbManager, 'sub_plain', MEMBER_VIEWER.uid));
  await assertSucceeds(reassign(dbManager, 'sub_plain', ''));

  // Notifications inbox.
  const notice = (to: string, from: string, id: string, extra: Record<string, unknown> = {}) => ({
    id,
    userId: to,
    kind: 'checklist_assigned',
    boardId: 'board_1',
    taskId: 'task_1',
    taskTitle: 'Existing Task',
    itemTitle: 'Sign the permission slip',
    actorId: from,
    actorName: 'Someone',
    createdAt: serverTimestamp(),
    ...extra,
  });
  const inbox = (db: any, to: string, id: string) => doc(db, 'users', to, 'notifications', id);
  // A teammate on the board may tell the assignee about their item.
  await assertSucceeds(setDoc(inbox(dbManager, MEMBER_VIEWER.uid, 'sub_v'), notice(MEMBER_VIEWER.uid, MEMBER_MANAGER.uid, 'sub_v')));
  // Only once per item (no overwrites), and only to the item's real assignee.
  await assertFails(setDoc(inbox(dbManager, MEMBER_VIEWER.uid, 'sub_v'), notice(MEMBER_VIEWER.uid, MEMBER_MANAGER.uid, 'sub_v')));
  await assertFails(setDoc(inbox(dbManager, MEMBER_CONTRIB.uid, 'sub_v'), notice(MEMBER_CONTRIB.uid, MEMBER_MANAGER.uid, 'sub_v')));
  await assertFails(setDoc(inbox(dbManager, MEMBER_VIEWER.uid, 'sub_plain'), notice(MEMBER_VIEWER.uid, MEMBER_MANAGER.uid, 'sub_plain')));
  await assertFails(setDoc(inbox(dbManager, MEMBER_VIEWER.uid, 'sub_nope'), notice(MEMBER_VIEWER.uid, MEMBER_MANAGER.uid, 'sub_nope')));
  // Outsiders, spoofed senders, extra fields and notes to yourself are refused.
  await assertFails(setDoc(inbox(dbLoner, MEMBER_CONTRIB.uid, 'sub_c'), notice(MEMBER_CONTRIB.uid, LONER.uid, 'sub_c')));
  await assertFails(setDoc(inbox(dbCreator, MEMBER_CONTRIB.uid, 'sub_c'), notice(MEMBER_CONTRIB.uid, MEMBER_MANAGER.uid, 'sub_c')));
  await assertFails(setDoc(inbox(dbCreator, MEMBER_CONTRIB.uid, 'sub_c'), notice(MEMBER_CONTRIB.uid, CREATOR.uid, 'sub_c', { link: 'https://evil.example' })));
  await assertFails(setDoc(inbox(dbContrib, MEMBER_CONTRIB.uid, 'sub_c'), notice(MEMBER_CONTRIB.uid, MEMBER_CONTRIB.uid, 'sub_c')));
  await assertSucceeds(setDoc(inbox(dbCreator, MEMBER_CONTRIB.uid, 'sub_c'), notice(MEMBER_CONTRIB.uid, CREATOR.uid, 'sub_c')));
  // Only the recipient reads or deletes; nobody edits.
  await assertSucceeds(getDoc(inbox(dbViewer, MEMBER_VIEWER.uid, 'sub_v')));
  await assertSucceeds(getDocs(collection(dbViewer, 'users', MEMBER_VIEWER.uid, 'notifications')));
  await assertFails(getDoc(inbox(dbManager, MEMBER_VIEWER.uid, 'sub_v')));
  await assertFails(getDocs(collection(dbContrib, 'users', MEMBER_VIEWER.uid, 'notifications')));
  await assertFails(updateDoc(inbox(dbViewer, MEMBER_VIEWER.uid, 'sub_v'), { itemTitle: 'Changed' }));
  await assertFails(deleteDoc(inbox(dbManager, MEMBER_VIEWER.uid, 'sub_v')));
  await assertSucceeds(deleteDoc(inbox(dbViewer, MEMBER_VIEWER.uid, 'sub_v')));

  await testEnv.cleanup();
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
