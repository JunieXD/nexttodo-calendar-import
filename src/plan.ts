// What an .ics file's events and to-dos become in NextTodo (README.md#怎么对应).

import type { Due, PluginOp, Repeat } from "@nexttodo/plugin";
import { type Alarm, type Calendar, type Item, type Rule, type When, addDays, at, daysBetween, ending, instant, midnight, starts, weekday } from "./ics.ts";

export type Fields = Omit<Extract<PluginOp, { op: "task.create" }>, "op" | "id" | "folder_id">;
type Remind = NonNullable<Due["reminders"]>[number];

export interface Entry {
  /** What it is known by, to import it once: its `UID`, with which time for one time of a repeating one changed on its own. */
  key: string;
  kind: "event" | "todo";
  title: string;
  /** Over, or a to-do done: imported done, and only when asked. */
  past: boolean;
  /** Repeating in a way NextTodo can't: only its next time comes. */
  once: boolean;
  /** Repeating with some times left out or changed on their own, which here repeat as the rest. */
  changed: boolean;
  /** With reminders NextTodo can't have: after it ends, or so far ahead. */
  lost: boolean;
  fields: Fields;
}

export interface Plan {
  entries: Entry[];
  /** Repeating ones begun before today whose times can't be worked out, hourly say: left out, by title. */
  unknown: string[];
}

/** How far ahead a repeating one's times are looked for. */
const YEARS = 100;
/** The most reminders a task gets, of those of an event (`VALARM`). */
const REMINDERS = 3;
/** As NextTodo takes them: at most 30 days ahead. */
const MAX_BEFORE = 30 * 24 * 60;
const MAX_DAYS = 30;

/** The events and to-dos of `cal`, as of day `today`; `untitled` titles those without one. One time of a repeating one
 * changed on its own goes with its series, which here repeats as before. */
export function plan(cal: Calendar, today: string, untitled: string): Plan {
  const series = new Set(cal.items.flatMap((i) => (i.rule && !i.recurrenceId ? [i.uid] : [])));
  const changed = new Set(cal.items.flatMap((i) => (i.recurrenceId ? [i.uid] : [])));
  const out: Plan = { entries: [], unknown: [] };
  for (const i of cal.items) {
    if (i.recurrenceId && series.has(i.uid)) continue;
    const e = entry(i, today, untitled, changed.has(i.uid));
    if ("unknown" in e) out.unknown.push(e.unknown);
    else out.entries.push(e);
  }
  return out;
}

/** One time of `i`, starting on day `d` on its own clock, on this device's: when it starts and ends, and as instants. */
export interface Time {
  start: When;
  end: When;
  startAt: number;
  endAt: number;
}

export function timeOf(i: Item, d: string): Time {
  const s = i.start!;
  if (!s.time) {
    const start = { date: d };
    const end = i.length ? { date: addDays(d, i.length.days) } : start;
    // An all-day one ends as its last day does.
    return { start, end, startAt: midnight(start.date), endAt: midnight(addDays(end.date, 1)) };
  }
  const startAt = instant({ ...s, date: d });
  const endAt = i.length ? ending({ ...s, date: d }, i.length) : startAt;
  return { start: at(startAt), end: at(endAt), startAt, endAt };
}

/** What `i` is called and about: where it is on the first line, then what is said of it, and its address where that isn't in there. */
export function words(i: Item, untitled: string): { title: string; description?: string } {
  const about = plain(i.description);
  const description = text([oneLine(i.location), about, about.includes(i.url) || i.location.includes(i.url) ? "" : i.url].filter(Boolean).join("\n\n"));
  return { title: oneLine(i.title) || untitled, ...(description && { description }) };
}

function entry(i: Item, today: string, untitled: string, overridden: boolean): Entry | { unknown: string } {
  const fields = words(i, untitled);
  const { title } = fields;
  const head = {
    key: i.uid ? (i.recurrenceId ? `${i.uid}|${i.recurrenceId}` : i.uid) : `${i.kind}|${title}|${i.start?.date ?? ""}|${i.start?.time ?? ""}`,
    kind: i.kind,
    title,
    changed: !!i.rule && (i.except.length > 0 || overridden),
  };
  if (!i.start) return { ...head, past: i.done, once: false, lost: false, fields: { ...fields, ...(i.done && done(i.doneAt ?? Date.now())) } };

  const rule = i.rule;
  let day = i.start.date;
  let past = i.kind === "todo" ? i.done : timeOf(i, day).end.date < today;
  let until: string | undefined;
  if (rule && rule.unknown && i.kind === "event" && past) return { unknown: title };
  if (rule && !rule.unknown) {
    // A to-do's due is the time to do now, which the app writing it moved on as one was done; an event's next time
    // is the first not over.
    const ends = !!(rule.until || rule.count);
    let next: string | undefined;
    let last: string | undefined;
    for (const d of starts(rule, day, `${Number(today.slice(0, 4)) + YEARS}-12-31`)) {
      const t = timeOf(i, d);
      if (rule.untilAt !== undefined && t.startAt > rule.untilAt) break;
      if (!next && (i.kind === "todo" || t.end.date >= today)) {
        next = d;
        if (!ends) break;
      }
      last = d;
    }
    if (i.kind === "event" && (next || last)) {
      past = !next;
      day = next ?? last!;
    }
    if (ends && last) until = timeOf(i, last).end.date;
  }
  const repeat = rule && !rule.unknown && !past ? copied(i, rule, day) : null;

  const t = timeOf(i, day);
  const span = !!i.length;
  const r = past ? null : reminders(i.alarms, t, span, !!repeat, today);
  const due: Due = {
    date: t.end.date,
    ...(t.end.time && { time: t.end.time }),
    ...(r?.due.length && { reminders: r.due }),
    ...(repeat && { repeat: { ...repeat, ...(until && { until }) } }),
    ...(span && { from: { date: t.start.date, ...(t.start.time && { time: t.start.time }), ...(r?.from.length && { reminders: r.from }) } }),
  };
  return {
    ...head,
    past,
    once: !!rule && !past && !repeat,
    lost: !!r?.lost,
    fields: { ...fields, due, ...(r?.at.length && { remind_at: r.at }), ...(past && done(i.doneAt ?? t.endAt)) },
  };
}

const done = (at: number) => ({ done: true, done_at: at });

/** `rule` as NextTodo repeats `i` from its time starting on day `day`; `null` where it can't. Here its times have to be at
 * the same times of day for a year on, and as many days after the days the file has, as a meeting in a zone with a summer
 * time of its own isn't. */
function copied(i: Item, rule: Rule, day: string): Omit<Repeat, "until"> | null {
  const first = timeOf(i, day);
  const moved = (d: string, t: Time) => [daysBetween(d, t.start.date), daysBetween(d, t.end.date), t.start.time, t.end.time].join();
  // Floating ones keep to this device's clock, but for a length in exact hours over its summer time.
  if (i.start!.zone || (i.length && !i.length.byClock && i.length.ms)) {
    let n = 0;
    // From the first time, as its COUNT counts.
    for (const d of starts(rule, i.start!.date, addDays(day, 366))) {
      if (d < day) continue;
      const t = timeOf(i, d);
      if ((rule.untilAt !== undefined && t.startAt > rule.untilAt) || ++n > 400) break;
      if (moved(d, t) !== moved(day, first)) return null;
    }
  }
  return copy(rule, day, daysBetween(day, first.end.date));
}

/** `rule` as NextTodo repeats, for one starting on `start` on the file's clock and due `shift` days after: NextTodo goes
 * by the days its due is on. `null` where it can't: the second Tuesday of every month, hourly. */
export function copy(r: Rule, start: string, shift: number): Omit<Repeat, "until"> | null {
  if (r.unknown || r.bySetPos.length || r.interval > 365) return null;
  const base = { every: r.interval, from: "due" as const };
  const sorted = (days: number[]) => [...new Set(days)].sort((a, b) => a - b);
  const day = Number(start.slice(8));
  // Moved to its due's, a day of the month near its end would be in the next month in some months.
  const inMonth = (d: number) => !shift || (d + shift >= 1 && d + shift <= 28);
  switch (r.freq) {
    case "DAILY":
      return !r.byDay.length && !r.byMonthDay.length && !r.byMonth.length ? { ...base, unit: "day" } : null;
    case "WEEKLY": {
      if (r.byMonthDay.length || r.byMonth.length) return null;
      const days = r.byDay.length ? sorted(r.byDay.map((d) => d.day)) : [weekday(start)];
      // NextTodo's weeks start on Monday: every other week, the days of one week have to stay in one.
      if (r.interval > 1 && days.length > 1 && (r.weekStart !== 1 || days.some((d) => d + shift < 1 || d + shift > 7))) return null;
      return { ...base, unit: "week", days: sorted(days.map((d) => ((((d - 1 + shift) % 7) + 7) % 7) + 1)) };
    }
    case "MONTHLY": {
      if (r.byDay.length || r.byMonth.length) return null;
      // NextTodo's 31st is the last day of the month, which a short month has as its last.
      const days = (r.byMonthDay.length ? r.byMonthDay : [day]).map((d) => (d === -1 && !shift ? 31 : d));
      return days.every((d) => d >= 1 && inMonth(d)) ? { ...base, unit: "month", days: sorted(days.map((d) => d + shift)) } : null;
    }
    case "YEARLY": {
      const month = Number(start.slice(5, 7));
      const same = !r.byDay.length && r.byMonth.every((x) => x === month) && r.byMonthDay.every((x) => x === day);
      // The day written out: without it NextTodo keeps to the month's end, and the 28th of February would come on the 29th.
      return same && r.interval * 12 <= 365 && inMonth(day) ? { ...base, every: r.interval * 12, unit: "month", days: [day + shift] } : null;
    }
  }
}

/** An event's alarms as NextTodo's reminders, for time `t`: before its start where it has a span and rings by then,
 * else before its due. One ringing after it ends is a reminder at that time on its own, if it doesn't repeat; one
 * repeating can't have it, nor one more than 30 days ahead: `lost`. */
export function reminders(alarms: Alarm[], t: Time, span: boolean, repeating: boolean, today: string) {
  const r = { due: [] as Remind[], from: [] as Remind[], at: [] as { date: string; time: string }[], lost: false };
  for (const a of alarms.slice(0, REMINDERS)) {
    const ring = "at" in a ? a.at : (a.fromEnd ? t.endAt : t.startAt) + a.minutes * 60_000;
    const when = at(ring);
    if ("at" in a) {
      if (when.date >= today) r.at.push(when);
      continue;
    }
    // By the day for an all-day one, which NextTodo reminds of on a day at a time.
    const byStart = t.start.time ? ring <= t.startAt : when.date <= t.start.date;
    const byEnd = t.start.time ? ring <= t.endAt : when.date <= t.end.date;
    if (!byStart && !byEnd) {
      if (repeating) r.lost = true;
      else if (when.date >= today) r.at.push(when);
      continue;
    }
    const [to, by, byAt] = byStart ? [span ? r.from : r.due, t.start, t.startAt] : [r.due, t.end, t.endAt];
    const remind: Remind = by.time ? { before: Math.round((byAt - ring) / 60_000) } : { days: daysBetween(when.date, by.date), time: when.time };
    if ("before" in remind ? remind.before <= MAX_BEFORE : remind.days <= MAX_DAYS) to.push(remind);
    else r.lost = true;
  }
  return r;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** A title: one line, at most 200 characters, as NextTodo takes it. */
const oneLine = (s: string) => Array.from(s.replace(CONTROL, "").replace(/\s+/g, " ").trim()).slice(0, 200).join("").trim();

/** A description: at most 20000 characters. */
const text = (s: string) => Array.from(s.replace(CONTROL, "")).slice(0, 20_000).join("");

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Google writes descriptions as HTML: their text, lines kept. */
function plain(s: string): string {
  if (!/<\/?[a-z][^>]*>/i.test(s)) return s.trim();
  return s
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m),
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
