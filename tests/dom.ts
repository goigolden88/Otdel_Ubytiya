// Маленький документ вместо браузера: экран строится целиком, и его можно прочитать и
// нажать. Ровно то, чем пользуется src/ui/; время стоит — ходов сами собой здесь нет.

type Handler = (e: object) => void;

class Fake {
  tag: string;
  parentNode: Fake | null = null;
  childNodes: (Fake | string)[] = [];
  attributes: Record<string, string> = {};
  handlers: Handler[] = [];
  className = '';
  id = '';
  title = '';
  disabled = false;
  hidden = false;
  offsetHeight = 0;
  clientWidth = 360;
  clientHeight = 480;
  dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {} };
  classList = {
    add: (name: string) => { if (!this.className.split(' ').includes(name)) this.className = `${this.className} ${name}`.trim(); },
    remove: (name: string) => { this.className = this.className.split(' ').filter((one) => one !== name).join(' '); },
    replace() {},
    toggle: (name: string, on: boolean) => { if (on) this.classList.add(name); else this.classList.remove(name); },
  };
  constructor(tag: string) { this.tag = tag; }

  get children(): Fake[] { return this.childNodes.filter((n): n is Fake => n instanceof Fake); }
  get parentElement(): Fake | null { return this.parentNode; }
  get isConnected(): boolean { return true; }
  get textContent(): string { return this.childNodes.map((n) => (n instanceof Fake ? n.textContent : n)).join(''); }
  set textContent(text: string) { this.childNodes = text ? [text] : []; }
  append(...nodes: (Fake | string)[]): void {
    for (const node of nodes) {
      if (node instanceof Fake) node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  remove(): void {
    if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((n) => n !== this);
    this.parentNode = null;
  }
  replaceWith(node: Fake): void {
    const parent = this.parentNode;
    if (!parent) return;
    parent.childNodes = parent.childNodes.map((n) => (n === this ? node : n));
    node.parentNode = parent;
    this.parentNode = null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
    if (name === 'id') this.id = value;
    if (name === 'class') this.className = value;
  }
  removeAttribute(name: string): void { delete this.attributes[name]; }
  addEventListener(_: string, handler: Handler): void { this.handlers.push(handler); }
  contains(node: Fake | null): boolean {
    for (let at = node; at; at = at.parentNode) if (at === this) return true;
    return false;
  }
  focus(): void {}
  // Экран слушает раньше своих кнопок — как в браузере.
  click(): void {
    let stopped = false;
    const event = { target: this, stopPropagation() { stopped = true; }, preventDefault() {} };
    if (root && this !== root) for (const handler of root.handlers) handler(event);
    if (!stopped) for (const handler of this.handlers) handler(event);
  }
  // Размеров здесь нет: карта встаёт как на телефоне, подписи никто не сжимает.
  querySelectorAll(): Fake[] { return []; }
  // Умеет только класс: больше полю на бумаге не нужно.
  querySelector(selector: string): Fake | null {
    if (!/^\.[\w-]+$/.test(selector)) return null;
    for (const child of this.children) {
      const found = child.className.split(' ').includes(selector.slice(1)) ? child : child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }


  find(id: string): Fake | null {
    if (this.id === id) return this;
    for (const child of this.children) {
      const found = child.find(id);
      if (found) return found;
    }
    return null;
  }
  // Всё, что человек увидит или услышит, — строкой.
  html(): string {
    const about = [this.tag, this.className, this.id, this.title, this.disabled ? 'нельзя' : '',
      JSON.stringify(this.attributes), JSON.stringify(this.dataset)].filter(Boolean).join(' ');
    return `<${about}>${this.childNodes.map((n) => (n instanceof Fake ? n.html() : n)).join('')}</>`;
  }
}

let root: Fake | null = null;
const watching: (() => void)[] = [];         // карта ждёт, когда встанет на страницу

// Кто слушает документ и при котором экране начал: прошлый экран документ держать не должен.
const onDocument = new Map<string, Map<() => void, number>>();
let screens = 0;
export const listeners = (kind: string): number => onDocument.get(kind)?.size ?? 0;

export function installDom(): void {
  const document = {
    hidden: false,
    addEventListener: (kind: string, run: () => void) => { onDocument.set(kind, (onDocument.get(kind) ?? new Map()).set(run, screens)); },
    removeEventListener: (kind: string, run: () => void) => { onDocument.get(kind)?.delete(run); },
    createElement: (tag: string) => new Fake(tag),
    createElementNS: (_: string, tag: string) => new Fake(tag),
    getElementById: (id: string) => root?.find(id) ?? null,
    activeElement: null,
  };
  const window = {
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, scrollTo() {},
    matchMedia: () => ({ matches: true }),  // без анимаций: итог броска — сразу
  };
  // Размер сообщают один раз — когда экран встал на страницу.
  class ResizeObserver {
    #seen: () => void;
    constructor(seen: () => void) { this.#seen = seen; }
    observe(): void { watching.push(this.#seen); }
  }
  Object.assign(globalThis, { document, window, ResizeObserver });
}

// Страницу скрыли или вернулись на неё.
export function hide(hidden: boolean): void {
  (document as unknown as { hidden: boolean }).hidden = hidden;
  for (const run of [...(onDocument.get('visibilitychange')?.keys() ?? [])]) run();
}

// Часы, которые идут по слову теста: и setTimeout, и Date.now; moving — карта ещё и движется.
export function installClock(moving = false): { pass(ms: number): void; stop(): void } {
  let now = 1_000_000, last = 0;
  const timers = new Map<number, { at: number; run: () => void }>(), real = Date.now, page = window as unknown as Record<string, unknown>;
  const was = { setTimeout: page.setTimeout, clearTimeout: page.clearTimeout, matchMedia: page.matchMedia };
  if (moving) page.matchMedia = () => ({ matches: false });
  page.requestAnimationFrame = (run: (time: number) => void) => (page.setTimeout as (run: () => void, ms: number) => number)(() => run(now), 16);
  page.cancelAnimationFrame = (id: number) => { timers.delete(id); };
  Date.now = () => now;
  page.setTimeout = (run: () => void, ms = 0) => { timers.set(++last, { at: now + ms, run }); return last; };
  page.clearTimeout = (id: number) => { timers.delete(id); };
  return {
    pass(ms) {
      const till = now + ms;
      for (;;) {
        const due = [...timers].filter(([, { at }]) => at <= till).sort(([a, x], [b, y]) => x.at - y.at || a - b)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].run();
      }
      now = till;
    },
    stop() {
      Date.now = real;
      Object.assign(page, was);
    },
  };
}

// Экран на странице: дальше его ищет document.getElementById.
export function show(screen: HTMLElement) {
  for (const runs of onDocument.values()) for (const [run, at] of runs) if (at < screens) runs.delete(run);
  screens++;
  root = screen as unknown as Fake;
  for (const seen of watching.splice(0)) seen();
  const find = (id: string) => root!.find(id);
  return {
    html: () => root!.html(),
    has: (id: string) => find(id) !== null,
    text: (id: string) => find(id)?.textContent ?? '',
    // Человеку: стоит на экране, не под окном и не выключено.
    can: (id: string) => {
      const node = find(id);
      for (let at = node; at; at = at.parentNode) if (at.hidden || 'inert' in at.attributes) return false;
      return node !== null && !node.disabled;
    },
    press: (id: string) => {
      const node = find(id);
      if (!node) throw new Error(`Нет кнопки ${id}`);
      node.click();
    },
  };
}
