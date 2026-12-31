// Reading an .ics file (RFC 5545): its events and to-dos, their times on the clock the file writes them by, and how
// they repeat; and those times on this device's clock.

/** A day, `YYYY-MM-DD`, and maybe a time of day, `HH:MM`, as NextTodo writes due dates. */
export interface When {
  date: string;
  time?: string;
}

/** Whose clock a time is on: how far one is ahead of UTC at an instant; `null` for a floating one, on this device's. */
export type Zone = ((t: number) => number) | null;

/** A time as the file writes it, on its zone's clock. */
export interface Moment extends When {
  zone: Zone;
}

/** How one repeats, `RRULE`: days are 1 Monday to 7 Sunday, `n` the first, second… (`-1` the last) in the month, 0 every. */
export interface Rule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  /** The last day a time may start on, on the first time's clock; with a time of day, the last instant too. */
  until?: string;
  untilAt?: number;
  count?: number;
  byDay: { n: number; day: number }[];
  byMonthDay: number[];
  byMonth: number[];
  bySetPos: number[];
  /** The day its weeks start on, `WKST`. */
  weekStart: number;
  /** Whether it has parts read here not followed (hourly, `BYWEEKNO`, `BYHOUR`…): its times can't be worked out. */
  unknown: boolean;
}

/** A reminder, `VALARM`: at an instant, or so many minutes after (before, below 0) the start or the end. */
export type Alarm = { at: number } | { minutes: number; fromEnd: boolean };

export interface Item {
  kind: "event" | "todo";
  uid?: string;
  /** Which time of a repeating one this changes on its own, as written, and when that is. */
  recurrenceId?: string;
  replaces?: Moment;
  /** Whether it changes all the times after that one too, `RANGE=THISANDFUTURE`. */
  onward: boolean;
  title: string;
  description: string;
  location: string;
  /** An event's start, a to-do's due. */
  start?: Moment;
  /** How long an event lasts: days on its own clock, as a `DURATION` writes them, then milliseconds; an all-day one's
   * days after its first. None for one a day long or a moment. */
  length?: Length;
  /** A to-do's: whether done, and when if it says. */
  done: boolean;
  doneAt?: number;
  rule?: Rule;
  /** Its times left out, `EXDATE`, and those besides its rule's, `RDATE`, some lasting as long as they say themselves. */
  except: Moment[];
  also: { start: Moment; length?: Length }[];
  alarms: Alarm[];
  /** Called off, `STATUS:CANCELLED`. */
  cancelled: boolean;
  /** Who of those invited said no, by their addresses in lowercase. */
  declined: string[];
  /** Where to join it, or read more. */
  url: string;
}

export interface Length {
  days: number;
  ms: number;
  /** Whether `ms` is on the clock's face, from one floating time to another, which this device's summer time doesn't
   * lengthen or shorten; else exact. */
  byClock?: boolean;
}

/** `#rrggbb`. */
export type Color = `#${string}`;

export interface Calendar {
  name?: string;
  color?: Color;
  items: Item[];
  /** Events without a start that can be read, by title. */
  unreadable: string[];
}

interface Line {
  name: string;
  params: Map<string, string>;
  value: string;
}

interface Component {
  type: string;
  props: Line[];
  children: Component[];
}

export function readCalendar(text: string): Calendar {
  const root = tree(lines(text));
  const cals = root.children.filter((c) => c.type === "VCALENDAR");
  const cal: Calendar = { items: [], unreadable: [] };
  for (const c of cals) {
    cal.name ??= value(c, "X-WR-CALNAME") || value(c, "NAME") || undefined;
    cal.color ??= colorOf(value(c, "X-APPLE-CALENDAR-COLOR") || value(c, "COLOR"));
    const zones = zonesOf(c);
    for (const x of c.children) {
      if (x.type !== "VEVENT" && x.type !== "VTODO") continue;
      const item = readItem(x, zones);
      if (item) cal.items.push(item);
      else cal.unreadable.push(value(x, "SUMMARY"));
    }
  }
  return cal;
}

/** `s`, a calendar's colour, as `#rrggbb`: how opaque it is may come after; none of one given by a name. */
export const colorOf = (s: string) => /^#[\da-f]{6}/i.exec(s.trim())?.[0].toLowerCase() as Color | undefined;

function lines(text: string): Line[] {
  const unfolded: string[] = [];
  for (const l of text.replace(/\r\n?/g, "\n").split("\n")) {
    if ((l[0] === " " || l[0] === "\t") && unfolded.length) unfolded[unfolded.length - 1] += l.slice(1);
    else if (l) unfolded.push(l);
  }
  return unfolded.flatMap((l) => contentLine(l) ?? []);
}

/** `NAME;PARAM=a,"b;c":value`; `null` for a line that isn't one. */
function contentLine(l: string): Line | null {
  const nameEnd = l.search(/[;:]/);
  if (nameEnd <= 0) return null;
  const params = new Map<string, string>();
  let i = nameEnd;
  while (l[i] === ";") {
    const eq = l.indexOf("=", i);
    if (eq < 0) return null;
    const key = l.slice(i + 1, eq).toUpperCase();
    let v = "";
    i = eq + 1;
    for (;;) {
      if (l[i] === '"') {
        const close = l.indexOf('"', i + 1);
        if (close < 0) return null;
        v += l.slice(i + 1, close);
        i = close + 1;
      } else {
        const plain = /^[^";:,]*/.exec(l.slice(i))![0];
        v += plain;
        i += plain.length;
      }
      if (l[i] !== ",") break;
      v += ",";
      i++;
    }
    params.set(key, v);
  }
  return l[i] === ":" ? { name: l.slice(0, nameEnd).toUpperCase(), params, value: l.slice(i + 1) } : null;
}

function tree(ls: Line[]): Component {
  const root: Component = { type: "", props: [], children: [] };
  const open = [root];
  for (const l of ls) {
    const top = open[open.length - 1];
    if (l.name === "BEGIN") {
      const c: Component = { type: l.value.trim().toUpperCase(), props: [], children: [] };
      top.children.push(c);
      open.push(c);
    } else if (l.name === "END") {
      if (open.length > 1) open.pop();
    } else top.props.push(l);
  }
  return root;
}

const prop = (c: Component, name: string) => c.props.find((p) => p.name === name);
const value = (c: Component, name: string) => unescape(prop(c, name)?.value ?? "").trim();
const unescape = (v: string) => v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

/** The zones the file defines itself, by `TZID`: for names this device doesn't know, as Outlook's “Eastern Standard Time”. */
type Zones = Map<string, Zone>;

function zonesOf(cal: Component): Zones {
  const zones: Zones = new Map();
  for (const z of cal.children) {
    if (z.type !== "VTIMEZONE") continue;
    const id = value(z, "TZID");
    const clocks = z.children.flatMap((c) => clockOf(c) ?? []);
    if (id && clocks.length) zones.set(id, turning(clocks));
  }
  return zones;
}

/** A zone's standard or its summer time: how far ahead of UTC it is, and was till it first came on; and the instants it comes on, up to
 * the end of year `y`. */
interface Clock {
  offset: number;
  before: number;
  first: number;
  turns(y: number): number[];
}

function clockOf(c: Component): Clock | null {
  const offsetOf = (name: string) => {
    const m = /^([+-])(\d{2})(\d{2})/.exec(value(c, name));
    return m && (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000;
  };
  const offset = offsetOf("TZOFFSETTO");
  if (offset === null) return null;
  const start = when(prop(c, "DTSTART"), new Map());
  if (!start) return { offset, before: offset, first: -Infinity, turns: () => [] };
  // On the clock that goes until then.
  const before = offsetOf("TZOFFSETFROM") ?? offset;
  const first = { ...start, zone: () => before };
  const rule = prop(c, "RRULE") && readRule(prop(c, "RRULE")!.value, first);
  const besides = moments(c, "RDATE", new Map()).map((m) => m.date);
  const turns = (y: number) => [...(rule && !rule.unknown ? starts(rule, first.date, `${y}-12-31`) : [first.date]), ...besides].filter((d) => d <= `${y}-12-31`).map((date) => instant({ ...first, date }));
  return { offset, before, first: instant(first), turns };
}

/** The zone on whichever of `clocks` came on last; before any did, on the one that went until then. */
function turning(clocks: Clock[]): Zone {
  const earliest = clocks.reduce((a, b) => (b.first < a.first ? b : a));
  const years = new Map<number, { at: number; offset: number }[]>();
  const turns = (y: number) => {
    if (!years.has(y)) years.set(y, clocks.flatMap((c) => c.turns(y).map((at) => ({ at, offset: c.offset }))).sort((a, b) => a.at - b.at));
    return years.get(y)!;
  };
  return (t) => turns(new Date(t + DAY).getUTCFullYear()).findLast((x) => x.at <= t)?.offset ?? earliest.before;
}

function readItem(c: Component, zones: Zones): Item | null {
  const event = c.type === "VEVENT";
  const recurrence = prop(c, "RECURRENCE-ID");
  // One time called off may be told by that time alone.
  const start = when(prop(c, event ? "DTSTART" : "DUE") ?? (event ? recurrence : undefined), zones);
  if (event && !start) return null;
  const status = value(c, "STATUS").toUpperCase();
  const completed = when(prop(c, "COMPLETED"), zones);
  const ruleLine = prop(c, "RRULE");
  const recurrenceId = recurrence?.value.trim();
  const replaces = when(recurrence, zones);
  const length = event && start ? lengthOf(c, start, zones) : undefined;
  return {
    kind: event ? "event" : "todo",
    uid: value(c, "UID") || undefined,
    ...(recurrenceId && { recurrenceId }),
    ...(replaces && { replaces }),
    onward: recurrence?.params.get("RANGE")?.toUpperCase() === "THISANDFUTURE",
    title: value(c, "SUMMARY"),
    description: value(c, "DESCRIPTION"),
    location: value(c, "LOCATION"),
    start: start ?? undefined,
    ...(length && { length }),
    done: !event && (status === "COMPLETED" || !!completed),
    ...(completed && { doneAt: instant(completed) }),
    rule: ruleLine && start ? readRule(ruleLine.value, start) : undefined,
    except: moments(c, "EXDATE", zones),
    also: periods(c, zones),
    alarms: c.children.filter((a) => a.type === "VALARM").flatMap((a) => alarm(a, zones) ?? []),
    cancelled: status === "CANCELLED",
    declined: c.props.filter((p) => p.name === "ATTENDEE" && p.params.get("PARTSTAT")?.toUpperCase() === "DECLINED").map((p) => p.value.trim().toLowerCase().replace(/^mailto:/, "")),
    url: value(c, "URL"),
  };
}

/** Those of lines `name`, several in one maybe, each written as its line says. */
const each = (c: Component, name: string) => c.props.filter((p) => p.name === name).flatMap((p) => p.value.split(",").map((value) => ({ ...p, value })));
const moments = (c: Component, name: string, zones: Zones) => each(c, name).flatMap((l) => when(l, zones) ?? []);

/** `RDATE`, from when to when some, or how long. */
const periods = (c: Component, zones: Zones) =>
  each(c, "RDATE").flatMap((l) => {
    const [from, to] = l.value.split("/");
    const start = when({ ...l, value: from }, zones);
    const length = start && to ? lasting(start, when({ ...l, value: to }, zones), durationOf(to.trim())) : undefined;
    return start ? { start, ...(length && { length }) } : [];
  });

const lengthOf = (c: Component, start: Moment, zones: Zones) => lasting(start, when(prop(c, "DTEND"), zones), durationOf(value(c, "DURATION")));

function lasting(start: Moment, end: Moment | null, duration: Length | null): Length | undefined {
  if (!start.time) {
    const days = end && !end.time ? daysBetween(start.date, end.date) - 1 : duration ? Math.ceil(duration.days + duration.ms / DAY) - 1 : 0;
    return days > 0 ? { days, ms: 0 } : undefined;
  }
  // From one floating time to another by their clock, as this device's changes for summer time; else exactly.
  const length = end?.time ? (!end.zone && !start.zone ? { days: 0, ms: wall(end) - wall(start), byClock: true } : { days: 0, ms: instant(end) - instant(start) }) : duration;
  return length && (length.days > 0 || length.ms > 0) ? length : undefined;
}

/** When a time ends that starts at `m` and lasts `length`: its days on its own clock, then its milliseconds. */
export function ending(m: Moment, length: Length): number {
  const later = { ...m, date: addDays(m.date, length.days) };
  if (!length.byClock) return instant(later) + length.ms;
  const d = new Date(wall(later) + length.ms);
  return instant({ date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`, zone: null });
}

/** A time as written, read as if in UTC: to count by its own clock. */
const wall = (m: When) => {
  const [y, mo, d] = m.date.split("-").map(Number);
  const [h, mi] = (m.time ?? "00:00").split(":").map(Number);
  return Date.UTC(y, mo - 1, d, h, mi);
};

function alarm(a: Component, zones: Zones): Alarm | null {
  const trigger = prop(a, "TRIGGER");
  if (!trigger) return null;
  if (trigger.params.get("VALUE") === "DATE-TIME" || DATE_TIME.test(trigger.value.trim())) {
    const at = when(trigger, zones);
    return at?.time ? { at: instant(at) } : null;
  }
  const duration = durationOf(trigger.value.trim());
  return duration && { minutes: duration.days * 1440 + duration.ms / 60_000, fromEnd: trigger.params.get("RELATED")?.toUpperCase() === "END" };
}

const DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const KNOWN = new Set(["FREQ", "INTERVAL", "UNTIL", "COUNT", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"]);

/** The rule of one starting at `start`, whose clock its `UNTIL` goes by when it has no zone of its own. */
function readRule(v: string, start: Moment): Rule {
  const parts = new Map(v.split(";").map((p) => p.split("=") as [string, string | undefined]).map(([k, x]) => [k.trim().toUpperCase(), (x ?? "").trim().toUpperCase()]));
  const freq = parts.get("FREQ");
  const numbers = (k: string) => (parts.get(k) ? [...new Set(parts.get(k)!.split(",").map(Number))] : []);
  const byDay = (parts.get("BYDAY") ? parts.get("BYDAY")!.split(",") : []).map((d) => {
    const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(d);
    return { n: m?.[1] ? Number(m[1]) : 0, day: m ? DAYS.indexOf(m[2]) + 1 : 0 };
  });
  const until = parts.get("UNTIL") ? when({ name: "UNTIL", params: new Map(), value: parts.get("UNTIL")! }, new Map()) : null;
  const untilAt = until?.time && start.time ? instant(until.zone ? until : { ...until, zone: start.zone }) : undefined;
  const weekStart = parts.get("WKST") ? DAYS.indexOf(parts.get("WKST")!) + 1 : 1;
  const rule: Rule = {
    freq: freq === "DAILY" || freq === "WEEKLY" || freq === "MONTHLY" || freq === "YEARLY" ? freq : "DAILY",
    interval: Number(parts.get("INTERVAL") || 1),
    ...(until && { until: untilAt === undefined ? until.date : wallIn(start.zone, untilAt).date }),
    ...(untilAt !== undefined && { untilAt }),
    ...(parts.get("COUNT") && { count: Number(parts.get("COUNT")) }),
    byDay,
    byMonthDay: numbers("BYMONTHDAY"),
    byMonth: numbers("BYMONTH"),
    bySetPos: numbers("BYSETPOS"),
    weekStart,
    unknown: false,
  };
  const nths = byDay.some((d) => d.n !== 0);
  rule.unknown =
    rule.freq !== freq ||
    [...parts.keys()].some((k) => !KNOWN.has(k)) ||
    weekStart < 1 ||
    !(Number.isInteger(rule.interval) && rule.interval >= 1) ||
    (rule.count !== undefined && !(Number.isInteger(rule.count) && rule.count >= 1)) ||
    byDay.some((d) => d.day < 1 || !Number.isInteger(d.n)) ||
    [...rule.byMonthDay, ...rule.byMonth, ...rule.bySetPos].some((n) => !Number.isInteger(n) || n === 0) ||
    rule.byMonthDay.some((n) => Math.abs(n) > 31) ||
    rule.byMonth.some((n) => n < 1 || n > 12) ||
    // The nth weekday only of a month: of a year it is rare.
    (nths && (rule.freq === "DAILY" || rule.freq === "WEEKLY" || (rule.freq === "YEARLY" && !rule.byMonth.length)));
  return rule;
}

const DATE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i;
const UTC: Zone = () => 0;

/** A `DATE` or `DATE-TIME` as written: UTC, in a zone this device knows (`Asia/Shanghai`), in one only the file defines,
 * or floating. */
function when(l: Line | undefined, zones: Zones): Moment | null {
  const v = l?.value.trim() ?? "";
  const d = DATE.exec(v);
  if (d) return { date: `${d[1]}-${d[2]}-${d[3]}`, zone: null };
  const t = DATE_TIME.exec(v);
  if (!t) return null;
  const tzid = l!.params.get("TZID");
  const known = tzid ? formatter(tzid) : null;
  const zone: Zone = t[7] ? UTC : known ? (x) => offsetIn(known, x) : ((tzid && zones.get(tzid)) || null);
  return { date: `${t[1]}-${t[2]}-${t[3]}`, time: `${t[4]}:${t[5]}`, zone };
}

const DAY = 86_400_000;

/** When it is, as an instant. A time a zone skips, as clocks go forward, is read by the offset before; one it has twice,
 * as they go back, is the first (RFC 5545, 3.3.5). Floating ones and all-day ones' starts are on this device's clock. */
export function instant(m: Moment): number {
  const [y, mo, d] = m.date.split("-").map(Number);
  const [h, mi] = (m.time ?? "00:00").split(":").map(Number);
  if (!m.zone || !m.time) return new Date(y, mo - 1, d, h, mi).getTime();
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const [before, after] = [m.zone(wall - DAY), m.zone(wall + DAY)];
  if (before === after) return wall - before;
  const zone = m.zone;
  return [wall - before, wall - after].filter((t) => zone(t) === wall - t).sort((a, b) => a - b)[0] ?? wall - before;
}

/** `m` moved as far as from `from` to `to`, by zone `zone`'s clock; on `to`'s day and hour where one of them has no time of day. */
export function shifted(m: Moment, from: Moment, to: Moment, zone: Zone): Moment {
  const [a, b, x] = [from, to, m].map((o): Moment => (o.time ? { ...wallIn(zone, instant(o)), zone } : o));
  if (!a.time || !b.time || !x.time) return { ...to, date: addDays(x.date, daysBetween(a.date, to.time ? to.date : b.date)) };
  const d = new Date(wall(x) + wall(b) - wall(a));
  return { date: iso(d), time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`, zone };
}

/** Instant `t` on zone `zone`'s clock. */
function wallIn(zone: Zone, t: number): When {
  if (!zone) return at(t);
  const d = new Date(t + zone(t));
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();

/** For a zone this device knows, as `Asia/Shanghai`. */
function formatter(zone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(zone)) {
    let f: Intl.DateTimeFormat | null = null;
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
    }
    formatters.set(zone, f);
  }
  return formatters.get(zone)!;
}

/** The zone called `name`; this device's own for none, or one it doesn't know. */
export function zoneNamed(name?: string): Zone {
  const known = name ? formatter(name) : null;
  return known && ((t) => offsetIn(known, t));
}

/** How far the zone's clock is ahead of UTC at instant `t`. */
function offsetIn(f: Intl.DateTimeFormat, t: number): number {
  const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Instant `t` on this device's clock. */
export function at(t: number): Required<When> {
  const d = new Date(t);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

/** A day's start on this device's clock. */
export const midnight = (date: string) => instant({ date, zone: null });

/** `-P1DT2H30M` and the like: its weeks and days, which go by the calendar, and the rest in whole minutes; `null` for none. */
function durationOf(v: string): Length | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v);
  if (!m || v.length <= 2) return null;
  const [w, d, h, mi, s] = m.slice(2).map((x) => Number(x ?? 0));
  const sign = m[1] === "-" ? -1 : 1;
  return { days: sign * (w * 7 + d), ms: sign * (h * 60 + mi + Math.floor(s / 60)) * 60_000 };
}

const utc = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export const addDays = (date: string, n: number) => {
  const d = utc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
export const daysBetween = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000);
/** 1 Monday to 7 Sunday. */
export const weekday = (date: string) => ((utc(date).getUTCDay() + 6) % 7) + 1;

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The days the times of `rule` start on, from `first`, the first one's, in order, up to its end and at most to
 * `horizon`: some never come, as the 31st of every February. */
export function* starts(rule: Rule, first: string, horizon: string): Generator<string> {
  const [fy, fm, fd] = first.split("-").map(Number);
  const end = rule.until && rule.until < horizon ? rule.until : horizon;
  let n = 0;
  for (let k = 0; ; k++) {
    const step = k * rule.interval;
    let days: string[];
    if (rule.freq === "DAILY") {
      const d = addDays(first, step);
      if (d > end) return;
      days = fits(rule, d) ? [d] : [];
    } else if (rule.freq === "WEEKLY") {
      // From the day its weeks start on.
      const from = (d: number) => (d - rule.weekStart + 7) % 7;
      const weekFrom = addDays(first, -from(weekday(first)) + 7 * step);
      if (weekFrom > end) return;
      const wanted = rule.byDay.length ? rule.byDay.map((d) => d.day) : [weekday(first)];
      days = [...new Set(wanted.map(from))]
        .sort((a, b) => a - b)
        .map((i) => addDays(weekFrom, i))
        .filter((x) => !rule.byMonth.length || rule.byMonth.includes(Number(x.slice(5, 7))));
    } else if (rule.freq === "MONTHLY") {
      const y = fy + Math.floor((fm - 1 + step) / 12);
      const m = ((fm - 1 + step) % 12) + 1;
      if (`${y}-${pad(m)}-01` > end) return;
      days = !rule.byMonth.length || rule.byMonth.includes(m) ? inMonth(rule, y, m, fd) : [];
    } else {
      const y = fy + step;
      if (`${y}-01-01` > end) return;
      const months = rule.byMonth.length ? rule.byMonth : rule.byDay.length || rule.byMonthDay.length ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [fm];
      days = [...new Set(months)].sort((a, b) => a - b).flatMap((m) => inMonth(rule, y, m, fd));
    }
    if (rule.bySetPos.length) days = [...new Set(rule.bySetPos.flatMap((p) => days[p > 0 ? p - 1 : days.length + p] ?? []))].sort();
    for (const d of days) {
      if (d < first) continue;
      if (rule.until && d > rule.until) return;
      yield d;
      if (rule.count && ++n >= rule.count) return;
    }
  }
}

/** A daily one's day `date` kept by its other parts. */
const fits = (rule: Rule, date: string) =>
  (!rule.byMonth.length || rule.byMonth.includes(Number(date.slice(5, 7)))) &&
  (!rule.byMonthDay.length || rule.byMonthDay.some((n) => Number(date.slice(8)) === (n > 0 ? n : daysIn(Number(date.slice(0, 4)), Number(date.slice(5, 7))) + 1 + n))) &&
  (!rule.byDay.length || rule.byDay.some((d) => d.day === weekday(date)));

/** The days of month `m` of year `y` the rule picks, in order; `day`, the first time's, when it picks none itself. */
function inMonth(rule: Rule, y: number, m: number, day: number): string[] {
  const length = daysIn(y, m);
  const all = Array.from({ length }, (_, i) => i + 1);
  const date = (d: number) => `${y}-${pad(m)}-${pad(d)}`;
  let picked = rule.byMonthDay.length ? all.filter((d) => rule.byMonthDay.some((n) => d === (n > 0 ? n : length + 1 + n))) : null;
  if (rule.byDay.length) {
    const byDay = all.filter((d) =>
      rule.byDay.some((b) => {
        if (weekday(date(d)) !== b.day) return false;
        if (b.n === 0) return true;
        return b.n > 0 ? Math.ceil(d / 7) === b.n : Math.ceil((length - d + 1) / 7) === -b.n;
      }),
    );
    picked = picked ? picked.filter((d) => byDay.includes(d)) : byDay;
  }
  return (picked ?? (day <= length ? [day] : [])).map(date);
}
