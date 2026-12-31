// Keeping a folder as its calendar is, with a NextTodo of a few lines: what the user keeps with others at it, and when it goes wrong.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { PluginOp, Task } from "@nexttodo/plugin";
import { bring, forget, leave, keep, keepPassword, passwordOf, read, settle, subscriptions, type Subscription } from "../src/subscriptions.ts";

interface FakeFolder {
  id: string;
  name: string;
  plugin: { id: string; access: string } | null;
}

let made = 0;
const stored = { all: new Map<string, unknown>(), device: new Map<string, unknown>() };
const data = { folders: [] as FakeFolder[], tasks: [] as Task[] };
/** What the link gives, or why it can't be had; what its server answers instead, if it does; what `nt.apply` does before a change goes in. */
let calendar: () => string;
let answers: ((url: URL, signed: string | undefined) => { status: number; headers?: Record<string, string> } | undefined) | undefined;
let before: (ops: PluginOp[]) => void;

const store = (of: Map<string, unknown>) => ({
  get: async (k: string) => structuredClone(of.get(k)),
  set: async (k: string, v: unknown) => void of.set(k, structuredClone(v)),
  remove: async (k: string) => void of.delete(k),
  keys: async () => [...of.keys()],
});
Object.assign(globalThis, {
  nt: {
    context: { plugin: "me", language: "zh", can: { fetch: true } },
    id: () => `id-${++made}`,
    storage: store(stored.all),
    device: { storage: store(stored.device) },
    data: async () => structuredClone(data),
    fetch: async (url: URL, init?: { headers?: Record<string, string> }) => {
      await new Promise((done) => setTimeout(done, 5));
      const other = answers?.(url, init?.headers?.Authorization);
      if (other) return new Response(null, other);
      return new Response(calendar());
    },
    apply: async (ops: PluginOp[]) => {
      before(ops);
      for (const op of ops) {
        if (op.op === "folder.create") {
          assert.ok(!data.folders.some((f) => f.id === op.id));
          data.folders.push({ id: op.id, name: op.name, plugin: { id: "me", access: op.access! } });
        } else if (op.op === "folder.delete") {
          data.folders = data.folders.filter((f) => f.id !== op.id);
          data.tasks = data.tasks.filter((t) => t.folder_id !== op.id);
        } else if (op.op === "task.create") {
          assert.ok(data.folders.some((f) => f.id === op.folder_id));
          data.tasks.push({ description: "", done_at: null, ...op } as unknown as Task);
        } else if (op.op === "task.delete") data.tasks = data.tasks.filter((t) => t.id !== op.id);
        else if (op.op === "task.update") {
          const { op: _, done, done_at, ...fields } = op;
          Object.assign(data.tasks.find((t) => t.id === op.id)!, fields, done === undefined ? {} : { done_at: done ? done_at : null });
        }
      }
    },
  },
});

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
const ics = (days: number[]) => ["BEGIN:VCALENDAR", ...days.flatMap((n) => ["BEGIN:VEVENT", `UID:${n}`, `DTSTART;VALUE=DATE:${day(n)}`, `SUMMARY:第 ${n} 天`, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
const link = (folder = "folder"): Subscription => ({ name: "球队", folder, url: "https://example.com/a.ics" });
const now = async () => (await subscriptions())[0]?.[1];
const titles = () => data.tasks.map((t) => t.title).sort();

beforeEach(async () => {
  stored.all.clear();
  stored.device.clear();
  Object.assign(data, { folders: [], tasks: [] });
  calendar = () => ics([1, 2]);
  answers = undefined;
  before = () => {};
  await keep("s", link());
});

test("two at it at once on one device add nothing twice", async () => {
  await Promise.all([bring("s", true), bring("s", false)]);
  assert.deepEqual(titles(), ["第 1 天", "第 2 天"]);
  assert.equal(stored.device.size, 0);
});

test("unsubscribed from while it is being brought in, it stays so, and nothing of it", async () => {
  await Promise.all([bring("s", true), new Promise((done) => setTimeout(done, 40)).then(() => leave("s"))]);
  assert.deepEqual([await now(), data.folders, data.tasks], [undefined, [], []]);
  await keep("s", link());
  await bring("s", true);
  calendar = () => ics([1, 2, 3]);
  before = () => void stored.all.delete("subscription:s");
  await bring("s", true);
  assert.equal(await now(), undefined);
  // Its folder goes with it, if that wasn't got to.
  await settle(await nt.data(), await subscriptions());
  assert.deepEqual([data.folders, data.tasks], [[], []]);
});

test("stopped half-way, the next time goes on in the same folder; why it did is told until then", async () => {
  calendar = () => ics(Array.from({ length: 360 }, (_, n) => n + 1).flatMap((n) => [n, n, n]));
  let batches = 0;
  before = () => {
    if (++batches === 2) throw Object.assign(new Error("连不上服务器"), { code: "failed" });
  };
  await assert.rejects(bring("s", true));
  assert.deepEqual((await now())?.failed, { why: "连不上服务器", stop: false });
  assert.equal(await bring("s", true), 1080);
  assert.deepEqual([data.folders.length, data.tasks.length, (await now())?.failed], [1, 1080, undefined]);
});

test("what a calendar doesn't give whole deletes nothing", async () => {
  await bring("s", true);
  calendar = () => ics([1]).replace("END:VCALENDAR", "");
  await assert.rejects(bring("s", false));
  assert.equal(data.tasks.length, 2);
  assert.ok((await now())?.failed && (await now())?.synced);
});

test("its folder gone, or the user's own as the plugin was installed again, it gets another; renamed meanwhile, it keeps the name", async () => {
  await bring("s", true);
  data.folders[0].plugin = null;
  await bring("s", false);
  assert.deepEqual([data.folders.length, data.tasks.length, (await now())!.folder === "folder"], [2, 4, false]);
  data.folders = [];
  data.tasks = [];
  before = () => void stored.all.set("subscription:s", { ...(stored.all.get("subscription:s") as Subscription), name: "新名字" });
  await bring("s", false);
  assert.deepEqual([data.folders[0].id, (await now())!.name], [(await now())!.folder, "新名字"]);
});

test("events are ended by the clock they were written by; imported ones, by this one", async () => {
  const over = (id: string) => ({ id, title: id, folder_id: id, done_at: null, due: { date: "2026-01-01" } }) as unknown as Task;
  data.folders = ["here", "there", "file"].map((id) => ({ id, name: id, plugin: { id: "me", access: id === "file" ? "edit" : "view" } }));
  data.tasks = data.folders.map((f) => over(f.id));
  await forget("s");
  await keep("a", { ...link("here"), zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  await keep("b", { ...link("there"), zone: "Pacific/Apia" });
  await settle(await nt.data(), await subscriptions());
  assert.deepEqual(data.tasks.filter((t) => t.done_at !== null).map((t) => t.id), ["here", "file"]);
});

test("a password is one server's and one user's", async () => {
  const at = (server: string, user = "li") => ({ ...link(), account: { server, user, me: [] } });
  await keepPassword(at("https://one.co.uk").account, "1");
  await keepPassword(at("https://two.co.uk").account, "2");
  await keepPassword(at("https://two.co.uk:8443").account, "3");
  assert.deepEqual(await Promise.all([at("https://one.co.uk"), at("https://two.co.uk"), at("https://two.co.uk:8443"), at("https://co.uk")].map(passwordOf)), ["1", "2", "3", undefined]);
});

test("a link that takes a user name and password asks for them, and tells them to its own server alone", async () => {
  const told: string[] = [];
  const asks = { status: 401, headers: { "www-authenticate": 'Basic realm="x"' } };
  answers = (url, signed) => {
    if (signed) told.push(url.host);
    if (url.pathname === "/moved.ics") return { status: 302, headers: { location: "https://elsewhere.example/a.ics" } };
    return signed === `Basic ${btoa("li:right")}` ? undefined : asks;
  };
  const open = (path: string, password?: string) => {
    const at = { url: `https://cal.example.com${path}`, link: true } as const;
    return read(at, password === undefined ? null : { user: "li", password, server: "https://cal.example.com" }).then(
      (cal) => cal.items.length,
      (e) => e.why,
    );
  };
  assert.deepEqual([await open("/a.ics"), await open("/a.ics", "wrong"), await open("/a.ics", "right"), await open("/moved.ics", "right")], ["login", "login", 2, "elsewhere"]);
  assert.deepEqual([...new Set(told)], ["cal.example.com"]);
  // One that signs in another way can't be helped with them.
  asks.headers["www-authenticate"] = 'Digest realm="Home, basic"';
  assert.equal(await open("/a.ics"), "closed");
});
