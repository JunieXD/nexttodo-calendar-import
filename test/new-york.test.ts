// Run with this device's clock in America/New_York (package.json's `test`), whose summer time starts on 2027-03-14.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readCalendar } from "../src/ics.ts";
import { plan } from "../src/plan.ts";

test("a floating span keeps its length by its own clock as this device's skips an hour", () => {
  const text = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:f", "DTSTART:20270314T013000", "DTEND:20270314T033000", "RRULE:FREQ=WEEKLY", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const [e] = plan(readCalendar(text), "2027-03-15", "").entries;
  assert.deepEqual(e.fields.due, { date: "2027-03-21", time: "03:30", repeat: { every: 1, from: "due", unit: "week", days: [7] }, from: { date: "2027-03-21", time: "01:30" } });
});

test("a floating DURATION in hours is exact: over this device's summer time it ends an hour later on the clock", () => {
  const text = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:d", "DTSTART:20270313T120000", "DURATION:PT24H", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const [e] = plan(readCalendar(text), "2027-03-01", "").entries;
  assert.deepEqual(e.fields.due, { date: "2027-03-14", time: "13:00", from: { date: "2027-03-13", time: "12:00" } });
});
