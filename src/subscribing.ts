// The part of the page on calendars subscribed to: those there are, one of them, and adding one, by a link, from an account or of this
// phone's own.

import type { Data } from "@nexttodo/plugin";
import { Unread, address, find } from "./caldav.ts";
import type { Calendar, Color } from "./ics.ts";
import { actions, button, el, link, row, run, slot, working } from "./dom.ts";
import { here } from "./phone.ts";
import { type Subscription, asTasks, bring, canBring, change, dayOf, forget, forgetPassword, keep, keepPassword, leave as unsubscribe, loses, onThisPhone, passwordOf, read, remind, sameSource, subscriptions } from "./subscriptions.ts";
import { say } from "./text.ts";

/** Those whose servers are known, in the order listed; `editable` where they have several. */
const SERVICES = [
  { id: "icloud", server: "https://caldav.icloud.com" },
  { id: "wecom", server: "https://caldav.wecom.work" },
  { id: "dingtalk", server: "https://calendar.dingtalk.com" },
  { id: "feishu", server: "https://caldav.feishu.cn" },
  { id: "qq", server: "https://dav.qq.com" },
  { id: "netease", server: "https://caldav.163.com" },
  { id: "qiye163", server: "https://caldav.qiye.163.com", editable: true },
  { id: "aliyun", server: "https://caldav.mxhichina.com" },
  { id: "other", server: "", editable: true },
] as const;
type Service = (typeof SERVICES)[number];

/** One of several to subscribe to, `sub` telling those of one name apart. */
interface Choice {
  name: string;
  sub?: string;
  color?: Color;
  what: Pick<Subscription, "url" | "account" | "phone" | "quiet">;
}

/** Where it is: adding one, by which service or a link, what an account or this phone has; or one there is, and what this phone has for it
 * to go on from. */
type At = { at: "add" } | { at: "link" } | { at: "account"; service: Service } | { at: "pick"; choices: Choice[] } | { at: "one"; id: string } | { at: "repick"; id: string; choices: Choice[] };

interface Step {
  at: At;
  /** Drops it from those to go back from. */
  undo: () => void;
  /** Drawn once: what is filled in stays as it is whatever changes behind it, `update` showing that. */
  drawn?: { nodes: Node[]; update?: (data: Data) => void };
}

export class Subscribing {
  private all: [string, Subscription][] = [];
  /** Each step in, going back to the one before. */
  private steps: Step[] = [];

  constructor(private readonly draw: () => void) {}

  get open() {
    return this.steps.length > 0;
  }

  async read() {
    this.all = await subscriptions();
  }

  /** Whether folder `id` is one's. */
  has = (id: string) => this.all.some(([, s]) => s.folder === id);

  private go(at: At, title: string) {
    const step: Step = { at, undo: () => {} };
    step.undo = nt.ui.onBack(() => {
      this.steps.length = this.steps.indexOf(step);
      this.draw();
    }, { title });
    this.steps.push(step);
    this.draw();
  }

  private home() {
    for (const s of this.steps.splice(0).reverse()) s.undo();
    this.draw();
  }

  /** On the page's first level. */
  cards(data: Data): Node[] {
    const t = say();
    const can = nt.context.can.fetch;
    const add = can ? link(t.add, nt.context.can.calendar ? t.addSubPhone : t.addSub, () => this.go({ at: "add" }, t.add)) : row(t.add, t.cantHere);
    return [
      el(
        "nt-card",
        { label: t.subscribed },
        ...this.all.map(([id, s]) => {
          const e = link(s.name, status(s, data), () => this.go({ at: "one", id }, s.name));
          e.prepend(...dot(s.color));
          return e;
        }),
        add,
      ),
    ];
  }

  /** What the step it is at shows. */
  pages(data: Data): Node[] {
    const step = this.steps.at(-1)!;
    step.drawn ??= step.at.at === "one" ? this.one(step.at.id) : { nodes: this.form(step.at) };
    step.drawn.update?.(data);
    return step.drawn.nodes;
  }

  private form(at: Exclude<At, { at: "one" }>): Node[] {
    const t = say();
    switch (at.at) {
      case "add":
        return [
          ...(nt.context.can.calendar ? [el("nt-card", {}, link(t.phone, t.phoneSub, run(() => this.onPhone())))] : []),
          el("nt-card", {}, link(t.link, t.linkSub, () => this.go({ at: "link" }, t.link))),
          el("nt-card", { label: t.byAccount }, ...SERVICES.map((s) => link(t.services[s.id][0], undefined, () => this.go({ at: "account", service: s }, t.services[s.id][0])))),
        ];
      case "link": {
        const url = field("url", "https://");
        const user = field("text", "", "", "username");
        const password = field("password", "", "", "current-password");
        // Only for a link that asks for them, and for that one alone: changed, what was typed isn't to go to another's server.
        const signIn = [labelled(t.user, user), labelled(t.password, password)];
        const note = slot("note");
        const asks = (on: boolean) => {
          for (const e of signIn) e.hidden = !on;
          note.textContent = on ? t.passwordNote : t.linkHelp;
        };
        asks(false);
        url.addEventListener("input", () => {
          user.value = password.value = "";
          asks(false);
        });
        const ok = button(t.subscribe(1), () => {});
        ok.addEventListener(
          "click",
          working(ok, t.subscribing, async () => {
            const at = address(url.value);
            if (!at) throw new Error(t.noAddress);
            // Written into the address, as `https://name:password@…`: once, those typed after count.
            if (at.username) {
              [user.value, password.value] = [decodeURIComponent(at.username), decodeURIComponent(at.password)];
              at.username = at.password = "";
              url.value = at.href;
            }
            // As they are now: the form may be changed while the server is asked.
            const account = user.value.trim() ? { server: at.origin, user: user.value.trim(), me: [] } : undefined;
            const [link, typed] = [{ url: at.href, link: true } as const, password.value];
            try {
              const cal = await read(link, account ? { ...account, password: typed } : null);
              if (account) await keepPassword(account, typed);
              await this.add([{ name: cal.name || at.hostname, folder: nt.id(), ...(account ? { ...link, account } : { url: at.href }), ...(cal.color && { color: cal.color }) }], cal);
            } catch (e) {
              if (e instanceof Unread && e.why === "login" && signIn[0].hidden) {
                asks(true);
                (account ? password : user).focus();
              }
              throw e;
            }
          }),
        );
        entered([url, user, password], ok);
        return [el("nt-card", {}, labelled(t.link, url), ...signIn, note), actions(ok)];
      }
      case "account": {
        const { service } = at;
        const editable = "editable" in service;
        const server = field("url", "https://", service.server);
        const user = field("text", "", "", "username");
        const password = field("password", "", "", "current-password");
        const ok = button(t.connect, () => {});
        ok.addEventListener(
          "click",
          working(ok, t.connecting, async () => {
            const name = user.value.trim();
            if (!name || !password.value) return void (name ? password : user).focus();
            const { calendars, me, login } = await find(server.value, name, password.value);
            const account = { server: login.server, user: login.user, me };
            await keepPassword(account, login.password);
            const choices = calendars.map((c): Choice => ({ name: c.name, color: c.color, what: { url: c.url, account } }));
            if (choices.length === 1) await this.subscribe(choices);
            else this.go({ at: "pick", choices }, t.pickCalendars);
          }),
        );
        entered([server, user, password], ok);
        return [
          el("nt-card", {}, ...(editable ? [labelled(t.server, server)] : []), labelled(t.user, user), labelled(t.password, password), slot("note", `${t.services[service.id][1]}${t.passwordNote}`)),
          actions(ok),
        ];
      }
      case "pick": {
        const { choices } = at;
        // Of a phone's own, those of holidays and birthdays too, the user picks; of an account asked for, all unless taken out.
        const on = new Set(choices.filter((c) => !c.what.phone));
        const ok = button(t.subscribe(on.size), () => {});
        ok.addEventListener(
          "click",
          working(ok, t.subscribing, () => this.subscribe(choices.filter((c) => on.has(c)))),
        );
        ok.toggleAttribute("disabled", !on.size);
        const rows = choices.map((c) => {
          const sw = el("nt-switch", { slot: "end", checked: on.has(c) });
          sw.addEventListener("change", () => {
            if (!on.delete(c)) on.add(c);
            ok.textContent = t.subscribe(on.size);
            ok.toggleAttribute("disabled", !on.size);
          });
          return el("nt-row", {}, ...dot(c.color), c.name, ...(c.sub ? [slot("sub", c.sub)] : []), sw);
        });
        return [el("nt-card", {}, ...rows), actions(ok)];
      }
      case "repick": {
        const { id, choices } = at;
        const pick = (c: Choice) =>
          run(async () => {
            await onThisPhone(id, c.what.phone!.calendar);
            this.steps.pop()!.undo();
            this.draw();
            await bring(id, true);
          });
        return [
          el(
            "nt-card",
            {},
            ...choices.map((c) => {
              const e = link(c.name, c.sub, pick(c));
              e.prepend(...dot(c.color));
              return e;
            }),
          ),
        ];
      }
    }
  }

  /** Asks which of this phone's own calendars, the system asking first whether they may be read: to subscribe to, or which subscription
   * `id` is to go on from. */
  private async onPhone(id?: string) {
    const device = await here();
    const calendars = await nt.device.calendars();
    // The phone reminds of what is in its own calendars itself.
    const choices = calendars.map((c): Choice => ({ name: c.name, sub: c.account, color: c.color as Color | undefined, what: { url: "", phone: { device, calendar: c.id }, quiet: true } }));
    if (!choices.length) throw new Error(say().noneOnPhone);
    this.go(id === undefined ? { at: "pick", choices } : { at: "repick", id, choices }, say().pickCalendars);
  }

  private subscribe = (choices: Choice[]) => this.add(choices.map(({ name, color, what }) => ({ name, folder: nt.id(), ...(color && { color }), ...what })));

  /** Subscribes to `wanted`, and brings them in, those subscribed to already too; `got`, what the one of them holds, where known. */
  private async add(wanted: Subscription[], got?: Calendar) {
    let events = 0;
    for (const s of wanted) {
      const [id, there] = this.all.find(([, x]) => sameSource(x, s)) ?? [nt.id(), null];
      if (!there) await keep(id, s);
      try {
        events += await bring(id, true, got);
      } catch (e) {
        // With none of it in yet, as if never subscribed to; else it goes on from there, the next time too.
        if (!there && !(await nt.data()).folders.some((f) => f.id === s.folder)) await forget(id);
        throw e;
      }
    }
    this.home();
    await nt.ui.toast(say().subscribedTo(wanted.map((s) => s.name).join(nt.context.language === "zh" ? "、" : ", "), events));
  }

  /** Subscription `id`, as it is now; none once unsubscribed from. */
  private now = (id: string) => this.all.find(([x]) => x === id)?.[1];

  private one(id: string): { nodes: Node[]; update: (data: Data) => void } {
    const t = say();
    let data: Data;
    const s = this.now(id)!;
    const state = el("nt-row", {});
    const name = field("text", "", s.name);
    name.maxLength = 90;
    name.addEventListener(
      "change",
      run(async () => {
        const [to, s] = [name.value.trim(), this.now(id)!];
        if (!to || to === s.name) return void (name.value = s.name);
        await change(id, (s) => ({ ...s, name: to }));
        if (data.folders.some((f) => f.id === s.folder)) await nt.apply([{ op: "folder.update", id: s.folder, name: t.folderName(to.replace(/\//g, "／")) }]);
      }),
    );
    const sync = button(t.syncNow, () => {}, "tonal");
    sync.addEventListener(
      "click",
      working(sync, t.subscribing, async () => {
        // Should it not be let be read any more, the system asks again where it still does.
        if (this.now(id)?.phone) await nt.device.calendars();
        return bring(id, true);
      }),
    );
    const inNext = el("nt-switch", { slot: "end", checked: !!s.tasks });
    const reminds = el("nt-switch", { slot: "end", checked: !s.quiet });
    const isOn = (sw: HTMLElement) => (sw as HTMLElement & { checked: boolean }).checked;
    const turn = (sw: HTMLElement, on: boolean) => ((sw as HTMLElement & { checked: boolean }).checked = on);
    inNext.addEventListener(
      "change",
      run(async () => {
        const on = isOn(inNext);
        if (!on && loses(this.now(id)!, data) && !(await nt.ui.confirm(t.asEventsAsk))) return void turn(inNext, true);
        await asTasks(id, on);
        // At once: tasks, for which each event is to be known whatever they are called; events, for nothing ticked to stay.
        const s = this.now(id);
        if (s && (await canBring(s))) await bring(id, true);
      }),
    );
    reminds.addEventListener(
      "change",
      run(() => remind(id, isOn(reminds))),
    );
    const note = slot("note");
    const leave = button(
      t.unsubscribe,
      run(async () => {
        const s = this.now(id)!;
        if (!(await nt.ui.confirm(t.unsubscribeAsk(s.name, count(s, data))))) return;
        await unsubscribe(id);
        const same = (o: Subscription) => o.account?.user === s.account?.user && o.account?.server === s.account?.server;
        if (s.account && !this.all.some(([x, o]) => x !== id && same(o))) await forgetPassword(s.account);
        this.home();
        await nt.ui.toast(t.unsubscribed(s.name));
      }),
      "text",
    );
    const signIn = el("div", {});
    const odd = el("nt-row", {});
    const repick = link(t.repick, t.repickSub, run(() => this.onPhone(id)));
    repick.hidden = true;
    const update = (now: Data) => {
      data = now;
      const s = this.now(id);
      // Unsubscribed from on another device.
      if (!s) return queueMicrotask(() => this.home());
      state.textContent = status(s, data);
      odd.hidden = !s.odd;
      if (s.odd) odd.replaceChildren(t.odd(s.odd.length), slot("sub", t.oddSub(s.odd.join(nt.context.language === "zh" ? "、" : ", "))));
      for (const [sw, on] of [[inNext, !!s.tasks], [reminds, !s.quiet]] as const) if (isOn(sw) !== on) turn(sw, on);
      note.textContent = [s.tasks ? t.asTasksHere : t.asEventsHere, s.phone ? t.byPhone : t.byAny].join(nt.context.language === "zh" ? "" : " ");
      void canBring(s).then((can) => {
        if (!s.account) sync.hidden = !can;
        repick.hidden = !s.phone || !nt.context.can.calendar || (can && !s.failed?.stop);
      });
      if (s.account) void this.password(id, s, signIn, sync);
    };
    const switches = [el("nt-row", {}, t.inNext, slot("sub", t.inNextSub), inNext), el("nt-row", {}, t.reminds, slot("sub", s.phone ? t.remindsPhone : t.remindsSub), reminds)];
    return { nodes: [el("nt-card", {}, labelled(t.name, name), state, odd, repick), signIn, el("nt-card", {}, ...switches, note), actions(leave, sync)], update };
  }

  /** The account's password, to type where this device has none or the server doesn't take it. */
  private async password(id: string, s: Subscription, into: HTMLElement, sync: HTMLElement) {
    const has = (await passwordOf(s)) !== undefined;
    sync.hidden = !has;
    if (has && !s.failed?.stop) return into.replaceChildren();
    if (into.childNodes.length) return;
    const t = say();
    const password = field("password", "", "", "current-password");
    const ok = button(t.save, () => {}, "text");
    ok.addEventListener(
      "click",
      working(ok, t.subscribing, async () => {
        if (!password.value) return password.focus();
        await keepPassword(s.account!, password.value);
        await bring(id, true);
      }),
    );
    entered([password], ok);
    into.replaceChildren(el("nt-card", { label: has ? t.password : t.typePassword }, labelled(`${t.password}（${s.account!.user}）`, password), slot("note", has ? t.typePasswordNote : `${t.noPassword}${nt.context.language === "zh" ? "。" : ". "}${t.passwordNote}`)), actions(ok));
  }
}

const dot = (color?: Color) => (color ? [el("span", { class: "dot", style: `background: ${color}` })] : []);

const count = (s: Subscription, data: Data) => data.tasks.filter((t) => t.folder_id === s.folder).length;

function status(s: Subscription, data: Data): string {
  const t = say();
  const synced = s.synced ? t.synced(when(new Date(s.synced)), count(s, data)) : t.never;
  return s.failed ? `${t.failed(s.failed.why)} · ${synced}` : synced;
}

/** `14:05` today, else with the day. */
function when(d: Date): string {
  const time = new Intl.DateTimeFormat(nt.context.language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const day = new Intl.DateTimeFormat(nt.context.language, { month: "short", day: "numeric" });
  return dayOf(d) === dayOf(new Date()) ? time.format(d) : `${day.format(d)} ${time.format(d)}`;
}

function field(type: string, placeholder: string, value = "", autocomplete = "off"): HTMLInputElement {
  return el("input", { type, placeholder, value, autocomplete, autocapitalize: "off", spellcheck: "false" }) as HTMLInputElement;
}

/** Enter in the last of `inputs` there now is `ok`, in the others on to the next. */
const entered = (inputs: HTMLInputElement[], ok: HTMLElement) =>
  inputs.forEach((input, i) =>
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      const next = inputs.slice(i + 1).find((x) => !x.closest("[hidden]"));
      if (next) next.focus();
      else ok.click();
    }),
  );

const labelled = (label: string, input: HTMLInputElement) => el("label", { class: "field" }, el("span", {}, label), input);
