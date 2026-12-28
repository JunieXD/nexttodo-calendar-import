// What makes a subscription's folder hold the calendar's events as they are now: told apart by what they are called and when they
// are, with nothing kept of which is which, so that whatever a device or two did before, it comes out right.

import type { FolderId, PluginOp, Task, TaskId } from "@nexttodo/plugin";
import type { Shown } from "./events.ts";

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

/** Has folder `folder`, which holds `there`, hold `wanted`. */
export function changes(wanted: Shown[], there: Task[], folder: FolderId, id: () => TaskId): PluginOp[] {
  const ops: PluginOp[] = [];
  const exact = grouped(there, (t) => `${t.title} ${when(t)}`);
  const matched = wanted.map((w) => exact.get(`${w.title} ${when(w)}`)?.pop());
  // What is left of each title, for those that moved.
  const left = grouped(
    [...exact.values()].flat().map((task) => ({ task, at: startOf(task) })),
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
    const t = matched[i] ?? nearest(w);
    if (!t) return void ops.push({ op: "task.create", id: id(), folder_id: folder, ...w });
    const over = !!w.done;
    // Over, what it would have reminded of is of no account.
    const due = (d: Task["due"]) => (over ? when({ title: "", due: d }) : d);
    const changed: Omit<Extract<PluginOp, { op: "task.update" }>, "op" | "id"> = {
      ...((t.description || "") !== (w.description ?? "") && { description: w.description ?? "" }),
      ...(!same(due(t.due), due(w.due)) && { due: w.due }),
      ...(!over && !same(t.remind_at, w.remind_at) && { remind_at: w.remind_at ?? [] }),
      ...(over !== (t.done_at !== null) && (over ? { done: true, done_at: w.done_at } : { done: false })),
    };
    if (Object.keys(changed).length) ops.push({ op: "task.update", id: t.id, ...changed });
  });
  for (const { task } of [...left.values()].flat()) ops.push({ op: "task.delete", id: task.id });
  return ops;
}
