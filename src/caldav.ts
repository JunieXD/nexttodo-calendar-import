// Calendars on a server, by CalDAV (RFC 4791), as they are in practice: what a server answers is told by the names alone, as
// WeCom's has no namespaces; and where it has no list of calendars, they are looked for where the account itself is.

import { type Calendar, type Color, addDays, colorOf, readCalendar } from "./ics.ts";
import { say } from "./text.ts";

export interface Login {
  user: string;
  password: string;
  /** The server the user gave them for: only that is told them (`trusted`). */
  server: string;
}

/** A calendar of an account's: its address, and what it is called and looks like there. */
export interface Found {
  url: string;
  name: string;
  color?: Color;
}

type Why = "login" | "gone" | "elsewhere" | "closed" | "other";

/** Why a calendar isn't read, `message` for the user: `login` where the server asks for a user name and password, or doesn't take
 * those given, `gone` where there is none at the address any more, `elsewhere` where it is on a server they weren't given for,
 * `closed` where a link doesn't open with them; asking again helps with none of these. */
export class Unread extends Error {
  readonly why: Why;
  constructor(why: Why, message: string) {
    super(message);
    this.why = why;
  }
}

/** `typed` as an address over HTTPS, `webcal:` ones too; none of what isn't one. */
export function address(typed: string): URL | null {
  const s = typed.trim().replace(/^webcals?:\/\//i, "https://");
  try {
    const url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return url.hostname.includes(".") || url.hostname === "localhost" ? url : null;
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return null;
  }
}

const base64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

const ICLOUD = /(^|\.)icloud\.com(\.cn)?$/;
/** Whether what signs in at `server` may be told to `to`: that host, one under it, or another of iCloud's, which has its calendars on
 * several. A server says itself where an account's calendars are, or sends on: anywhere, if it is a bad one. */
const trusted = (server: URL, to: URL) =>
  (to.protocol === "https:" || to.protocol === server.protocol) &&
  (to.host === server.host || to.hostname.endsWith(`.${server.hostname}`) || [server, to].every((x) => ICLOUD.test(x.hostname)));

/** What the server answers at `url`, and where, following it to where it sends on; none where it goes on doing so. */
async function reach(url: URL, { user, password, server }: Login, init: { method?: string; headers: Record<string, string>; body?: string }): Promise<{ at: URL; res: Response } | null> {
  const headers = { Authorization: `Basic ${base64(`${user}:${password}`)}`, ...init.headers };
  for (let at = url, moves = 0; moves <= 5; moves++) {
    if (!trusted(new URL(server), at)) throw new Unread("elsewhere", say().elsewhere(at.origin));
    const res = await nt.fetch(at, { ...init, headers, redirect: "manual" });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!to) return { at, res };
    at = new URL(to, at);
  }
  return null;
}

/** What the server answers `method` at `url`; none where it has nothing there. */
async function ask(method: "PROPFIND" | "REPORT", url: URL, login: Login, depth: "0" | "1", body: string): Promise<{ url: URL; responses: Element[] } | null> {
  const found = await reach(url, login, { method, headers: { Depth: depth, "Content-Type": "application/xml; charset=utf-8" }, body: `<?xml version="1.0" encoding="utf-8"?>${body}` });
  if (!found) return null;
  const { at, res } = found;
  if (res.status === 401) throw new Unread("login", say().wrongLogin);
  if (res.status === 429 || res.status >= 500) throw new Unread("other", say().answered(at.hostname, res.status));
  if (res.status !== 207) return null;
  // Elements whose names begin with a colon, WeCom's.
  const xml = new DOMParser().parseFromString((await res.text()).replace(/<(\/?):/g, "<$1"), "application/xml");
  return xml.getElementsByTagName("parsererror").length ? null : { url: at, responses: all(xml, "response") };
}

const all = (of: Document | Element, name: string) => [...of.getElementsByTagNameNS("*", name)];

/** Property `name` of a `response`, of those it has: beside them it lists those it doesn't, `404`. */
function prop(response: Element, name: string): Element | undefined {
  for (const stat of all(response, "propstat")) {
    const status = all(stat, "status")[0]?.textContent ?? "";
    if (status && !/\s2\d\d\b/.test(status)) continue;
    const found = all(stat, "prop").flatMap((p) => [...p.children].filter((c) => c.localName === name));
    if (found.length) return found[0];
  }
  return undefined;
}

const text = (e: Element | undefined) => e?.textContent?.trim() ?? "";
const links = (e: Element | undefined, base: URL) => (e ? all(e, "href").flatMap((h) => (text(h) ? [new URL(text(h), base)] : [])) : []);

const ASKED = `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/><d:current-user-principal/><c:calendar-home-set/><c:calendar-user-address-set/><c:supported-calendar-component-set/><a:calendar-color/></d:prop></d:propfind>`;

/** The calendar a `response` is of, one with events. */
function calendar(response: Element, base: URL): Found | null {
  const type = prop(response, "resourcetype");
  const kinds = all(prop(response, "supported-calendar-component-set") ?? response, "comp").map((c) => c.getAttribute("name")?.toUpperCase());
  if (!type || !all(type, "calendar").length || (kinds.length && !kinds.includes("VEVENT"))) return null;
  const href = text(all(response, "href")[0]);
  const url = new URL(href, base);
  const color = colorOf(text(prop(response, "calendar-color")));
  const last = decodeURIComponent(url.pathname.split("/").filter(Boolean).at(-1) ?? "");
  return { url: url.href, name: text(prop(response, "displayname")) || last || url.hostname, ...(color && { color }) };
}

/** The calendars with events of the account of `user` and `password` at `server`, as the user wrote it; its own addresses, and what signs
 * in from now on. */
export async function find(server: string, user: string, password: string): Promise<{ calendars: Found[]; me: string[]; login: Login }> {
  const typed = address(server);
  if (!typed) throw new Unread("other", say().noAddress);
  const login = { user, password, server: typed.origin };
  let elsewhere: Unread | undefined;
  for (const at of typed.pathname === "/" ? [new URL("/.well-known/caldav", typed), typed] : [typed, new URL("/.well-known/caldav", typed), new URL("/", typed)]) {
    try {
      const found = await findAt(at, login);
      if (found) return { ...found, login };
    } catch (e) {
      // Another way there may do.
      if (!(e instanceof Unread) || e.why !== "elsewhere") throw e;
      elsewhere ??= e;
    }
  }
  throw elsewhere ?? new Unread("other", say().noCalendars(typed.hostname));
}

async function findAt(at: URL, login: Login): Promise<{ calendars: Found[]; me: string[] } | null> {
  const listed = async (at: URL) => {
    const r = await ask("PROPFIND", at, login, "1", ASKED);
    return r?.responses.flatMap((x) => calendar(x, r.url) ?? []) ?? [];
  };
  const here = await ask("PROPFIND", at, login, "0", ASKED);
  const first = here?.responses[0];
  if (!here || !first) return null;
  // The address of one calendar.
  const own = calendar(first, here.url);
  if (own) return { calendars: [own], me: mine(first, login) };
  const [principal] = links(prop(first, "current-user-principal"), here.url);
  const account = principal && (await ask("PROPFIND", principal, login, "0", ASKED));
  const about = account ? account.responses[0] : first;
  const homes = links(about && prop(about, "calendar-home-set"), account ? account.url : here.url);
  for (const list of homes.length ? homes : [...(principal ? [principal] : []), here.url]) {
    const calendars = await listed(list);
    if (calendars.length) return { calendars, me: about ? mine(about, login) : [] };
  }
  return null;
}

/** The addresses an account is invited by, in lowercase. */
const mine = (account: Element, { user }: Login) => {
  const set = prop(account, "calendar-user-address-set");
  const said = set ? all(set, "href").flatMap((h) => /^mailto:(.+)/i.exec(text(h))?.[1] ?? []) : [];
  return [...new Set([...said, ...(user.includes("@") ? [user] : [])].map((a) => a.toLowerCase()))];
};

const DAY = (date: string) => `${date.replaceAll("-", "")}T000000Z`;
const query = (from: string, to: string) =>
  `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${DAY(from)}" end="${DAY(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const multiget = (hrefs: string[]) =>
  `<c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop>${hrefs.map((h) => `<d:href>${escaped(h)}</d:href>`).join("")}</c:calendar-multiget>`;

/** How many are asked for by name at once. */
const BATCH = 50;

/** Whether a calendar file is all there: cut short, what is missing would be taken for deleted. */
const complete = (data: string) => /BEGIN:VCALENDAR[^]*\nEND:VCALENDAR\s*$/i.test(data);

/** Which of a calendar's a `response` is of, however the server writes that; and what is in it, if that is told. */
const pathOf = (href: string, base: URL) => {
  const { pathname, search } = new URL(href, base);
  try {
    return decodeURIComponent(pathname) + search;
  } catch {
    return pathname + search;
  }
};
const told = (response: Element) => {
  // Of the whole of it, not of a property.
  const status = text([...response.children].find((c) => c.localName === "status"));
  return { href: text(all(response, "href")[0]), data: text(prop(response, "calendar-data")), status: Number(/\s(\d{3})\b/.exec(status)?.[1] ?? 200) };
};

/** The events of the calendar at `url` from day `from` to day `to`: all of them or, where the server doesn't tell of one, none, as
 * that would be taken for deleted. */
export async function events(url: string, login: Login, from: string, to: string): Promise<Calendar> {
  const at = new URL(url);
  const between = async (from: string, to: string) => {
    // A day more on each side: the days are this device's, those asked for UTC's.
    const r = await ask("REPORT", at, login, "1", query(addDays(from, -1), addDays(to, 2)));
    if (!r) throw new Unread("gone", say().goneThere);
    // Each once, by its address; of the calendar itself too it says so where it stops at so many, `507`.
    const got = new Map<string, string>();
    const take = (all: ReturnType<typeof told>[]) => {
      if (all.some(({ status }) => status !== 404 && (status < 200 || status > 299))) throw new Unread("other", say().incomplete(at.hostname));
      for (const { href, data } of all) if (data) got.set(href ? pathOf(href, at) : `${got.size}`, data);
    };
    const listed = r.responses.map(told);
    take(listed);
    // Some list them and leave it to be asked what they are.
    const named = listed.flatMap((x) => (!x.data && x.status !== 404 && x.href && pathOf(x.href, at) !== pathOf(at.href, at) ? [x.href] : []));
    /** Which of `asked` the server still doesn't tell of; of one alone, that it is gone counts. */
    const untold = async (asked: string[]) => {
      const more = ((await ask("REPORT", at, login, "0", multiget(asked)))?.responses ?? []).map(told);
      take(more);
      const left = asked.filter((href) => !got.has(pathOf(href, at)));
      const gone = (href: string) => more.some((x) => x.status === 404 && pathOf(x.href, at) === pathOf(href, at));
      if (asked.length === 1 && left.length && !gone(left[0])) throw new Unread("other", say().incomplete(at.hostname));
      return left;
    };
    // WeCom tells of the first alone, and of the others as if they were gone: each is asked for by itself before it counts as that.
    let once = BATCH;
    while (named.length) {
      const asked = named.splice(0, once);
      const left = await untold(asked);
      if (asked.length > 1) for (const href of left) if (!(await untold([href])).length) once = 1;
    }
    const whole = [...got.values()];
    if (!whole.every(complete)) throw new Unread("other", say().incomplete(at.hostname));
    return whole.map(readCalendar);
  };
  const cals = await between(from, to);
  // DingTalk finds what repeats by its first time alone, and takes two years at most at once.
  if (at.hostname.endsWith("dingtalk.com")) {
    const known = new Set(cals.flatMap((c) => c.items.map((i) => i.uid)));
    for (let n = 0, end = from; n < 3; n++) {
      const start = addDays(end, -600);
      const older = await between(start, end);
      // With the times of it changed on their own, which don't repeat themselves.
      const repeating = new Set(older.flatMap((c) => c.items.flatMap((i) => (i.rule && !known.has(i.uid) ? [i.uid] : []))));
      for (const c of older) cals.push({ ...c, items: c.items.filter((i) => repeating.has(i.uid)) });
      for (const uid of repeating) known.add(uid);
      end = start;
    }
  }
  return { items: cals.flatMap((c) => c.items), unreadable: cals.flatMap((c) => c.unreadable) };
}

/** The calendar an .ics link leads to, opened with `login` where there is one. */
export async function linked(url: string, login: Login | null): Promise<Calendar> {
  const at = address(url);
  if (!at) throw new Unread("other", say().noAddress);
  const headers = { Accept: "text/calendar, */*;q=0.5" };
  const res = login ? (await reach(at, login, { headers }))?.res : await nt.fetch(at, { headers });
  if (!res) throw new Unread("gone", say().goneThere);
  if (login && (res.status === 401 || res.status === 403)) throw new Unread("login", say().wrongLinkLogin);
  // One that signs in some other way, in a browser say, says so; one that doesn't say how may take them.
  if (res.status === 401 && /(^|,)\s*basic\b/i.test((res.headers.get("www-authenticate") ?? "basic").replace(/"[^"]*"/g, ""))) throw new Unread("login", say().linkLogin);
  if (res.status === 401 || res.status === 403) throw new Unread("closed", say().linkClosed);
  if (res.status === 404 || res.status === 410) throw new Unread("gone", say().goneThere);
  if (!res.ok) throw new Unread("other", say().answered(at.hostname, res.status));
  const body = await res.text();
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(body)) throw new Unread("other", say().notCalendar);
  if (!complete(body)) throw new Unread("other", say().incomplete(at.hostname));
  return readCalendar(body);
}
