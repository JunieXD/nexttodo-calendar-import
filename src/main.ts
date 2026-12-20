// The page: choose an .ics file, see what it holds and how it comes in, import it in batches as NextTodo takes them, undo
// it; and the calendars imported before, to delete (README.md#怎么用).

import type { Data, Folder, FolderId, PluginOp, TaskId } from "@nexttodo/plugin";
import { readCalendar } from "./ics.ts";
import { type Entry, type Plan, plan } from "./plan.ts";
import { say } from "./text.ts";
import "./style.css";

const page = document.querySelector<HTMLElement>("#page")!;

/** In `nt.storage`: the task each entry came in as, by its key, so that importing a file again skips those still there. */
const KEPT = "imported";
type Kept = Record<string, TaskId>;

/** What `nt.apply` takes at once, and what `nt.storage` keeps of a plugin. */
const MAX_OPS = 1000;
const MAX_STORAGE = 1 << 20;

interface Read extends Plan {
  name: string;
  unreadable: number;
}

/** What one file's import made, over one or more tries: undone by deleting it, a change of its own that the change log
 * can undo again. */
interface Made {
  count: number;
  /** The calendar's folder, if this import made it, with all of it in it. */
  folder?: FolderId;
  /** The tasks it made elsewhere. */
  tasks: TaskId[];
}

let read: Read | null = null;
let made: Made | null = null;
let finished = false;
let as: "events" | "tasks" = "events";
let earlier = false;
let into: FolderId | null = null;
let importing = false;

const pad = (n: number) => String(n).padStart(2, "0");
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

function el(tag: string, attrs: Record<string, string | boolean> = {}, ...children: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false) e.setAttribute(k, v === true ? "" : v);
  e.append(...children);
  return e;
}
const slot = (name: string, ...children: (Node | string)[]) => el("span", { slot: name }, ...children);
const button = (text: string, onClick: () => void, variant?: string) => {
  const b = el("nt-button", variant ? { variant } : {}, text);
  b.addEventListener("click", onClick);
  return b;
};
const list = (titles: string[]) => titles.join(nt.context.language === "zh" ? "、" : ", ");

/** Runs what a tap starts, telling the user what went wrong; nothing while an import goes in, from a page drawn before
 * it began too. */
const run = (work: () => Promise<unknown> | void) => () => {
  if (importing) return;
  void Promise.resolve(work()).catch((e: unknown) => nt.ui.toast(e instanceof Error ? e.message : String(e)));
};

const own = (data: Data) => data.folders.filter((f) => f.plugin?.id === nt.context.plugin);
/** The folder's name, as NextTodo takes one: one line without `/`, at most 100 characters. */
const calendarName = (name: string) =>
  Array.from(say().folderName(name.replace(/\//g, "／")).replace(/\s+/g, " ").trim())
    .slice(0, 100)
    .join("");

/** Drawn in turn: one started later wins over one still reading. */
let drawing = 0;
async function draw() {
  const turn = ++drawing;
  const [data, kept] = await Promise.all([nt.data(), nt.storage.get(KEPT) as Promise<Kept | undefined>]);
  if (turn !== drawing) return;
  page.replaceChildren(...(finished && made ? done(made) : read ? preview(read, data, kept ?? {}) : start(data)));
}

function start(data: Data) {
  const t = say();
  const pick = el("nt-row", { clickable: true, chevron: true }, t.pick, slot("sub", t.pickSub));
  pick.addEventListener("click", run(choose));
  const folders = own(data);
  return [el("nt-card", {}, pick), ...(folders.length ? [el("nt-card", { label: t.imported }, ...folders.map((f) => calendarRow(f, data)))] : [])];
}

function calendarRow(f: Folder, data: Data) {
  const t = say();
  const n = data.tasks.filter((x) => x.folder_id === f.id).length;
  const remove = button(
    t.remove,
    run(async () => {
      if (!(await nt.ui.confirm(t.removeAsk(f.name, n)))) return;
      await nt.apply([{ op: "folder.delete", id: f.id }]);
      await nt.ui.toast(t.removed(f.name));
    }),
    "text",
  );
  return el("nt-row", {}, f.name, slot("sub", t.count(n)), slot("end", remove));
}

async function choose() {
  const [file] = await nt.files.open({ accept: ".ics,text/calendar" });
  if (!file) return;
  const cal = readCalendar(await file.text());
  if (!cal.items.length) return void nt.ui.toast(say().notIcs);
  read = { name: cal.name ?? file.name.replace(/\.ics$/i, ""), ...plan(cal, today(), say().untitled), unreadable: cal.unreadable };
  made = null;
  finished = false;
  as = "events";
  earlier = false;
  into = null;
  void draw();
}

function preview(r: Read, data: Data, kept: Kept) {
  const t = say();
  const tasks = new Set(data.tasks.map((x) => x.id));
  const before = (e: Entry) => e.key in kept && tasks.has(kept[e.key]);
  const fresh = r.entries.filter((e) => !before(e));
  const chosen = fresh.filter((e) => earlier || !e.past);
  const events = chosen.filter((e) => e.kind === "event").length;
  const skipped = r.entries.filter((e) => (earlier || !e.past) && before(e)).length;
  const once = chosen.filter((e) => e.once);
  const changed = chosen.filter((e) => e.changed).length;
  const lost = chosen.filter((e) => e.lost).length;
  const pastOnes = fresh.filter((e) => e.past).length;
  const hasEvents = r.entries.some((e) => e.kind === "event");
  const hasTodos = r.entries.some((e) => e.kind === "todo");
  const row = (text: string, sub?: string) => el("nt-row", {}, text, ...(sub ? [slot("sub", sub)] : []));

  const what = el(
    "nt-card",
    { label: r.name },
    chosen.length ? row(t.toImport(chosen.length), t.kinds(events, chosen.length - events)) : row(t.nothing),
    ...(skipped ? [row(t.skipped(skipped))] : []),
    ...(once.length ? [row(t.once(once.length), list(once.map((e) => e.title)))] : []),
    ...(changed ? [row(t.changed(changed))] : []),
    ...(lost ? [row(t.lost(lost))] : []),
    ...(r.unknown.length ? [row(t.unknown(r.unknown.length), list(r.unknown))] : []),
    ...(r.unreadable ? [row(t.unreadable(r.unreadable))] : []),
  );

  const kind = el("nt-segmented", { value: as }, el("option", { value: "events" }, t.asEvents), el("option", { value: "tasks" }, t.asTasks));
  kind.addEventListener("change", () => {
    as = (kind as HTMLElement & { value: "events" | "tasks" }).value;
    void draw();
  });
  const asCard = el("nt-card", { label: t.as }, el("div", { class: "pad" }, kind), slot("note", as === "events" ? t.asEventsNote(calendarName(r.name)) : t.asTasksNote));

  const place = el("nt-row", { clickable: true, chevron: true }, t.into, slot("end", (into && data.folders.find((f) => f.id === into)?.name) || t.root));
  place.addEventListener(
    "click",
    run(async () => {
      const f = await nt.ui.pickFolder();
      if (f === null) return;
      into = f;
      void draw();
    }),
  );
  const intoCard = el("nt-card", {}, place, ...(as === "events" && hasEvents ? [slot("note", t.todosInto)] : []));

  const past = el("nt-switch", { slot: "end", checked: earlier });
  past.addEventListener("change", () => {
    earlier = !earlier;
    void draw();
  });

  const cancel = button(
    t.cancel,
    run(() => {
      read = null;
      made = null;
      void draw();
    }),
    "text",
  );
  const go = button(
    importing ? t.importing : t.import(chosen.length),
    run(() => importAll(r, chosen, data, kept)),
  );
  if (importing) for (const b of [cancel, go]) b.setAttribute("disabled", "");

  return [
    // A try that stopped part of the way: what came in, to undo or go on from.
    ...(made?.count && !importing ? [el("nt-card", {}, row(t.partly(made.count)), slot("note", t.partlyNote)), el("div", { class: "actions" }, undoButton(made))] : []),
    what,
    ...(hasEvents ? [asCard] : []),
    ...(hasTodos || as === "tasks" ? [intoCard] : []),
    ...(pastOnes || earlier ? [el("nt-card", {}, el("nt-row", {}, t.earlier, slot("sub", t.earlierSub(pastOnes)), past))] : []),
    el("div", { class: "actions" }, cancel, ...(chosen.length ? [go] : [])),
  ];
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Each batch one change. Each entry's task is kept as made before its batch goes in: one that then fails isn't there,
 * which is all importing again asks. */
async function importAll(r: Read, chosen: Entry[], data: Data, stored: Kept) {
  const tasks = new Set(data.tasks.map((x) => x.id));
  let kept = Object.fromEntries(Object.entries(stored).filter(([, id]) => tasks.has(id)));
  const ops: { op: PluginOp; key?: string }[] = [];
  let calendar: FolderId | undefined;
  let newFolder: FolderId | undefined;
  if (as === "events" && chosen.some((e) => e.kind === "event")) {
    const name = calendarName(r.name);
    // Going on from a try that stopped, in the folder it made, whatever it is called now.
    calendar = (made?.folder && data.folders.some((f) => f.id === made!.folder) ? made.folder : undefined) ?? own(data).find((f) => f.name === name)?.id;
    if (!calendar) {
      calendar = newFolder = nt.id();
      ops.push({ op: { op: "folder.create", id: calendar, name, access: "edit", show: ["calendar", "reminders"] } });
    }
  }
  for (const e of chosen) {
    const id = nt.id();
    const folder = e.kind === "event" && calendar ? calendar : into;
    ops.push({ op: { op: "task.create", id, ...(folder && { folder_id: folder }), ...e.fields }, key: e.key });
  }
  const all = { ...kept, ...Object.fromEntries(ops.flatMap(({ op, key }) => (key && op.op === "task.create" ? [[key, op.id]] : []))) };
  if (bytes(KEPT) + bytes(JSON.stringify(all)) > MAX_STORAGE) throw new Error(say().full);

  importing = true;
  made ??= { count: 0, tasks: [] };
  const m = made;
  void draw();
  try {
    for (let i = 0; i < ops.length; i += MAX_OPS) {
      const part = ops.slice(i, i + MAX_OPS);
      const creates = part.flatMap(({ op, key }) => (op.op === "task.create" && key ? [{ id: op.id, key, folder: op.folder_id }] : []));
      kept = { ...kept, ...Object.fromEntries(creates.map((c) => [c.key, c.id])) };
      await nt.storage.set(KEPT, kept);
      await nt.apply(part.map(({ op }) => op));
      if (part.some(({ op }) => op.op === "folder.create")) m.folder = newFolder;
      m.count += creates.length;
      m.tasks.push(...creates.filter((c) => !m.folder || c.folder !== m.folder).map((c) => c.id));
    }
    finished = true;
    read = null;
  } finally {
    importing = false;
    void draw();
  }
}

function undoButton(m: Made) {
  const t = say();
  return button(
    t.undo,
    run(async () => {
      // What is still there: some may have been deleted meanwhile, here or on another device, or by a try that stopped.
      const data = await nt.data();
      const there = new Set(data.tasks.map((x) => x.id));
      if (m.folder && !data.folders.some((f) => f.id === m.folder)) m.folder = undefined;
      m.tasks = m.tasks.filter((id) => there.has(id));
      while (m.folder || m.tasks.length) {
        const tasks = m.tasks.slice(0, MAX_OPS - (m.folder ? 1 : 0));
        await nt.apply([...(m.folder ? [{ op: "folder.delete" as const, id: m.folder }] : []), ...tasks.map((id) => ({ op: "task.delete" as const, id }))]);
        m.folder = undefined;
        m.tasks = m.tasks.slice(tasks.length);
      }
      made = null;
      finished = false;
      void draw();
      await nt.ui.toast(t.undone);
    }),
    "text",
  );
}

function done(m: Made) {
  const t = say();
  const finish = button(t.finish, () => {
    made = null;
    finished = false;
    void draw();
  });
  return [el("nt-card", {}, el("nt-row", {}, t.done(m.count), slot("sub", t.doneNote))), el("div", { class: "actions" }, undoButton(m), finish)];
}

nt.on("data", () => void draw());
nt.on("context", () => void draw());
void draw();
