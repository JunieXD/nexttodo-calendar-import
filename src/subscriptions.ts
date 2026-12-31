// The calendars subscribed to: kept with the account, so that every device has them, but for the passwords, which stay on the
// devices they were typed on (README.md#订阅). Bringing one in makes its folder hold the calendar's events as they are.

import type { Data, Folder, FolderId, PluginOp } from "@nexttodo/plugin";
import { type Login, Unread, events, linked } from "./caldav.ts";
import { type Known, changes } from "./changes.ts";
import { FAR, MOST, PAST, endOf, odd, shown } from "./events.ts";
import { type Calendar, type Color, addDays } from "./ics.ts";
import { here, ofPhone } from "./phone.ts";
import { say } from "./text.ts";

export interface Subscription {
  name: string;
  /** Where its events go; the plugin makes it as they first come. */
  folder: FolderId;
  color?: Color;
  /** An .ics link, or a calendar of an account's; none of a phone's own. */
  url: string;
  /** Which of a phone's own calendars, and which phone's: that one alone brings it in. */
  phone?: { device: string; calendar: string };
  /** What is in it is in 接下来 too, for the user to tick off: under this the storage has which task each event is, anew each time they
   * are to be so. And whether NextTodo doesn't remind of it. */
  tasks?: string;
  quiet?: true;
  /** Whose user name and password it takes: a `link` may too. */
  account?: { server: string; user: string; me: string[] };
  link?: true;
  /** Whose clock the events were last written by: one of another zone, on a trip say, leaves them be for a day. */
  zone?: string;
  /** When they were last known to be as they are; what of them isn't shown as it is; and why they last couldn't be brought in, `stop`
   * where asking again won't help. */
  synced?: number;
  odd?: string[];
  failed?: { why: string; stop: boolean };
}

const KEY = "subscription:";
const KNOWN = "tasks:";

export async function subscriptions(): Promise<[string, Subscription][]> {
  const ids = (await nt.storage.keys()).filter((k) => k.startsWith(KEY)).map((k) => k.slice(KEY.length));
  const all = await Promise.all(ids.map(async (id) => [id, await kept(id)] as const));
  return all.flatMap(([id, s]) => (s ? [[id, s] as [string, Subscription]] : [])).sort(([a], [b]) => (a < b ? -1 : 1));
}

const kept = async (id: string) => (await nt.storage.get(KEY + id)) as unknown as Subscription | undefined;
export const keep = (id: string, s: Subscription) => nt.storage.set(KEY + id, { ...s } as never);
export const forget = (id: string) => nt.storage.remove(KEY + id);

/** Has subscription `id` be as `to` makes it from what it is by now: none, where it was unsubscribed from meanwhile, here or on
 * another device. While `alone` at it. */
async function put(id: string, to: (s: Subscription) => Subscription): Promise<void> {
  const s = await kept(id);
  if (s) await keep(id, to(s));
}
export const change = (id: string, to: (s: Subscription) => Subscription) => alone(id, () => put(id, to));

/** Where the password is kept: of a user at a server, for all the calendars there. */
const secret = ({ server, user }: { server: string; user: string }) => `password:${user}@${server}`;
export const passwordOf = async (s: Subscription) => (s.account ? ((await nt.device.storage.get(secret(s.account))) as string | undefined) : undefined);
export const keepPassword = (of: { server: string; user: string }, password: string) => nt.device.storage.set(secret(of), password);
export const forgetPassword = (of: { server: string; user: string }) => nt.device.storage.remove(secret(of));

const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const zoneHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Whether this device can bring `s` in. */
export const canBring = async (s: Subscription): Promise<boolean> => (s.phone ? nt.context.can.calendar && s.phone.device === (await here()) : nt.context.can.fetch && (!s.account || (await passwordOf(s)) !== undefined));

/** Whether `a` and `b` are brought in from the same calendar, in the same way. */
export const sameSource = (a: Pick<Subscription, "url" | "account" | "phone">, b: Pick<Subscription, "url" | "account" | "phone">) =>
  a.url === b.url && a.account?.user === b.account?.user && a.phone?.device === b.phone?.device && a.phone?.calendar === b.phone?.calendar;

/** The calendar a subscription is to, of the days shown. */
export function read({ url, link, phone }: Pick<Subscription, "url" | "link" | "phone">, login: Login | null): Promise<Calendar> {
  const today = dayOf(new Date());
  if (phone) return ofPhone(phone.calendar, today);
  return login && !link ? events(url, login, addDays(today, -PAST), addDays(today, FAR)) : linked(url, login);
}

/** What `nt.apply` takes at once. */
const MAX_OPS = 1000;
/** How often devices are told that nothing changed. */
const TOLD_MS = 3 * 3_600_000;

/** Has the folder of subscription `id` hold what its calendar has now, `got` where that was just read: how many events that is.
 * `asked` for by the user, it is kept that it was. */
export async function bring(id: string, asked: boolean, got?: Calendar): Promise<number> {
  const s = await kept(id);
  if (!s) return 0;
  const password = await passwordOf(s);
  if (s.account && password === undefined) throw new Error(say().noPassword);
  try {
    const cal = got ?? (await read(s, s.account ? { ...s.account, password: password! } : null));
    return await alone(id, () => brought(id, cal, asked, s));
  } catch (e) {
    // Asked again, a phone's own calendar that is gone, or that the user doesn't let be read, is so still.
    const failed = { why: e instanceof Error ? e.message : String(e), stop: s.phone ? ["forbidden", "not_found"].includes((e as { code?: string }).code ?? "") : e instanceof Unread && e.why !== "other" };
    if (s.failed?.why !== failed.why || s.failed.stop !== failed.stop) await change(id, (now) => (sameSource(now, s) ? { ...now, failed } : now));
    throw e;
  }
}

/** What the user may do in the folder of `s`, and where in NextTodo what is in it shows. */
const asFolder = (s: Subscription) => ({
  access: s.tasks ? ("edit" as const) : ("view" as const),
  show: [...(s.tasks ? (["next"] as const) : []), "calendar" as const, ...(s.quiet ? [] : (["reminders"] as const))],
});

/** Has subscription `id` be as `to` makes it, and its folder with it: broken off between them, the folder follows as it is next
 * brought in. */
async function reopen(id: string, to: (s: Subscription) => Subscription): Promise<void> {
  await change(id, to);
  const [s, data] = [await kept(id), await nt.data()];
  if (s && data.folders.some((f) => f.id === s.folder && isOwn(f))) await nt.apply([{ op: "folder.update", id: s.folder, ...asFolder(s) }]);
}

/** Has NextTodo remind of what is in subscription `id`, or not. */
export const remind = (id: string, on: boolean) => reopen(id, ({ quiet: _, ...s }) => ({ ...s, ...(!on && { quiet: true }) }));

/** Whether being events alone again would change what is in the folder of `s`: what the user ticked off ahead of its end, and what is over
 * and they didn't. */
export const loses = (s: Subscription, data: Data) => data.tasks.some((t) => t.folder_id === s.folder && t.due && (t.done_at === null) === (endOf(t.due) <= Date.now()));

/** Has what is in subscription `id` be tasks in 接下来 too, or events alone. */
export async function asTasks(id: string, on: boolean): Promise<void> {
  const was = (await kept(id))?.tasks;
  await reopen(id, ({ tasks: _, ...s }) => ({ ...s, ...(on && { tasks: nt.id() }) }));
  if (was) await nt.storage.remove(KNOWN + was);
}

/** Has this phone bring in subscription `id` from now on, from its calendar `calendar`: another phone's till now, or of one gone here. Which
 * task each event is is found by what they are called: the numbers of another calendar's are others'. */
export async function onThisPhone(id: string, calendar: string): Promise<void> {
  const device = await here();
  const was = (await kept(id))?.tasks;
  await change(id, ({ failed: _, ...s }) => ({ ...s, phone: { device, calendar }, ...(s.tasks && { tasks: nt.id() }) }));
  if (was) await nt.storage.remove(KNOWN + was);
}

/** Has nothing more of subscription `id` come in, and takes away what did. */
export const leave = (id: string) =>
  alone(id, async () => {
    const [s, data] = [await kept(id), await nt.data()];
    await forget(id);
    if (s?.tasks) await nt.storage.remove(KNOWN + s.tasks);
    if (data.folders.some((f) => f.id === s?.folder && isOwn(f))) await nt.apply([{ op: "folder.delete", id: s!.folder }]);
  });

/** `cal`, read as `from` said, goes in. */
async function brought(id: string, cal: Calendar, asked: boolean, from: Subscription): Promise<number> {
  const now = new Date();
  const data = await nt.data();
  // As it is by now, with that data: unsubscribed from meanwhile, its folder is gone too.
  let s = await kept(id);
  // Or another phone's by now, whose events aren't these.
  if (!s || !sameSource(s, from)) return 0;
  const wanted = shown(cal, { today: dayOf(now), now: now.getTime(), untitled: say().untitled, me: s.account?.me ?? [] });
  if (wanted.length > MOST) throw new Unread("other", say().tooMany(MOST));
  const own = data.folders.filter(isOwn);
  const ops: PluginOp[] = [];
  const folder = own.find((f) => f.id === s!.folder)?.plugin;
  if (!folder) {
    // Deleted since, or a folder like any other, as this plugin was removed and installed again: neither's id can be had anew.
    if (s.synced || data.folders.some((f) => f.id === s!.folder)) {
      s = { ...s, folder: nt.id(), ...(s.tasks && { tasks: nt.id() }) };
      await keep(id, s);
    }
    ops.push({ op: "folder.create", id: s.folder, name: folderName(s.name, own.map((f) => f.name)), ...asFolder(s), ...(s.color && { color: s.color }) });
  } else if (folder.access !== asFolder(s).access || folder.show?.join() !== asFolder(s).show.join()) ops.push({ op: "folder.update", id: s.folder, ...asFolder(s) });
  const there = data.tasks.filter((t) => t.folder_id === s!.folder);
  const known = s.tasks ? (((await nt.storage.get(KNOWN + s.tasks)) ?? []) as Known) : undefined;
  const to = changes(wanted, there, s.folder, () => nt.id(), known && { from: addDays(dayOf(now), -PAST), known, ...(s.zone !== zoneHere() && { zone: s.zone }) });
  ops.push(...to.ops);
  for (let i = 0; i < ops.length; i += MAX_OPS) await nt.apply(ops.slice(i, i + MAX_OPS));
  // Once they are there: broken off before, they are found by what they are called.
  if (known && known.join() !== to.known.join()) await nt.storage.set(KNOWN + s.tasks, to.known);
  const unlike = odd(cal).slice(0, 20);
  if (asked || ops.length || s.failed || !s.synced || now.getTime() - s.synced > TOLD_MS || unlike.join("\n") !== (s.odd ?? []).join("\n")) {
    await put(id, ({ failed: _, odd: __, ...rest }) => ({ ...rest, synced: now.getTime(), zone: zoneHere(), ...(unlike.length && { odd: unlike }) }));
  }
  return wanted.length;
}

/** How long one at work is waited for: after that, it was closed at it. */
const BUSY_MS = 60_000;

/** `work` on what there is of subscription `id` with nothing else of this device's at it meanwhile, the page and the background: both
 * would add what neither found there. Two devices at once may: the next time takes away what is there twice. */
async function alone<T>(id: string, work: () => Promise<T>): Promise<T> {
  const [key, me] = [`busy:${id}`, nt.id()];
  const busy = async () => (await nt.device.storage.get(key)) as { by: string; at: number } | undefined;
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  for (;;) {
    const at = (await busy())?.at;
    if (at === undefined || Math.abs(Date.now() - at) > BUSY_MS) {
      await nt.device.storage.set(key, { by: me, at: Date.now() });
      await wait(30);
      // Of two that found it free at once, the last has it.
      if ((await busy())?.by === me) break;
    }
    await wait(300);
  }
  try {
    return await work();
  } finally {
    if ((await busy())?.by === me) await nt.device.storage.remove(key);
  }
}

/** A name for a calendar's folder, as NextTodo takes one: a line without `/`, at most 100 characters, and none of `taken`. */
export function folderName(name: string, taken: string[]): string {
  const plain = Array.from(say().folderName(name.replace(/\//g, "／")).replace(/\s+/g, " ").trim()).slice(0, 95).join("");
  for (let n = 1; ; n++) {
    const tried = n === 1 ? plain : `${plain} ${n}`;
    if (!taken.includes(tried)) return tried;
  }
}

const isOwn = (f: Folder) => f.plugin?.id === nt.context.plugin;

/** Ends the events that are over, which no one ticks: at their end, one repeating going on to its next time. Of the plugin's own
 * folders alone, imported ones too, but not those written by another zone's clock; on several devices at once it comes to the same.
 * And deletes the folders of no subscription among `all`, read after `data`: made twice, by two devices at once, or left as one was
 * unsubscribed from. */
export async function settle(data: Data, all: [string, Subscription][]): Promise<void> {
  const of = (f: Folder) => all.find(([, s]) => s.folder === f.id)?.[1];
  const [folders, left] = [new Set<FolderId>(), [] as PluginOp[]];
  for (const f of data.folders.filter(isOwn)) {
    const s = of(f);
    if (!s && f.plugin!.access === "view") left.push({ op: "folder.delete", id: f.id });
    // A task is done when the user says so.
    else if (!s?.tasks && (!s?.zone || s.zone === zoneHere())) folders.add(f.id);
  }
  const now = Date.now();
  const over = data.tasks.filter((t) => t.folder_id && folders.has(t.folder_id) && t.done_at === null && t.due && endOf(t.due) <= now);
  const today = dayOf(new Date(now));
  const ended = await Promise.all(
    over.slice(0, MAX_OPS - left.length).map(async (t): Promise<PluginOp> => {
      const due = t.due!;
      // The next one not over yet, today's still to come included.
      const next = due.repeat ? (await nt.dates.times(due, today, addDays(today, 366))).find((date) => date > due.date && endOf({ ...due, date }) > now) : undefined;
      if (!next) return { op: "task.update", id: t.id, done: true, done_at: endOf(due), today };
      const later = Math.round((Date.parse(next) - Date.parse(due.date)) / 86_400_000);
      return { op: "task.update", id: t.id, due: { ...due, date: next, ...(due.from && { from: { ...due.from, date: addDays(due.from.date, later) } }) } };
    }),
  );
  if (left.length + ended.length) await nt.apply([...left, ...ended]);
}
