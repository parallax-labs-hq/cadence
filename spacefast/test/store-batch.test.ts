// Checks the store route's batched reads (op "batch") against a fake
// database: each item runs its own rules check, and one refused item does
// not fail the rest. Run: npm run test:rules:spacefast
import assert from "node:assert/strict";
import { POST } from "../sp/app/api/store/route";

const KEY = "k".repeat(20);
const docs = new Map<string, string>([
  ["whitelist/a@school.example", JSON.stringify({ active: true })],
  ["users/ua", JSON.stringify({ email: "a@school.example" })],
  ["boards/b1", JSON.stringify({ ownerId: "ua", title: "B1" })],
  ["boards/b1/members/ua", JSON.stringify({ role: "owner", userId: "ua" })],
  ["boards/b1/columns/c1", JSON.stringify({ title: "To do", order: 1000 })],
  ["boards/b2", JSON.stringify({ ownerId: "other", title: "B2" })],
]);
const calls: string[] = [];
const env = {
  CADENCE_INTERNAL_KEY: KEY,
  CADENCE_ADMIN_EMAIL: "admin@school.example",
  SPACE: {
    async action(name: string, input: any) {
      calls.push(name);
      const parentOf = (p: string) => p.split("/").slice(0, -1).join("/");
      const list = (parent: string) => [...docs].filter(([p]) => parentOf(p) === parent).map(([path, data]) => ({ path, data }));
      if (name === "storeOpen") {
        const paths = input.paths.map((p: string) => p.split("{uid}").join("ua").split("{email}").join("a@school.example"));
        const lists: Record<string, unknown> = {};
        for (const p of input.lists || []) lists[p] = list(p);
        return {
          data: {
            member: { uid: "ua", email: "a@school.example", name: "A" },
            docs: paths.map((path: string) => ({ path, data: docs.get(path) || "" })),
            listed: input.list ? list(input.list) : [],
            lists,
          },
        };
      }
      if (name === "storeGet") return { data: { data: docs.get(input.path) || "" } };
      if (name === "storeList") return { data: { docs: list(input.parent) } };
      throw new Error("unexpected " + name);
    },
  },
};

async function main(): Promise<void> {
const res = await POST(
  new Request("https://x.test/api/store?op=batch", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "cadence_s=t" },
    body: JSON.stringify({
      items: [{ get: "boards/b1" }, { list: { collection: "boards/b1/columns", where: [], orderBy: [], limit: null } }, { get: "boards/b2" }],
    }),
  }),
  { env } as any,
);
assert.equal(res.status, 200);
const body = (await res.json()) as { results: any[] };
assert.equal(body.results[0].doc.data.title, "B1");
assert.equal(body.results[1].docs.length, 1);
assert.equal(body.results[2].code, "permission-denied");
assert.equal(calls.filter((c) => c === "storeOpen").length, 1);
assert.equal(calls.filter((c) => c === "storeList").length, 0);
console.log("store-batch: 6 checks passed (" + calls.length + " database calls)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
