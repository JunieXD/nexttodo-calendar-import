// Keeping a folder as its calendar is, with a NextTodo of a few lines: what the user keeps with others at it, and when it goes wrong.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { PluginOp, Task } from "@nexttodo/plugin";
import { here } from "../src/phone.ts";
import { asTasks, bring, canBring, forget, leave, keep, keepPassword, loses, onThisPhone, passwordOf, read, remind, settle, subscriptions, type Subscription } from "../src/subscriptions.ts";

interface FakeFolder {
  id: string;
  name: string;
  plugin: { id: string; access: string; show?: string[] } | null;
}
type Events = Awaited<ReturnType<typeof nt.device.events>>;

let made = 0;
const stored = { all: new Map<string, unknown>(), device: new Map<string, unknown>() };
const data = { folders: [] as FakeFolder[], tasks: [] as Task[] };
/** What the link gives, or why it can't be had; what its server answers instead, if it does; what `nt.apply` does before a change goes in. */
let calendar: () => string;
let answers: ((url: URL, signed: string | undefined) => { status: number; headers?: Record<string, string> } | undefined) | undefined;
let before: (ops: PluginOp[]) => void;
/** What the phone's calendar has, or why it can't be had. */
let phone: () => Events;

const store = (of: Map<string, unknown>) => ({
  get: async (k: string) => structuredClone(of.get(k)),
  set: async (k: string, v: unknown) => void of.set(k, structuredClone(v)),
  remove: async (k: string) => void of.delete(k),
  keys: async () => [...of.keys()],
});
Object.assign(globalThis, {
  nt: {
    context: { plugin: "me", language: "zh", can: { fetch: true, calendar: true } },
    id: () => `id-${++made}`,
    storage: store(stored.all),
    device: { storage: store(stored.device), events: async () => phone() },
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
          assert.ok(!data.folders.some((f) => f.id === op.id || (f.plugin && f.name === op.name)));
          data.folders.push({ id: op.id, name: op.name, plugin: { id: "me", access: op.access!, show: op.show } });
        } else if (op.op === "folder.update") {
          assert.ok(!data.folders.some((f) => f.plugin && f.name === op.name));
          const folder = data.folders.find((f) => f.id === op.id)!;
          Object.assign(folder, op.name && { name: op.name });
          Object.assign(folder.plugin!, op.access && { access: op.access }, op.show && { show: op.show });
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

const dash = (n: number) => day(n).replace(/(....)(..)(..)/, "$1-$2-$3");
const event = (title: string, n: number, more: Partial<Events[number]> = {}): Events[number] => ({ id: title, calendar: "7", title, start: { date: dash(n), time: "10:00" }, end: { date: dash(n), time: "11:30" }, ...more });

test("a phone's own calendar is brought in by that phone alone, each time of what repeats up to 60 days ahead, one moved by itself still the same; what is gone there takes nothing away", async () => {
  const mine: Subscription = { name: "家", folder: "home", url: "", phone: { device: await here(), calendar: "7" }, quiet: true };
  assert.equal(await canBring(mine), true);
  assert.equal(await canBring({ ...mine, phone: { device: "another", calendar: "7" } }), false);
  // The meeting of the 12th day moved to when that of the 5th is, then to another.
  let moved = 5;
  const meeting = (n: number, on = n) => event("周会", on, { occurrence: `${n}`, reminders: [15] });
  phone = () => [event("体检", 200), meeting(5), meeting(12, moved), meeting(75), event("放假", 3, { start: { date: dash(3) }, end: { date: dash(5) } })];
  await keep("s", mine);
  await bring("s", true);
  assert.deepEqual(titles(), ["体检", "周会", "周会", "放假"]);
  const were = data.tasks.map((t) => t.id);
  moved = 13;
  await bring("s", false);
  assert.deepEqual([data.tasks.map((t) => t.id), data.tasks.map((t) => t.due!.date).sort()], [were, [dash(5), dash(5), dash(13), dash(200)].sort()]);
  assert.deepEqual(data.folders[0].plugin, { id: "me", access: "view", show: ["calendar"] });
  assert.deepEqual(data.tasks.find((t) => t.title === "放假")!.due, { date: dash(5), from: { date: dash(3) } });
  assert.deepEqual(data.tasks.find((t) => t.title === "周会" && t.due!.date === dash(5))!.due, { date: dash(5), time: "11:30", from: { date: dash(5), time: "10:00", reminders: [{ before: 15 }] } });
  await remind("s", true);
  assert.deepEqual(data.folders[0].plugin!.show, ["calendar", "reminders"]);
  phone = () => {
    throw Object.assign(new Error("系统中已没有这个日历"), { code: "not_found" });
  };
  await assert.rejects(bring("s", false));
  assert.deepEqual(titles(), ["体检", "周会", "周会", "放假"]);
  assert.deepEqual((await now())!.failed, { why: "系统中已没有这个日历", stop: true });
});

const one = (title: string) => data.tasks.find((t) => t.title === title)!;
const seen = () => data.tasks.map((t) => [t.title, t.done_at !== null]).sort();

test("as tasks in Next: ticked off they stay so, over they are left to the user, and only what isn't done goes with its event", async () => {
  calendar = () => ics([-1, 3, 4]);
  await bring("s", true);
  const ids = data.tasks.map((t) => t.id);
  assert.deepEqual([data.folders[0].plugin!.access, seen()], ["view", [["第 -1 天", true], ["第 3 天", false], ["第 4 天", false]]]);
  await asTasks("s", true);
  await bring("s", false);
  assert.deepEqual(data.folders.map((f) => f.plugin), [{ id: "me", access: "edit", show: ["next", "calendar", "reminders"] }]);
  // Over before it was one, it is done; ticked off here, it stays so, its event still to come.
  one("第 3 天").done_at = Date.now();
  await bring("s", false);
  assert.deepEqual([data.tasks.map((t) => t.id), seen()], [ids, [["第 -1 天", true], ["第 3 天", true], ["第 4 天", false]]]);
  // Over and not ticked, it is left as it is; from long ago, too.
  Object.assign(one("第 4 天"), { due: { date: dash(-2) } });
  data.tasks.push({ id: "old", title: "第 -45 天", folder_id: "folder", description: "", done_at: null, due: { date: dash(-45) } } as unknown as Task);
  calendar = () => ics([-1, 3, 4]).replace(day(4), day(-2));
  await bring("s", false);
  await settle(await nt.data(), await subscriptions());
  assert.deepEqual(seen(), [["第 -1 天", true], ["第 -45 天", false], ["第 3 天", true], ["第 4 天", false]]);
  assert.ok(loses((await now())!, await nt.data()));
  // Events alone, they are as the calendar has them: those over are done, those to come aren't, and what isn't in it goes.
  await asTasks("s", false);
  await settle(await nt.data(), await subscriptions());
  await bring("s", false);
  assert.deepEqual([data.folders[0].plugin, seen()], [{ id: "me", access: "view", show: ["calendar", "reminders"] }, [["第 -1 天", true], ["第 3 天", false], ["第 4 天", true]]]);
  assert.ok(!loses((await now())!, await nt.data()));
  assert.deepEqual([...stored.all.keys()].filter((k) => k.startsWith("tasks:")), []);
  // Tasks again, they are the same ones.
  await asTasks("s", true);
  await bring("s", false);
  assert.deepEqual([data.tasks.map((t) => t.id), seen()], [ids, [["第 -1 天", true], ["第 3 天", false], ["第 4 天", true]]]);
  // Taken off the calendar, what the user ticked off stays; and one ended by itself is on again as its event is put off.
  one("第 3 天").done_at = Date.now();
  calendar = () => ics([4]);
  await bring("s", false);
  assert.deepEqual(seen(), [["第 3 天", true], ["第 4 天", false]]);
  // What is kept of a time they were tasks goes with it.
  assert.deepEqual([...stored.all.keys()].filter((k) => k.startsWith("tasks:")), [`tasks:${(await now())!.tasks}`]);
  await leave("s");
  assert.deepEqual([data.folders, data.tasks, stored.all.size], [[], [], 0]);
});

test("broken off as its events were to be tasks, the folder follows the next time", async () => {
  await bring("s", true);
  before = () => {
    throw new Error("断开了");
  };
  await assert.rejects(asTasks("s", true));
  assert.equal(data.folders[0].plugin!.access, "view");
  before = () => {};
  await bring("s", false);
  assert.deepEqual(data.folders[0].plugin, { id: "me", access: "edit", show: ["next", "calendar", "reminders"] });
  assert.equal(data.tasks.length, 2);
});

test("a task is its event's whatever either is called and whenever it is; deleted, it isn't made again; one new isn't done for its name", async () => {
  // Every week, the one of the 12th day moved to the 5th's and on.
  let moved = 12;
  let more: Events = [];
  const meeting = (n: number, on = n) => event("周会", on, { id: "m", occurrence: `${n}` });
  phone = () => [meeting(5), meeting(12, moved), event("交作业", 7, { id: "a" }), event("聚餐", 8, { id: "b" }), ...more];
  await keep("s", { name: "家", folder: "home", url: "", phone: { device: await here(), calendar: "7" }, tasks: "t" });
  await bring("s", true);
  const [fifth, twelfth] = data.tasks.filter((t) => t.title === "周会").map((t) => t.id);
  const task = (id: string) => data.tasks.find((t) => t.id === id)!;
  task(fifth).done_at = Date.now();
  for (moved of [5, 19]) await bring("s", false);
  assert.deepEqual([[fifth, twelfth].map((id) => [task(id).due!.date, task(id).done_at !== null]), data.tasks.length], [[[dash(5), true], [dash(19), false]], 4]);
  // Called otherwise here, then ticked off, it is that one still; deleted here, it stays so.
  const homework = one("交作业").id;
  Object.assign(task(homework), { title: "交高数作业", done_at: Date.now() });
  data.tasks = data.tasks.filter((t) => t.title !== "聚餐");
  await bring("s", false);
  assert.deepEqual([task(homework).title, task(homework).done_at !== null, titles()], ["交作业", true, ["交作业", "周会", "周会"]]);
  // The next one of its name is another, to do.
  phone = () => [event("交作业", 14, { id: "c" }), event("聚餐", 8, { id: "b" }), ...more];
  await bring("s", false);
  assert.deepEqual(data.tasks.filter((t) => t.title === "交作业").map((t) => [t.due!.date, t.done_at !== null]), [[dash(7), true], [dash(14), false]]);
  // Off the calendar and on it again, it is made again.
  phone = () => [];
  await bring("s", false);
  phone = () => [event("聚餐", 8, { id: "b" })];
  await bring("s", false);
  assert.ok(one("聚餐"));
});

test("another phone takes a phone's calendar over, what was ticked off as it was", async () => {
  phone = () => [event("交作业", 7, { id: "1" }), event("聚餐", 8, { id: "2" })];
  await keep("s", { name: "家", folder: "home", url: "", phone: { device: await here(), calendar: "7" }, tasks: "t" });
  await bring("s", true);
  one("交作业").done_at = Date.now();
  const ids = data.tasks.map((t) => t.id);
  stored.device.clear();
  assert.equal(await canBring((await now())!), false);
  // Its numbers are its own: the same ones, of others.
  phone = () => [event("交作业", 7, { id: "2" }), event("聚餐", 8, { id: "1" })];
  await onThisPhone("s", "9");
  assert.equal(await canBring((await now())!), true);
  await bring("s", true);
  assert.deepEqual([data.tasks.map((t) => t.id), seen(), (await now())!.phone!.calendar], [ids, [["交作业", true], ["聚餐", false]], "9"]);
});

test("what a phone was still reading as another took its calendar over doesn't go in, nor why it couldn't", async () => {
  phone = () => [event("交作业", 7, { id: "1" }), event("聚餐", 8, { id: "2" })];
  await keep("s", { name: "家", folder: "home", url: "", phone: { device: await here(), calendar: "7" }, tasks: "t" });
  await bring("s", true);
  one("交作业").done_at = Date.now();
  // Taken over as the first is at reading, the numbers the other way round there.
  const during = (then: () => Events) => () => {
    phone = () => [event("交作业", 7, { id: "2" }), event("聚餐", 8, { id: "1" })];
    return onThisPhone("s", "9").then(() => bring("s", true)).then(then) as unknown as Events;
  };
  phone = during(() => [event("交作业", 7, { id: "1" }), event("聚餐", 8, { id: "2" })]);
  await bring("s", false);
  assert.deepEqual(seen(), [["交作业", true], ["聚餐", false]]);
  await onThisPhone("s", "7");
  phone = during(() => {
    throw Object.assign(new Error("系统中已没有这个日历"), { code: "not_found" });
  });
  await assert.rejects(bring("s", false));
  assert.deepEqual([(await now())!.failed, seen()], [undefined, [["交作业", true], ["聚餐", false]]]);
});

test("an event over and moved as one alone is still ended by itself once a task: put off after that, it is to do again", async () => {
  calendar = () => ics([-4]);
  await bring("s", true);
  calendar = () => ics([-4]).replace(day(-4), day(-2));
  await bring("s", false);
  await asTasks("s", true);
  calendar = () => ics([-4]).replace(day(-4), day(5));
  await bring("s", false);
  assert.deepEqual(seen(), [["第 -4 天", false]]);
});

test("ended by the clock of another zone, they are the calendar's still by this one's", async () => {
  calendar = () => ics([-3, -2]);
  await keep("s", { ...link(), tasks: "t", zone: "Pacific/Apia" });
  await bring("s", true);
  await keep("s", { ...(await now())!, zone: "Pacific/Apia" });
  // As that zone's clock had their days end.
  for (const t of data.tasks) t.done_at = Date.parse(`${t.due!.date}T11:00:00Z`);
  calendar = () => ics([-3, 2]).replace("第 2 天", "第 -2 天");
  await bring("s", false);
  assert.deepEqual(seen(), [["第 -2 天", false], ["第 -3 天", true]]);
});
