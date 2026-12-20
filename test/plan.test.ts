// Run with this device's clock in Asia/Shanghai (package.json's `test`), as of 2026-12-21.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readCalendar, starts } from "../src/ics.ts";
import { plan } from "../src/plan.ts";

const TODAY = "2026-12-21";
const ics = (...parts: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...parts, "END:VCALENDAR"].join("\r\n");
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const entries = (text: string) => plan(readCalendar(text), TODAY, "（无标题）").entries;
const only = (text: string) => {
  const [e, ...rest] = entries(text);
  assert.equal(rest.length, 0);
  return e;
};

test("a weekly meeting in Tokyo comes at its time here, repeating on its days, reminded by its start", () => {
  const e = only(
    ics(
      "X-WR-CALNAME:工作",
      event(
        "UID:a@google.com",
        "DTSTART;TZID=Asia/Tokyo:20270105T230000",
        "DTEND;TZID=Asia/Tokyo:20270106T000000",
        "RRULE:FREQ=WEEKLY;BYDAY=TU,TH",
        "SUMMARY:组会",
        "LOCATION:会议室 A",
        "DESCRIPTION:第一行<br>第二行 &amp\\; 更多",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-PT15M",
        "END:VALARM",
      ),
    ),
  );
  assert.equal(e.key, "a@google.com");
  assert.deepEqual(e.fields, {
    title: "组会",
    description: "会议室 A\n\n第一行\n第二行 & 更多",
    due: { date: "2027-01-05", time: "23:00", repeat: { every: 1, from: "due", unit: "week", days: [2, 4] }, from: { date: "2027-01-05", time: "22:00", reminders: [{ before: 15 }] } },
  });
  assert.equal(e.past || e.once, false);
});

test("an all-day trip of three days is a span to its last day, reminded the day before at nine", () => {
  const e = only(ics(event("UID:t", "DTSTART;VALUE=DATE:20261230", "DTEND;VALUE=DATE:20270102", "SUMMARY:出差", "BEGIN:VALARM", "TRIGGER:-PT15H", "END:VALARM")));
  assert.deepEqual(e.fields.due, { date: "2027-01-01", from: { date: "2026-12-30", reminders: [{ days: 1, time: "09:00" }] } });
});

test("the second Tuesday of every month can't be copied: its next time only", () => {
  const e = only(ics(event("UID:m", "DTSTART:20260113T190000", "DURATION:PT1H", "RRULE:FREQ=MONTHLY;BYDAY=2TU", "SUMMARY:读书会")));
  assert.equal(e.once, true);
  assert.deepEqual(e.fields.due, { date: "2027-01-12", time: "20:00", from: { date: "2027-01-12", time: "19:00" } });
});

test("one over is done, as are a series ended; one going on starts at its next time, up to its last", () => {
  const [over, ended, going] = entries(
    ics(
      event("UID:o", "DTSTART;VALUE=DATE:20261201", "SUMMARY:旧的"),
      event("UID:e", "DTSTART;VALUE=DATE:20261101", "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:三天"),
      event("UID:g", "DTSTART;TZID=Asia/Shanghai:20261201T080000", "RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20270110T155959Z", "SUMMARY:隔天"),
    ),
  );
  assert.equal(over.past, true);
  assert.equal(over.fields.done, true);
  assert.deepEqual(ended.fields.due, { date: "2026-11-03" });
  assert.equal(ended.fields.done, true);
  assert.equal(ended.past, true);
  assert.deepEqual(going.fields.due, { date: "2026-12-21", time: "08:00", repeat: { every: 2, from: "due", unit: "day", until: "2027-01-10" } });
});

test("a time changed on its own goes with its series, which says some times are changed", () => {
  const all = entries(
    ics(
      event("UID:s", "DTSTART:20270104T100000", "RRULE:FREQ=WEEKLY", "SUMMARY:周会"),
      event("UID:s", "RECURRENCE-ID:20270111T100000", "DTSTART:20270112T100000", "SUMMARY:周会（改到周二）"),
      event("UID:x", "RECURRENCE-ID:20270111T100000", "DTSTART:20270112T100000", "SUMMARY:没有它的系列"),
    ),
  );
  assert.deepEqual(
    all.map((e) => [e.key, e.changed]),
    [
      ["s", true],
      ["x|20270111T100000", false],
    ],
  );
});

test("to-dos keep their due, done ones are done when they were", () => {
  const [open, done] = entries(
    ics(
      "BEGIN:VTODO\r\nUID:d1\r\nDUE;VALUE=DATE:20261201\r\nSUMMARY:交报告\r\nEND:VTODO",
      "BEGIN:VTODO\r\nUID:d2\r\nSTATUS:COMPLETED\r\nCOMPLETED:20261120T020000Z\r\nSUMMARY:买票\r\nEND:VTODO",
    ),
  );
  assert.deepEqual([open.kind, open.past, open.fields.due], ["todo", false, { date: "2026-12-01" }]);
  assert.deepEqual([done.past, done.fields.done_at], [true, Date.UTC(2026, 10, 20, 2)]);
});

test("lines folded and escaped are read back; a zone only the file knows has its standard offset", () => {
  const e = only(
    ics(
      "BEGIN:VTIMEZONE\r\nTZID:W. Europe Standard Time\r\nBEGIN:STANDARD\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nEND:STANDARD\r\nEND:VTIMEZONE",
      event("UID:f", 'DTSTART;TZID="W. Europe Standard Time":20270105T090000', "SUMMARY:很长的标题\\, 带", " 逗号", "\tand more"),
    ),
  );
  assert.equal(e.fields.title, "很长的标题, 带逗号and more");
  assert.deepEqual(e.fields.due, { date: "2027-01-05", time: "16:00" });
});

test("times worked out as RFC 5545 has them", () => {
  const times = (rule: string, first: string, n: number) => {
    const r = readCalendar(ics(event("UID:r", `DTSTART;VALUE=DATE:${first.replaceAll("-", "")}`, `RRULE:${rule}`))).items[0].rule!;
    return [...starts(r, first, "2100-12-31")].slice(0, n);
  };
  assert.deepEqual(times("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "2027-01-29", 3), ["2027-01-29", "2027-02-26", "2027-03-31"]);
  assert.deepEqual(times("FREQ=MONTHLY;BYMONTHDAY=31", "2027-01-31", 3), ["2027-01-31", "2027-03-31", "2027-05-31"]);
  assert.deepEqual(times("FREQ=YEARLY;BYMONTH=5;BYDAY=2SU", "2026-05-10", 2), ["2026-05-10", "2027-05-09"]);
  assert.deepEqual(times("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR", "2027-01-06", 3), ["2027-01-08", "2027-01-18", "2027-01-22"]);
  assert.deepEqual(times("FREQ=MONTHLY;BYMONTHDAY=31;BYMONTH=2", "2027-01-31", 3), []);
});

test("the last day of every month is NextTodo's 31st; a yearly one every 12 months on its day, the 28th of February too", () => {
  const due = (rule: string, first: string) => only(ics(event("UID:r", `DTSTART;VALUE=DATE:${first}`, `RRULE:${rule}`))).fields.due!.repeat;
  assert.deepEqual(due("FREQ=MONTHLY;BYMONTHDAY=-1", "20270131"), { every: 1, from: "due", unit: "month", days: [31] });
  assert.deepEqual(due("FREQ=YEARLY", "20270301"), { every: 12, from: "due", unit: "month", days: [1] });
  assert.deepEqual(due("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28", "20270228"), { every: 12, from: "due", unit: "month", days: [28] });
});

test("a meeting every Monday evening in New York is Tuesday morning here, and only its next time: its hour here moves with New York's summer time", () => {
  const e = only(ics(event("UID:ny", "DTSTART;TZID=America/New_York:20261221T200000", "DTEND;TZID=America/New_York:20261221T210000", "RRULE:FREQ=WEEKLY;BYDAY=MO", "SUMMARY:周会")));
  assert.equal(e.once, true);
  assert.deepEqual(e.fields.due, { date: "2026-12-22", time: "10:00", from: { date: "2026-12-22", time: "09:00" } });
});

test("a time clocks skip is read by the offset before, one they have twice is the first", () => {
  const due = (start: string) => only(ics(event("UID:z", `DTSTART;TZID=${start}`))).fields.due;
  assert.deepEqual(due("America/New_York:20270314T023000"), { date: "2027-03-14", time: "15:30" });
  assert.deepEqual(due("Europe/Berlin:20271031T023000"), { date: "2027-10-31", time: "08:30" });
});

test("one repeating by the hour since before today can't be worked out: left out, by title", () => {
  const p = plan(readCalendar(ics(event("UID:h", "DTSTART:20260101T090000", "RRULE:FREQ=DAILY;BYHOUR=9,17", "SUMMARY:吃药"))), TODAY, "");
  assert.deepEqual([p.entries.length, p.unknown], [0, ["吃药"]]);
});

test("weeks start on the day WKST says; every other week, a span into the next week can't be copied", () => {
  const r = readCalendar(ics(event("UID:w", "DTSTART;VALUE=DATE:20261220", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,TU;WKST=SU"))).items[0].rule!;
  assert.deepEqual([...starts(r, "2026-12-20", "2100-12-31")].slice(0, 3), ["2026-12-20", "2026-12-22", "2027-01-03"]);
  const e = only(ics(event("UID:x", "DTSTART:20261220T220000", "DTEND:20261221T020000", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO")));
  assert.equal(e.once, true);
  assert.deepEqual(e.fields.due, { date: "2026-12-21", time: "02:00", from: { date: "2026-12-20", time: "22:00" } });
});

test("UNTIL's time ends a series that day; a to-do keeps its COUNT", () => {
  const ended = only(ics(event("UID:u", "DTSTART:20261220T090000Z", "RRULE:FREQ=DAILY;UNTIL=20261221T080000Z")));
  assert.deepEqual([ended.past, ended.fields.due], [true, { date: "2026-12-20", time: "17:00" }]);
  const todo = only(ics("BEGIN:VTODO\r\nUID:c\r\nDUE:20261222T090000\r\nRRULE:FREQ=DAILY;COUNT=2\r\nEND:VTODO"));
  assert.deepEqual(todo.fields.due, { date: "2026-12-22", time: "09:00", repeat: { every: 1, from: "due", unit: "day", until: "2026-12-23" } });
});

test("a reminder after the start is one before the due; after the end, a reminder at that time, or none for one repeating", () => {
  const alarm = "BEGIN:VALARM\r\nTRIGGER:PT15M\r\nEND:VALARM";
  const span = only(ics(event("UID:a", "DTSTART:20270105T090000", "DTEND:20270105T100000", alarm)));
  assert.deepEqual(span.fields.due, { date: "2027-01-05", time: "10:00", reminders: [{ before: 45 }], from: { date: "2027-01-05", time: "09:00" } });
  const moment = only(ics(event("UID:b", "DTSTART:20270105T090000", alarm)));
  assert.deepEqual(moment.fields.remind_at, [{ date: "2027-01-05", time: "09:15" }]);
  const repeating = only(ics(event("UID:c", "DTSTART:20270105T090000", "RRULE:FREQ=DAILY", alarm)));
  assert.deepEqual([repeating.lost, repeating.fields.remind_at, repeating.fields.due!.reminders], [true, undefined, undefined]);
});

test("a span by DURATION's days goes by the calendar of its zone, over summer time too", () => {
  const e = only(ics(event("UID:d", "DTSTART;TZID=America/New_York:20270313T120000", "DURATION:P1D")));
  assert.deepEqual(e.fields.due, { date: "2027-03-15", time: "00:00", from: { date: "2027-03-14", time: "01:00" } });
});

test("COUNT counts from the first time, not the next", () => {
  const e = only(ics(event("UID:k", "DTSTART;TZID=America/New_York:20260106T090000", "RRULE:FREQ=WEEKLY;COUNT=52")));
  assert.deepEqual(e.fields.due, { date: "2026-12-22", time: "22:00", repeat: { every: 1, from: "due", unit: "week", days: [2], until: "2026-12-29" } });
});
