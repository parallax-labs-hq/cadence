// Measures how close the heaviest task writes are to Firestore's 1,000-expression limit.
//
// Each case is run against the real rules with extra "padding" expressions spliced into
// the task create and member/owner update paths. The script binary-searches the largest
// padding that still passes. One padding block is ten `request.time != null` checks
// (roughly 40-50 expressions). It fails if any case has fewer than MIN_BLOCKS blocks of
// room, so a rules change that eats the budget is caught before deploy.
//
// Run inside the emulator (see `npm run test:rules`).
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import fs from 'node:fs';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { renderRules } from './rules-template.mjs';

const base = renderRules(fs.readFileSync(process.env.RULES || 'firestore.rules', 'utf8'), { adminEmail: 'teacher@school.example', domain: 'school.example' })
  // A Windows checkout can turn line endings into CRLF; the splices below expect LF.
  .replace(/\r\n/g, '\n');
const C = { uid: 'creator_a', email: 'creator@example.com' };
const CO = { uid: 'contrib_c', email: 'contrib@example.com' };
const M = { uid: 'manager_m', email: 'manager@example.com' };

function withPad(k: number) {
  const ten = Array.from({ length: 10 }, () => 'request.time != null').join(' && ');
  const pad = Array.from({ length: k }, () => 'pad10()').join(' && ') || 'true';
  let r = base.replace('function isSignedIn() {', `function pad10() { return ${ten}; }\n    function padX() { return ${pad}; }\n    function isSignedIn() {`);
  r = r.replace('&& isWhitelistedEmail()\n        && (', '&& isWhitelistedEmail() && padX()\n        && (');
  r = r.replace('&& canCreateTaskAuthorized(boardId, data)\n', '&& canCreateTaskAuthorized(boardId, data) && padX()\n');
  if ((r.match(/&& padX\(\)/g) || []).length !== 2) throw new Error('pad not inserted twice');
  if (!r.includes('&& padX()')) throw new Error('pad not inserted');
  return r;
}
const bigLinks = Array.from({ length: 8 }, (_, k) => ({ label: `Link ${k}`, url: `https://example.com/${k}`, kind: 'doc' }));
const bigMs = Array.from({ length: 8 }, (_, k) => ({ id: `ms_${k}`, title: `Milestone ${k}`, date: `2026-12-1${k}` }));
const fullSave = (a: string) => ({ title: 'Full save', description: 'x', priority: 'high', tags: ['a','b','c','d','e'], dueDate: '2026-12-20', completed: false, completedAt: '', placedOnColumnAt: '2026-12-09', assigneeId: a, links: bigLinks, milestones: bigMs, notificationsEnabled: true, updatedAt: serverTimestamp() });
const bigTask = (id: string, by: string) => ({ id, boardId: 'board_1', columnId: 'col_1', ownerId: C.uid, createdBy: by, assigneeId: C.uid, reviewerId: '', title: 'Big', description: 'd', priority: 'medium', position: 9000, tags: ['a','b','c','d','e'], dueDate: '2026-12-31', completed: false, placedOnColumnAt: '2026-12-09', completedAt: '', links: bigLinks, milestones: bigMs, notificationsEnabled: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });

const cases: Record<string, (db: (u: any) => any) => Promise<any>> = {
  managerFullSaveAssign: (db) => updateDoc(doc(db(M), 'boards/board_1/tasks/task_1'), fullSave(C.uid)),
  contribFullSave: (db) => updateDoc(doc(db(CO), 'boards/board_1/tasks/task_1'), fullSave('')),
  managerMove: (db) => updateDoc(doc(db(M), 'boards/board_1/tasks/task_1'), { columnId: 'col_1', position: 5000, placedOnColumnAt: '2026-12-10', updatedAt: serverTimestamp() }),
  creatorBigCreate: (db) => setDoc(doc(db(C), 'boards/board_1/tasks/big_c'), bigTask('big_c', C.uid)),
  managerBigCreate: (db) => setDoc(doc(db(M), 'boards/board_1/tasks/big_m'), bigTask('big_m', M.uid)),
  managerBigCreateInSprint: (db) => setDoc(doc(db(M), 'boards/board_1/tasks/big_s'), { ...bigTask('big_s', M.uid), sprintId: 'spr_1', storyPoints: 8 }),
  contribBlock: (db) => updateDoc(doc(db(CO), 'boards/board_1/tasks/task_1'), { blocked: true, blockedReason: 'teammate', blockedNote: 'Waiting on @manager for keys', blockedBy: CO.uid, blockedAt: serverTimestamp(), blockerUserId: M.uid, blockerTaskId: 'task_2', blockedMentions: Array.from({ length: 10 }, (_, k) => `u${k}`), updatedAt: serverTimestamp() }),
  managerPrereqs: (db) => updateDoc(doc(db(M), 'boards/board_1/tasks/task_1'), { prerequisiteIds: ['p0', 'p1', 'p2', 'p3', 'p4'], updatedAt: serverTimestamp() }),
  contribGatedMove: (db) => updateDoc(doc(db(CO), 'boards/board_1/tasks/gated'), { columnId: 'col_2', position: 5000, placedOnColumnAt: '2026-12-10', updatedAt: serverTimestamp() }),
  contribPlanning: (db) => updateDoc(doc(db(CO), 'boards/board_1/tasks/task_1'), { sprintId: 'spr_1', storyPoints: 5, updatedAt: serverTimestamp() }),
};

async function seed(env: any) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx: any) => {
    const db = ctx.firestore();
    const ts = serverTimestamp();
    await setDoc(doc(db, 'boards/board_1'), { id: 'board_1', ownerId: C.uid, title: 'B', description: '', status: 'active', prereqGateColumnId: 'col_2', prereqGatedColumnIds: ['col_2'], createdAt: ts, updatedAt: ts });
    await setDoc(doc(db, 'boards/board_1/sprints/spr_1'), { id: 'spr_1', boardId: 'board_1', ownerId: C.uid, name: 'S1', goal: '', startDate: '', endDate: '', status: 'active', createdBy: C.uid, createdAt: ts, updatedAt: ts });
    await setDoc(doc(db, 'boards/board_1/columns/col_1'), { id: 'col_1', boardId: 'board_1', ownerId: C.uid, createdBy: C.uid, title: 'To Do', position: 1000, wipLimit: 0, createdAt: ts, updatedAt: ts });
    for (const k of [0, 1, 2, 3, 4]) await setDoc(doc(db, `boards/board_1/tasks/p${k}`), { id: `p${k}`, boardId: 'board_1', columnId: 'col_1', ownerId: C.uid, createdBy: C.uid, assigneeId: '', title: `P${k}`, description: '', priority: 'medium', position: 3000 + k, tags: [], dueDate: '', completed: true, createdAt: ts, updatedAt: ts });
    await setDoc(doc(db, 'boards/board_1/columns/col_2'), { id: 'col_2', boardId: 'board_1', ownerId: C.uid, createdBy: C.uid, title: 'Doing', position: 2000, wipLimit: 0, createdAt: ts, updatedAt: ts });
    await setDoc(doc(db, 'boards/board_1/tasks/gated'), { id: 'gated', boardId: 'board_1', columnId: 'col_1', ownerId: C.uid, createdBy: C.uid, assigneeId: '', title: 'Gated', description: '', priority: 'medium', position: 4000, tags: [], dueDate: '', completed: false, prerequisiteIds: ['p0', 'p1', 'p2', 'p3', 'p4'], createdAt: ts, updatedAt: ts });
    await setDoc(doc(db, 'boards/board_1/tasks/task_2'), { id: 'task_2', boardId: 'board_1', columnId: 'col_1', ownerId: C.uid, createdBy: C.uid, assigneeId: '', title: 'T2', description: '', priority: 'medium', position: 2000, tags: [], dueDate: '', completed: false, createdAt: ts, updatedAt: ts });
    await setDoc(doc(db, 'boards/board_1/tasks/task_1'), { id: 'task_1', boardId: 'board_1', columnId: 'col_1', ownerId: C.uid, createdBy: C.uid, assigneeId: '', title: 'T', description: '', priority: 'medium', position: 1000, tags: [], dueDate: '', completed: false, createdAt: ts, updatedAt: ts });
    for (const [u, role, assign] of [[CO, 'contributor', false], [M, 'manager', true]] as const) {
      await setDoc(doc(db, `boards/board_1/members/${u.uid}`), { uid: u.uid, boardId: 'board_1', ownerId: C.uid, displayName: role, role, canView: true, canCreateTasks: true, canEditTasks: true, canDeleteTasks: assign, canManageColumns: assign, canAssignTasks: assign, createdAt: ts, updatedAt: ts });
    }
    for (const u of [C, CO, M]) await setDoc(doc(db, `whitelist/${u.email}`), { email: u.email, label: 'x', active: true, canCreateBoards: u === C, addedBy: 'a', createdAt: ts, updatedAt: ts });
  });
}

async function ok(k: number, name: string) {
  const env = await initializeTestEnvironment({ projectId: 'cadence-rbac-test', firestore: { rules: withPad(k) } });
  await seed(env);
  const db = (u: any) => env.authenticatedContext(u.uid, { email: u.email, email_verified: true }).firestore();
  let pass = true;
  try { await cases[name](db); } catch { pass = false; }
  await env.cleanup();
  return pass;
}

const MIN_BLOCKS = Number(process.env.MIN_BLOCKS || 2);

(async () => {
  const only = process.env.CASES?.split(',');
  let failed = false;
  for (const name of Object.keys(cases)) {
    if (only && !only.includes(name)) continue;
    if (!(await ok(0, name))) {
      console.log(`FAIL ${name}: denied even without padding`);
      failed = true;
      continue;
    }
    let lo = 0, hi = 40;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (await ok(mid, name)) lo = mid; else hi = mid; }
    const status = lo >= MIN_BLOCKS ? 'ok  ' : 'FAIL';
    if (lo < MIN_BLOCKS) failed = true;
    console.log(`${status} ${name}: ${lo}${lo === 39 ? '+' : ''} padding blocks of headroom (minimum ${MIN_BLOCKS})`);
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
