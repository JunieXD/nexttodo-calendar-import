// While NextTodo is open: brings in the calendars subscribed to that this device can, every half an hour, as it comes back to the front
// and as it goes online; and ends the events that are over.

import { bring, canBring, dayOf, settle, subscriptions, type Subscription, zoneHere } from "./subscriptions.ts";

const EVERY = 30 * 60_000;
/** Back in front, no sooner than so. */
const AGAIN = 5 * 60_000;
const DAY = 24 * 3_600_000;

/** When each was last tried here, and on which day: its events are those of some weeks around it. */
const tried = new Map<string, { at: number; day: string }>();

/** Whether to bring `s` in now, as NextTodo comes `back` to the front or online, or a minute later. */
async function due(id: string, s: Subscription, back: boolean): Promise<boolean> {
  if (s.failed?.stop || !(await canBring(s)) || (!s.phone && !navigator.onLine)) return false;
  const [now, last] = [Date.now(), tried.get(id)];
  if (s.zone && s.zone !== zoneHere() && s.synced && now - s.synced < DAY) return false;
  // The phone's own calendars are at hand.
  const again = s.phone ? 0 : AGAIN;
  return last ? now - last.at >= (back ? again : EVERY) || last.day !== dayOf(new Date()) : !s.synced || now - s.synced >= again;
}

const told = (e: unknown) => console.warn(e instanceof Error ? e.message : e);

let busy = false;
async function look(back: boolean) {
  if (busy) return;
  busy = true;
  try {
    const data = await nt.data();
    const all = await subscriptions();
    await settle(data, all).catch(told);
    for (const [id, s] of all) {
      if (!(await due(id, s, back))) continue;
      tried.set(id, { at: Date.now(), day: dayOf(new Date()) });
      // Why not is kept with it, for its page; not reached, it is tried again.
      await bring(id, false).catch(told);
    }
  } finally {
    busy = false;
  }
}

setInterval(() => void look(false), 60_000);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void look(true));
addEventListener("online", () => void look(true));
void look(false);
