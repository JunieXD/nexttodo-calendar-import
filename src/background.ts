// While NextTodo is open: brings in the calendars subscribed to every half an hour, as it comes back to the front and as it goes
// online; and ends the events that are over.

import { bring, dayOf, passwordOf, settle, subscriptions, type Subscription, zoneHere } from "./subscriptions.ts";

const EVERY = 30 * 60_000;
/** Back in front, no sooner than so. */
const AGAIN = 5 * 60_000;
const DAY = 24 * 3_600_000;

/** When each was last tried here, and on which day: its events are those of some weeks around it. */
const tried = new Map<string, { at: number; day: string }>();

/** Whether to bring `s` in now. */
async function due(id: string, s: Subscription, every: number): Promise<boolean> {
  if (s.failed?.stop || (s.account && (await passwordOf(s)) === undefined)) return false;
  const [now, last] = [Date.now(), tried.get(id)];
  if (s.zone && s.zone !== zoneHere() && s.synced && now - s.synced < DAY) return false;
  return !last ? !s.synced || now - s.synced >= AGAIN : now - last.at >= every || last.day !== dayOf(new Date());
}

const told = (e: unknown) => console.warn(e instanceof Error ? e.message : e);

let busy = false;
async function look(every: number) {
  if (busy) return;
  busy = true;
  try {
    const data = await nt.data();
    const all = await subscriptions();
    await settle(data, all).catch(told);
    if (!navigator.onLine || !nt.context.can.fetch) return;
    for (const [id, s] of all) {
      if (!(await due(id, s, every))) continue;
      tried.set(id, { at: Date.now(), day: dayOf(new Date()) });
      // Why not is kept with it, for its page; not reached, it is tried again.
      await bring(id, false).catch(told);
    }
  } finally {
    busy = false;
  }
}

setInterval(() => void look(EVERY), 60_000);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void look(AGAIN));
addEventListener("online", () => void look(AGAIN));
void look(EVERY);
