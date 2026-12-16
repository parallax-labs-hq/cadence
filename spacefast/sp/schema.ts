import { f, table } from "spacepress";

// Every table is closed to direct access. Only the routes in sp/app/api use
// them, through db.system, after their own checks.
const closed = { access: { read: false, create: false, update: false, delete: false } } as const;

// One row per Firestore-style document, for example path "boards/abc/tasks/xyz".
// parent is the collection path ("boards/abc/tasks"). data is JSON text.
// seq is the change number of the last write; deleted rows stay as tombstones
// so the changes feed can report them.
export const docs = table(
  {
    path: f.text().max(191),
    parent: f.text().max(191),
    data: f.text(),
    seq: f.integer().default(0),
    deleted: f.boolean().default(false),
  },
  closed,
).index(["path"], { unique: true }).index(["parent"]).index(["seq"]);

// The global change counter (a single row, name "seq").
export const counters = table({ name: f.text().max(40), value: f.integer().default(0) }, closed).index(["name"], { unique: true });

// Signed-in browsers. token_hash is SHA-256 of the cookie value.
export const sessions = table(
  {
    tokenHash: f.text().max(80),
    uid: f.text().max(128),
    email: f.text().max(254),
    name: f.text().max(200),
    photo: f.text().max(500),
    expires: f.integer(),
  },
  closed,
).index(["tokenHash"], { unique: true });
