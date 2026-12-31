// A phone's own calendars (README.md#订阅), read by the phone they are on alone: each time of what repeats an event of its own, as the
// system works them out.

import { AHEAD, FAR, PAST } from "./events.ts";
import { type Calendar, type Item, addDays, daysBetween, instant } from "./ics.ts";

/** What this device is in the subscriptions to its calendars, the same till the plugin's data here starts anew. */
export async function here(): Promise<string> {
  const kept = await nt.device.storage.get("device");
  if (typeof kept === "string") return kept;
  const id = nt.id();
  await nt.device.storage.set("device", id);
  return id;
}

type Event = Awaited<ReturnType<typeof nt.device.events>>[number];

/** What is in `calendar` of this phone's, on the days shown as of `today`. */
export async function ofPhone(calendar: string, today: string): Promise<Calendar> {
  const events = await nt.device.events({ calendars: [calendar], from: addDays(today, -PAST), to: addDays(today, FAR) });
  const soon = addDays(today, AHEAD);
  return { items: events.filter((e) => !e.occurrence || e.start.date <= soon).map(item), unreadable: [] };
}

function item(e: Event): Item {
  const [start, end] = [e.start, e.end].map((m) => ({ ...m, zone: null }));
  const length = e.start.time ? { days: 0, ms: instant(end) - instant(start) } : { days: daysBetween(start.date, end.date), ms: 0 };
  return {
    kind: "event",
    uid: e.occurrence ? `${e.id} ${e.occurrence}` : e.id,
    onward: false,
    title: e.title,
    description: e.description ?? "",
    location: e.location ?? "",
    start,
    ...((length.days > 0 || length.ms > 0) && { length }),
    done: false,
    except: [],
    also: [],
    alarms: (e.reminders ?? []).map((minutes) => ({ minutes: -minutes, fromEnd: false })),
    cancelled: false,
    declined: [],
    url: "",
  };
}
