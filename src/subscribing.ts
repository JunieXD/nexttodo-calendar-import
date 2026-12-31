// The part of the page on calendars subscribed to: those there are, one of them, and adding one, by a link or from an account.

import type { Data } from "@nexttodo/plugin";
import { type Found, type Login, Unread, address, find } from "./caldav.ts";
import type { Calendar } from "./ics.ts";
import { actions, button, el, link, row, run, slot, working } from "./dom.ts";
import { type Subscription, bring, change, dayOf, forget, forgetPassword, keep, keepPassword, leave as unsubscribe, passwordOf, read, subscriptions } from "./subscriptions.ts";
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

/** Where it is: adding one, by which service or a link, what an account has; or one there is. */
type At = { at: "add" } | { at: "link" } | { at: "account"; service: Service } | { at: "pick"; login: Login; calendars: Found[]; me: string[] } | { at: "one"; id: string };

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
    const add = can ? link(t.add, t.addSub, () => this.go({ at: "add" }, t.add)) : row(t.add, t.cantHere);
    return [
      el(
        "nt-card",
        { label: t.subscribed },
        ...this.all.map(([id, s]) => {
          const e = link(s.name, status(s, data), () => this.go({ at: "one", id }, s.name));
          if (s.color) e.prepend(el("span", { class: "dot", style: `background: ${s.color}` }));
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
            if (calendars.length === 1) await this.subscribe(calendars, login, me);
            else this.go({ at: "pick", login, calendars, me }, t.pickCalendars);
          }),
        );
        entered([server, user, password], ok);
        return [
          el("nt-card", {}, ...(editable ? [labelled(t.server, server)] : []), labelled(t.user, user), labelled(t.password, password), slot("note", `${t.services[service.id][1]}${t.passwordNote}`)),
          actions(ok),
        ];
      }
      case "pick": {
        const { calendars, login, me } = at;
        const on = new Set(calendars);
        const ok = button(t.subscribe(on.size), () => {});
        ok.addEventListener(
          "click",
          working(ok, t.subscribing, () => this.subscribe(calendars.filter((c) => on.has(c)), login, me)),
        );
        const rows = calendars.map((c) => {
          const sw = el("nt-switch", { slot: "end", checked: true });
          sw.addEventListener("change", () => {
            if (!on.delete(c)) on.add(c);
            ok.textContent = t.subscribe(on.size);
            ok.toggleAttribute("disabled", !on.size);
          });
          return el("nt-row", {}, ...(c.color ? [el("span", { class: "dot", style: `background: ${c.color}` })] : []), c.name, sw);
        });
        return [el("nt-card", {}, ...rows), actions(ok)];
      }
    }
  }

  private async subscribe(calendars: Found[], login: Login, me: string[]) {
    const account = { server: login.server, user: login.user, me };
    await keepPassword(account, login.password);
    await this.add(calendars.map((c) => ({ name: c.name, folder: nt.id(), url: c.url, ...(c.color && { color: c.color }), account })));
  }

  /** Subscribes to `wanted`, and brings them in, those subscribed to already too; `got`, what the one of them holds, where known. */
  private async add(wanted: Subscription[], got?: Calendar) {
    let events = 0;
    for (const s of wanted) {
      const [id, there] = this.all.find(([, x]) => x.url === s.url && x.account?.user === s.account?.user) ?? [nt.id(), null];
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
      working(sync, t.subscribing, () => bring(id, true)),
    );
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
    const here = el("div", {});
    const odd = el("nt-row", {});
    const update = (now: Data) => {
      data = now;
      const s = this.now(id);
      // Unsubscribed from on another device.
      if (!s) return queueMicrotask(() => this.home());
      state.textContent = status(s, data);
      odd.hidden = !s.odd;
      if (s.odd) odd.replaceChildren(t.odd(s.odd.length), slot("sub", t.oddSub(s.odd.join(nt.context.language === "zh" ? "、" : ", "))));
      if (s.account) void this.password(id, s, here, sync);
    };
    return { nodes: [el("nt-card", {}, labelled(t.name, name), state, odd, slot("note", t.subscribedNote)), here, actions(leave, sync)], update };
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
