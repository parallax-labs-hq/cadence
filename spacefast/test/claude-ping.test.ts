// Checks which writes wake Claude (engine/claude-ping.ts). Run: npm run test:rules:spacefast
import assert from "node:assert/strict";
import { cardMessages, claudeEvents, claudeTask, parseTarget, pingText } from "../engine/claude-ping";

const T = "boards/brd_a/tasks/tsk_a";
const none = () => null;
const was = (data: Record<string, unknown>) => () => data;

assert.deepEqual(claudeEvents("milo", [{ path: T, data: { assigneeId: "claude", columnId: "c1" } }], none), ["assigned"]);
assert.deepEqual(claudeEvents("milo", [{ path: T, data: { assigneeId: "claude", columnId: "c1" } }], was({ assigneeId: "milo", columnId: "c1" })), ["assigned"]);
assert.deepEqual(claudeEvents("milo", [{ path: T, data: { assigneeId: "claude", columnId: "c2" } }], was({ assigneeId: "claude", columnId: "c1" })), ["moved"]);
assert.deepEqual(claudeEvents("milo", [{ path: T, data: { assigneeId: "claude", columnId: "c1", reviewed: true } }], was({ assigneeId: "claude", columnId: "c1" })), ["reviewed"]);
assert.deepEqual(claudeEvents("milo", [{ path: T, data: { reviewerId: "claude", columnId: "c1", completed: false } }], was({ reviewerId: "claude", columnId: "c1", completed: true })), ["reopened"]);
assert.deepEqual(claudeEvents("milo", [{ path: T, data: { assigneeId: "milo", columnId: "c1", reviewed: true } }], was({ assigneeId: "milo", columnId: "c1" })), []);
assert.deepEqual(claudeEvents("milo", [{ path: T, data: { assigneeId: "claude", columnId: "c1", title: "x" } }], was({ assigneeId: "claude", columnId: "c1" })), []);
assert.deepEqual(claudeEvents("milo", [{ path: T, data: { assigneeId: "milo", reviewerId: "claude", columnId: "c1" } }], none), ["reviewer"]);
assert.deepEqual(claudeEvents("claude", [{ path: T, data: { assigneeId: "claude", columnId: "c1" } }], none), []);
assert.deepEqual(claudeEvents("milo", [{ path: "boards/brd_a/messages/msg_a", data: { mentions: ["claude"] } }], none), ["mention"]);
assert.deepEqual(claudeEvents("milo", [{ path: "users/claude/notifications/n1", data: { x: 1 } }], none), ["notification"]);
assert.deepEqual(claudeEvents("milo", [{ path: T, data: null }], was({ assigneeId: "claude" })), []);
assert.deepEqual(parseTarget("parallax-labs-hq/cadence#16"), { owner: "parallax-labs-hq", repo: "cadence", number: 16 });
assert.equal(parseTarget("cadence#16"), null);
console.log("claude-ping: 11 checks passed");

{
  const paths = new Set<string>();
  claudeEvents("milo", [{ path: T, data: { assigneeId: "claude", columnId: "c1" } }, { path: "boards/brd_a/tasks/other", data: { assigneeId: "milo" } }], none, paths);
  assert.deepEqual(Array.from(paths), [T]);
  assert.equal(pingText(["assigned"], 7, [T]), `Cadence ping: assigned (change 7). ${T}`);
  assert.equal(pingText(["moved"], 8), "Cadence ping: moved (change 8).");
}

{
  const M = "boards/brd_a/messages/msg_a";
  assert.deepEqual(cardMessages("milo", [{ path: M, data: { taskId: "tsk_a", text: "hi" } }], none), [{ path: M, taskPath: T }]);
  assert.deepEqual(cardMessages("milo", [{ path: M, data: { taskId: "tsk_a", mentions: ["claude"] } }], none), []);
  assert.deepEqual(cardMessages("milo", [{ path: M, data: { text: "board chat" } }], none), []);
  assert.deepEqual(cardMessages("milo", [{ path: M, data: { taskId: "tsk_a" } }], was({ taskId: "tsk_a" })), []);
  assert.deepEqual(cardMessages("claude", [{ path: M, data: { taskId: "tsk_a" } }], none), []);
  assert.deepEqual(cardMessages("milo", [{ path: M, data: { taskId: "../x" } }], none), []);
  assert.equal(claudeTask({ assigneeId: "claude" }), true);
  assert.equal(claudeTask({ assigneeId: "milo", reviewerId: "claude" }), true);
  assert.equal(claudeTask({ assigneeId: "milo" }), false);
  assert.equal(claudeTask(null), false);
  console.log("claude-ping: card chat checks passed");
}
