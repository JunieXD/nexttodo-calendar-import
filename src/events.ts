// What a calendar subscribed to shows (README.md#订阅): each time of what repeats an event of its own, as the calendar has it, those
// left out, moved or called off included, which a repeat in NextTodo can't be; from some weeks ago to some ahead, further for what
// comes once.

import type { Due } from "@nexttodo/plugin";
import { type Calendar, type Item, type Moment, type Zone, addDays, daysBetween, instant, shifted, starts } from "./ics.ts";
import { type Fields, type Time, reminders, timeOf, words } from "./plan.ts";

/** How many days back, and ahead of what repeats and of what doesn't. */
export const PAST = 30;
export const AHEAD = 60;
export const FAR = 365;
/** How many it shows, far more than anyone has: a few lines of a calendar can say any number. */
export const MOST = 5000;

/** As of when, and what it goes by. */
export interface As {
  today: string;
  now: number;
  untitled: string;
  /** The user's addresses in the calendar, in lowercase: what they said no to isn't shown. */
  me: string[];
}

export type Shown = Fields & {
  due: Due;
  /** Which of its calendar's it is, the same whatever it is called and whenever it is; none where the calendar doesn't say. */
  event?: string;
};

/** When what is `due` then ends, the end of the day where it has no time: by `zone`'s clock, or this device's. */
export const endOf = ({ date, time }: Pick<Due, "date" | "time">, zone: Zone = null) => instant({ ...(time ? { date, time } : { date: addDays(date, 1), time: "00:00" }), zone });

/** The events of `cal`, the first first; more than `MOST`, one more than that. */
export function shown(cal: Calendar, as: As): Shown[] {
  const from = addDays(as.today, -PAST);
  const out: { at: number; event: Shown }[] = [];
  /** `of`, when it would be as one of a series. */
  const add = (i: Item, until: string, of?: Moment) => {
    if (out.length > MOST || i.cancelled || i.declined.some((who) => as.me.includes(who))) return;
    const t = timeOf(i, i.start!.date);
    if (t.end.date >= from && t.start.date <= until) out.push({ at: t.startAt, event: event(i, t, as, of) });
  };
  for (const items of series(cal.items)) {
    const changed = items.filter((i) => i.replaces);
    // A time changed on its own is that, wherever it was moved to; those after it too go as far, where it says so.
    const replaced = new Set(changed.map((i) => stamp(i.replaces!)));
    const onward = changed.filter((i) => i.onward).sort((a, b) => instant(a.replaces!) - instant(b.replaces!));
    for (const i of changed) add(i, addDays(as.today, FAR), i.replaces);
    for (const i of items) {
      if (i.replaces) continue;
      const except = new Set(i.except.map(stamp));
      const repeats = !!i.rule || i.also.length > 0;
      const until = addDays(as.today, repeats ? AHEAD : FAR);
      // One begun long before may still go on, and one be moved into what is shown.
      const longest = Math.max(...[i, ...onward, ...i.also].map(({ length }) => (length ? length.days + Math.ceil(length.ms / 86_400_000) : 0)));
      const moved = Math.max(0, ...onward.map((c) => Math.abs(daysBetween(c.replaces!.date, c.start!.date)) + 1));
      for (const x of times(i, addDays(from, -longest - moved - 1), addDays(until, moved))) {
        const start = x.start!;
        // Some write only the day of one that has a time.
        if ([stamp(start), start.date].some((s) => replaced.has(s) || except.has(s))) continue;
        const by = onward.findLast((c) => instant(c.replaces!) <= instant(start));
        add(by ? { ...by, start: shifted(start, by.replaces!, by.start!, i.start!.zone) } : x, until, repeats ? start : undefined);
      }
    }
  }
  return out.sort((a, b) => a.at - b.at).map(({ event }) => event);
}

/** What of `cal` isn't shown as it is, by title: repeating in a way that can't be worked out here, of which only the first time is, and
 * without a time that can be read. */
export const odd = (cal: Calendar): string[] => [...new Set([...cal.items.flatMap((i) => (i.kind === "event" && i.rule?.unknown ? [i.title] : [])), ...cal.unreadable])];

/** The events of `items` with a start, those of one `UID` together: one that repeats, with its times changed on their own. */
function series(items: Item[]): Item[][] {
  const by = new Map<string, Item[]>();
  items.forEach((i, n) => {
    if (i.kind !== "event" || !i.start) return;
    const uid = i.uid ?? `none ${n}`;
    by.set(uid, [...(by.get(uid) ?? []), i]);
  });
  return [...by.values()];
}

/** `i` at each of its times from day `from` to `until`, once each: its rule's, of one not read here its first alone, and those besides. */
function times(i: Item, from: string, until: string): Item[] {
  const { start, rule, also } = i;
  // On a clock ahead of this one's a time may start a day later.
  const last = addDays(until, 1);
  const by = new Map<string, Item>();
  const put = (x: Item) => void by.set(stamp(x.start!), x);
  if (!rule || rule.unknown) put(i);
  else
    for (const date of starts(rule, start!.date, last)) {
      if (date < from) continue;
      const x = { ...i, start: { ...start!, date } };
      if (rule.untilAt !== undefined && instant(x.start) > rule.untilAt) break;
      put(x);
    }
  for (const { start: m, length } of also) {
    const x = { ...i, start: m.time ? m : { ...start!, date: m.date }, ...(length && { length }) };
    // Of the rule's too, it lasts as long as is said here.
    if (m.date <= last && (length || !by.has(stamp(x.start)))) put(x);
  }
  return [...by.values()];
}

/** What one time of a series is told by: when it starts, or its day where it has no time. */
const stamp = (m: Moment) => (m.time ? String(instant(m)) : m.date);

function event(i: Item, t: Time, as: As, of?: Moment): Shown {
  const end = endOf(t.end);
  const over = end <= as.now;
  const span = !!i.length;
  // One at an instant is of the first time alone.
  const r = over ? null : reminders(i.rule || i.also.length ? i.alarms.filter((a) => !("at" in a)) : i.alarms, t, span, false, as.today);
  const due: Due = {
    date: t.end.date,
    ...(t.end.time && { time: t.end.time }),
    ...(r?.due.length && { reminders: r.due }),
    ...(span && { from: { date: t.start.date, ...(t.start.time && { time: t.start.time }), ...(r?.from.length && { reminders: r.from }) } }),
  };
  return {
    ...words(i, as.untitled),
    ...(i.uid && { event: of ? `${i.uid} ${stamp(of)}` : i.uid }),
    due,
    ...(r?.at.length && { remind_at: r.at }),
    ...(over && { done: true, done_at: end }),
  };
}
