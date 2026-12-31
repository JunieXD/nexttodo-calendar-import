// What a calendar subscribed to comes to, with this device's clock in Asia/Shanghai (package.json's `test`), as of 2026-12-21 at noon.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginOp, Task } from "@nexttodo/plugin";
import { changes } from "../src/changes.ts";
import { type Shown, MOST, odd, shown } from "../src/events.ts";
import { readCalendar } from "../src/ics.ts";

const NOW = new Date(2026, 11, 21, 12).getTime();
const as = { today: "2026-12-21", now: NOW, untitled: "（无标题）", me: ["me@example.com"] };
const ics = (...parts: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...parts, "END:VCALENDAR"].join("\r\n");
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const events = (...parts: string[]) => shown(readCalendar(ics(...parts)), as);
const said = (all: Shown[]) => all.map(({ title, due, done }) => `${title} ${due.from ? `${due.from.date} ${due.from.time ?? ""}–` : ""}${due.date} ${due.time ?? ""}${done ? " ✓" : ""}`);

const STANDUP = ["UID:s", "DTSTART;TZID=Asia/Shanghai:20261207T093000", "DTEND;TZID=Asia/Shanghai:20261207T094500", "RRULE:FREQ=WEEKLY;UNTIL=20270118T013000Z", "SUMMARY:站会"];

test("each time of what repeats is an event, those left out, moved and called off as the calendar has them", () => {
  assert.deepEqual(
    said(
      events(
        event(...STANDUP, "EXDATE;TZID=Asia/Shanghai:20261228T093000"),
        event("UID:s", "RECURRENCE-ID;TZID=Asia/Shanghai:20270104T093000", "DTSTART;TZID=Asia/Shanghai:20270105T140000", "DTEND;TZID=Asia/Shanghai:20270105T143000", "SUMMARY:站会改期"),
        event("UID:s", "RECURRENCE-ID;TZID=Asia/Shanghai:20270111T093000", "STATUS:CANCELLED", "SUMMARY:站会"),
      ),
    ),
    [
      "站会 2026-12-07 09:30–2026-12-07 09:45 ✓",
      "站会 2026-12-14 09:30–2026-12-14 09:45 ✓",
      "站会 2026-12-21 09:30–2026-12-21 09:45 ✓",
      "站会改期 2027-01-05 14:00–2027-01-05 14:30",
      "站会 2027-01-18 09:30–2027-01-18 09:45",
    ],
  );
});

test("a time left out by its day alone, days besides the rule's, and one time of a series the calendar doesn't have", () => {
  assert.deepEqual(
    said(
      events(
        event("UID:a", "DTSTART;VALUE=DATE:20261222", "RRULE:FREQ=DAILY;COUNT=3", "EXDATE;VALUE=DATE:20261223", "RDATE;VALUE=DATE:20261230", "SUMMARY:值日"),
        event("UID:b", "RECURRENCE-ID:20261225T060000Z", "DTSTART:20261225T070000Z", "SUMMARY:只请了这一次"),
      ),
    ),
    ["值日 2026-12-22 ", "值日 2026-12-24 ", "只请了这一次 2026-12-25 15:00", "值日 2026-12-30 "],
  );
});

test("a month back, two ahead of what repeats and a year of what doesn't; not what was said no to, nor to-dos", () => {
  const all = said(
    events(
      event("UID:old", "DTSTART;VALUE=DATE:20261120", "SUMMARY:太早"),
      event("UID:back", "DTSTART;VALUE=DATE:20261122", "SUMMARY:上个月"),
      event("UID:trip", "DTSTART;VALUE=DATE:20270601", "DTEND;VALUE=DATE:20270604", "SUMMARY:出差"),
      event("UID:far", "DTSTART;VALUE=DATE:20280101", "SUMMARY:太远"),
      event("UID:m", "DTSTART;VALUE=DATE:20260115", "RRULE:FREQ=MONTHLY", "SUMMARY:还房贷"),
      event("UID:no", "DTSTART;VALUE=DATE:20261225", "ATTENDEE;PARTSTAT=DECLINED:mailto:Me@example.com", "SUMMARY:不去"),
      event("UID:other", "DTSTART;VALUE=DATE:20261226", "ATTENDEE;PARTSTAT=DECLINED:mailto:you@example.com", "SUMMARY:照常"),
      ["BEGIN:VTODO", "UID:t", "DUE;VALUE=DATE:20261224", "SUMMARY:待办", "END:VTODO"].join("\r\n"),
    ),
  );
  assert.deepEqual(all, ["上个月 2026-11-22  ✓", "还房贷 2026-12-15  ✓", "照常 2026-12-26 ", "还房贷 2027-01-15 ", "还房贷 2027-02-15 ", "出差 2027-06-01 –2027-06-03 "]);
});

test("times besides the rule's are at their own hour, as long as they say, once each, and after its end too", () => {
  const all = events(
    event(
      "UID:x",
      "DTSTART:20261222T010000Z",
      "DTEND:20261222T020000Z",
      "RRULE:FREQ=DAILY;UNTIL=20261223T000000Z",
      "RDATE:20261222T010000Z,20261224T060000Z",
      "RDATE;VALUE=PERIOD:20261225T010000Z/PT3H,20261226T010000Z/20261226T013000Z",
      "RDATE;VALUE=PERIOD:20261222T010000Z/PT2H",
      "EXDATE:20261226T010000Z",
      "SUMMARY:巡检",
    ),
  );
  assert.deepEqual(said(all), ["巡检 2026-12-22 09:00–2026-12-22 11:00", "巡检 2026-12-24 14:00–2026-12-24 15:00", "巡检 2026-12-25 09:00–2026-12-25 12:00"]);
});

test("one changed with those after it takes them along, but those changed on their own", () => {
  const daily = event("UID:x", "DTSTART;TZID=Asia/Shanghai:20261222T230000", "DTEND;TZID=Asia/Shanghai:20261222T233000", "RRULE:FREQ=DAILY;COUNT=5", "SUMMARY:日报");
  const later = event("UID:x", "RECURRENCE-ID;RANGE=THISANDFUTURE:20261223T150000Z", "DTSTART:20261223T160000Z", "DTEND:20261223T170000Z", "SUMMARY:日报（改）");
  const own = event("UID:x", "RECURRENCE-ID:20261225T150000Z", "DTSTART:20261225T010000Z", "SUMMARY:日报（早）");
  assert.deepEqual(said(events(daily, later, own)), [
    "日报 2026-12-22 23:00–2026-12-22 23:30",
    "日报（改） 2026-12-24 00:00–2026-12-24 01:00",
    "日报（改） 2026-12-25 00:00–2026-12-25 01:00",
    "日报（早） 2026-12-25 09:00",
    "日报（改） 2026-12-27 00:00–2026-12-27 01:00",
  ]);
});

test("moved with those after it, each goes as far as the one it says, to the end of what is shown", () => {
  const daily = event("UID:x", "DTSTART:20261222T010000Z", "DTEND:20261222T020000Z", "RRULE:FREQ=DAILY", "RDATE:20261224T060000Z", "SUMMARY:巡检");
  const all = events(daily, event("UID:x", "RECURRENCE-ID;RANGE=THISANDFUTURE:20261224T010000Z", "DTSTART:20261221T020000Z", "DTEND:20261221T030000Z", "SUMMARY:巡检"));
  assert.deepEqual(said(all).slice(0, 5), ["巡检 2026-12-21 10:00–2026-12-21 11:00 ✓", "巡检 2026-12-21 15:00–2026-12-21 16:00", "巡检 2026-12-22 09:00–2026-12-22 10:00", "巡检 2026-12-22 10:00–2026-12-22 11:00", "巡检 2026-12-23 09:00–2026-12-23 10:00"]);
  assert.equal(all.at(-1)!.due.date, "2027-02-19");
  const whole = event("UID:y", "DTSTART;VALUE=DATE:20261222", "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:值日");
  const timed = event("UID:y", "RECURRENCE-ID;VALUE=DATE;RANGE=THISANDFUTURE:20261223", "DTSTART;TZID=Asia/Shanghai:20261224T080000", "SUMMARY:值日");
  assert.deepEqual(said(events(whole, timed)), ["值日 2026-12-22 ", "值日 2026-12-24 08:00", "值日 2026-12-25 08:00"]);
});

test("what goes on for months is shown while it does, one of every year too", () => {
  const term = event("UID:t", "DTSTART;VALUE=DATE:20250901", "DTEND;VALUE=DATE:20260101", "RRULE:FREQ=YEARLY", "SUMMARY:学期");
  assert.deepEqual(said(events(term)), ["学期 2026-09-01 –2026-12-31 "]);
});

test("a zone the file defines itself turns to summer time and back", () => {
  const clock = (name: string, from: string, to: string, month: number, n: number) =>
    [`BEGIN:${name}`, "DTSTART:16010101T020000", `TZOFFSETFROM:${from}`, `TZOFFSETTO:${to}`, `RRULE:FREQ=YEARLY;BYDAY=${n}SU;BYMONTH=${month}`, `END:${name}`].join("\r\n");
  const zone = ["BEGIN:VTIMEZONE", "TZID:Eastern Standard Time", clock("STANDARD", "-0400", "-0500", 11, 1), clock("DAYLIGHT", "-0500", "-0400", 3, 2), "END:VTIMEZONE"].join("\r\n");
  const at = (day: string) => event(`UID:${day}`, `DTSTART;TZID=Eastern Standard Time:${day}T090000`, "SUMMARY:例会");
  assert.deepEqual(said(events(zone, at("20270115"), at("20270313"), at("20270315"), at("20270701"), at("20271108"))), [
    "例会 2027-01-15 22:00",
    "例会 2027-03-13 22:00",
    "例会 2027-03-15 21:00",
    "例会 2027-07-01 21:00",
    "例会 2027-11-08 22:00",
  ]);
  // Told from its last turn on alone: before it, as it was till then.
  const late = ["BEGIN:VTIMEZONE", "TZID:Eastern Standard Time", "BEGIN:STANDARD", "DTSTART:20270207T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "END:STANDARD", "END:VTIMEZONE"].join("\r\n");
  assert.deepEqual(said(events(late, at("20270115"), at("20270215"))), ["例会 2027-01-15 21:00", "例会 2027-02-15 22:00"]);
});

test("what can't be shown as it is is told by its title; a file of a few lines for any number of events stops short", () => {
  const hourly = event("UID:h", "DTSTART:20261222T010000Z", "RRULE:FREQ=HOURLY;COUNT=3", "SUMMARY:测温");
  const none = event("UID:n", "DTSTART:tomorrow", "SUMMARY:不知何时");
  assert.deepEqual(odd(readCalendar(ics(hourly, none, event("UID:a", "DTSTART;VALUE=DATE:20261224", "SUMMARY:聚餐")))), ["测温", "不知何时"]);
  assert.equal(events(event("UID:s", "DTSTART:20261222T010000Z", `RRULE:FREQ=DAILY;BYSETPOS=${Array(1000).fill(1).join()}`, "SUMMARY:日报")).length, 60);
  const many = Array.from({ length: 100 }, (_, n) => event(`UID:${n}`, "DTSTART:20261222T010000Z", "RRULE:FREQ=DAILY", "SUMMARY:日报"));
  assert.equal(events(...many).length, MOST + 1);
});

let made = 0;
const id = () => `task-${++made}`;
/** The tasks there are once `ops` are made on `there`, as NextTodo has them. */
function after(there: Task[], ops: PluginOp[]): Task[] {
  const tasks = new Map(there.map((t) => [t.id, t]));
  for (const op of ops) {
    if (op.op === "task.delete") tasks.delete(op.id);
    else if (op.op === "task.create" || op.op === "task.update") {
      const { op: _, done, done_at, ...fields } = op;
      const was = tasks.get(op.id) ?? { description: "", done_at: null };
      tasks.set(op.id, { ...was, ...fields, done_at: done === undefined ? was.done_at : done ? (done_at ?? NOW) : null } as Task);
    } else assert.fail(op.op);
  }
  return [...tasks.values()];
}
const bring = (there: Task[], wanted: Shown[]) => changes(wanted, there, "folder", id).ops;
const summary = (ops: PluginOp[]) => ops.map((o) => `${o.op.slice(5)} ${"title" in o ? o.title : "id" in o ? o.id : ""}`);

test("brought in again, nothing changes; what moved is the same task, what is new or gone another", () => {
  const review = (start: string, ...more: string[]) => event("UID:r", `DTSTART:${start}`, "DURATION:PT1H", "SUMMARY:评审", "BEGIN:VALARM", "TRIGGER:-PT10M", "END:VALARM", "BEGIN:VALARM", "TRIGGER:-PT1H", "END:VALARM", ...more);
  const dinner = event("UID:d", "DTSTART;VALUE=DATE:20261224", "SUMMARY:聚餐");
  const first = after([], bring([], events(review("20261222T060000Z"), dinner)));
  assert.equal(first.length, 2);
  assert.deepEqual(bring(first, events(review("20261222T060000Z"), dinner)), []);
  const moved = bring(first, events(review("20261223T060000Z", "LOCATION:三楼"), event("UID:n", "DTSTART;VALUE=DATE:20261225", "SUMMARY:看牙")));
  const [r, d] = first.map((t) => t.id);
  assert.deepEqual(summary(moved), [`update ${r}`, "create 看牙", `delete ${d}`]);
  const [op] = moved;
  assert.ok(op.op === "task.update");
  assert.deepEqual([op.description, op.due?.date, op.due?.from?.time, op.done], ["三楼", "2026-12-23", "14:00", undefined]);
});

test("what is over ends as it did, its reminders let be; put off after that, it is on again", () => {
  const at = (start: string) => events(event("UID:o", `DTSTART:${start}`, "DURATION:PT1H", "SUMMARY:面谈", "BEGIN:VALARM", "TRIGGER:-PT10M", "END:VALARM"));
  const ahead = after([], bring([], at("20261221T050000Z")));
  assert.equal(ahead[0].done_at, null);
  const over = after(ahead, bring(ahead, at("20261221T010000Z")));
  assert.equal(over[0].done_at, Date.UTC(2026, 11, 21, 2));
  assert.deepEqual(bring(over, at("20261221T010000Z")), []);
  assert.equal(after(over, bring(over, at("20261222T010000Z")))[0].done_at, null);
});

test("of many of one name, those that moved are the nearest, soon", () => {
  const daily = (from: string) => events(...Array.from({ length: 50 }, (_, n) => event(`UID:${n}`, `DTSTART:${from}`, "RRULE:FREQ=DAILY", "SUMMARY:值守")));
  const there = after([], bring([], daily("20261201T010000Z")));
  const began = performance.now();
  assert.deepEqual(bring(there, daily("20261201T010000Z")), []);
  assert.ok(bring(there, daily("20261201T020000Z")).every((o) => o.op === "task.update"));
  assert.ok(performance.now() - began < 2000);
});

test("two of one name at one time stay two, and one brought in twice, by two devices at once, is one again", () => {
  const twins = events(event("UID:1", "DTSTART;VALUE=DATE:20261224", "SUMMARY:值班"), event("UID:2", "DTSTART;VALUE=DATE:20261224", "SUMMARY:值班"));
  const there = after([], bring([], twins));
  assert.deepEqual(bring(there, twins), []);
  assert.deepEqual(summary(bring(there, twins.slice(1))).map((s) => s.split(" ")[0]), ["delete"]);
});
