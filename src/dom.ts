// What the page is drawn with: NextTodo's elements, and what taps start.

export function el(tag: string, attrs: Record<string, string | boolean> = {}, ...children: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false) e.setAttribute(k, v === true ? "" : v);
  e.append(...children);
  return e;
}

export const slot = (name: string, ...children: (Node | string)[]) => el("span", { slot: name }, ...children);

export const row = (text: string, sub?: string) => el("nt-row", {}, text, ...(sub ? [slot("sub", sub)] : []));

/** A row to tap. */
export const link = (text: string, sub: string | undefined, onClick: () => void) => {
  const e = el("nt-row", { clickable: true, chevron: true }, text, ...(sub ? [slot("sub", sub)] : []));
  e.addEventListener("click", onClick);
  return e;
};

export const button = (text: string, onClick: () => void, variant?: string) => {
  const b = el("nt-button", variant ? { variant } : {}, text);
  b.addEventListener("click", onClick);
  return b;
};

export const actions = (...buttons: Node[]) => el("div", { class: "actions" }, ...buttons);

/** Runs what a tap starts, telling the user what went wrong. */
export const run = (work: () => Promise<unknown> | void) => () =>
  void Promise.resolve()
    .then(work)
    .catch((e: unknown) => nt.ui.toast(e instanceof Error ? e.message : String(e)));

/** `b`, showing `text` and not to be pressed again while `work` goes on. */
export const working = (b: HTMLElement, text: string, work: () => Promise<unknown>) =>
  run(async () => {
    if (b.hasAttribute("disabled")) return;
    const was = b.textContent ?? "";
    b.setAttribute("disabled", "");
    b.textContent = text;
    try {
      await work();
    } finally {
      b.removeAttribute("disabled");
      b.textContent = was;
    }
  });
