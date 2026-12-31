// What makes a subscription's folder hold the calendar's events as they are now: told apart by what they are called and when they
// are, so that whatever a device or two did before, it comes out right; those that are tasks too, which the user has a hand in, first
// by which event each has been.

import type { FolderId, PluginOp, Task, TaskId } from "@nexttodo/plugin";
import { type Shown, endOf } from "./events.ts";
import { zoneNamed } from "./ics.ts";

/** `x` written the same way whatever order it was made in, its lists too, without what is empty or none. */
function written(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(written).sort().join()}]`;
  if (typeof x !== "object" || x === null) return JSON.stringify(x);
  const fields = Object.entries(x).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length));
  return `{${fields
    .map(([k, v]) => `${k}:${written(v)}`)
    .sort()
    .join()}}`;
}
const same = (a: unknown, b: unknown) => written(a ?? null) === written(b ?? null);

type Timed = Pick<Shown, "title"> & { due: Shown["due"] | null };
const when = ({ due }: Timed) => [due?.from?.date, due?.from?.time, due?.date, due?.time].join(" ");
const startOf = ({ due }: Timed) => Date.parse(`${due?.from?.date ?? due?.date ?? "1970-01-01"}T${due?.from?.time ?? due?.time ?? "00:00"}`);

function grouped<T>(all: T[], key: (x: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const x of all) {
    const group = groups.get(key(x));
    if (group) group.push(x);
    else groups.set(key(x), [x]);
  }
  return groups;
}

/** Which task each event is, by its `event`. */
export type Known = [event: string, task: TaskId][];

/** What is there is for the user to tick off: from which day on `wanted` are, which task each event was when this last ran, and whose
 * clock those were written by, where not this device's. */
export interface Tasks {
  from: string;
  known: Known;
  zone?: string;
}

/** Has folder `folder`, which holds `there`, hold `wanted`; and which task each of them is. With `tasks`, what the user ticked off stays as
 * it is, what is over is left for them to tick off, from before `wanted` too, and an event whose task they deleted isn't made again. */
export function changes(wanted: Shown[], there: Task[], folder: FolderId, id: () => TaskId, tasks?: Tasks): { ops: PluginOp[]; known: Known } {
  const ops: PluginOp[] = [];
  const known: Known = [];
  const clock = zoneNamed(tasks?.zone);
  /** Done as it ended, not by the user. */
  const ended = (t: Task) => t.done_at !== null && !!t.due && t.done_at === endOf(t.due, clock);
  const stays = (t: Task) => !!tasks && (t.done_at === null ? (t.due?.date ?? "") < tasks.from : !ended(t));

  const before = new Map(tasks?.known);
  const knownAs = (w: Shown) => (w.event === undefined ? undefined : before.get(w.event));
  const byId = new Map(there.map((t) => [t.id, t]));
  const matched = wanted.map((w) => {
    const t = byId.get(knownAs(w)!);
    if (t) byId.delete(t.id);
    return t;
  });
  const exact = grouped([...byId.values()], (t) => `${t.title} ${when(t)}`);
  wanted.forEach((w, i) => {
    if (!knownAs(w)) matched[i] = exact.get(`${w.title} ${when(w)}`)?.pop();
  });
  // What is left of each title, for those that moved.
  const left = grouped(
    [...exact.values()].flat().flatMap((task) => (stays(task) ? [] : { task, at: startOf(task) })),
    ({ task }) => task.title,
  );
  /** The one left called as `w` is that is the nearest to it. */
  const nearest = (w: Shown): Task | undefined => {
    const [group, at] = [left.get(w.title) ?? [], startOf(w)];
    let best = 0;
    group.forEach((x, i) => Math.abs(x.at - at) < Math.abs(group[best].at - at) && (best = i));
    return group.splice(best, 1)[0]?.task;
  };
  wanted.forEach((w, i) => {
    const { event, ...fields } = w;
    const was = knownAs(w);
    const t = matched[i] ?? (was ? undefined : nearest(w));
    const task = t?.id ?? was ?? id();
    if (event !== undefined) known.push([event, task]);
    if (!t) return void (was || ops.push({ op: "task.create", id: task, folder_id: folder, ...fields }));
    const over = !!w.done;
    // Over, what it would have reminded of is of no account.
    const due = (d: Task["due"]) => (over ? when({ title: "", due: d }) : d);
    const ends = t.done_at !== (w.done_at ?? null) && (!tasks || ended(t));
    const changed: Omit<Extract<PluginOp, { op: "task.update" }>, "op" | "id"> = {
      ...(t.title !== w.title && { title: w.title }),
      ...((t.description || "") !== (w.description ?? "") && { description: w.description ?? "" }),
      ...(!same(due(t.due), due(w.due)) && { due: w.due }),
      ...(!over && !same(t.remind_at, w.remind_at) && { remind_at: w.remind_at ?? [] }),
      ...(ends && (over ? { done: true, done_at: w.done_at } : { done: false })),
    };
    if (Object.keys(changed).length) ops.push({ op: "task.update", id: t.id, ...changed });
  });
  for (const { task } of [...left.values()].flat()) ops.push({ op: "task.delete", id: task.id });
  return { ops, known: known.sort(([a], [b]) => (a < b ? -1 : 1)) };
}
