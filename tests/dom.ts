// Маленький документ вместо браузера: экран строится целиком, и его можно прочитать и
// нажать. Ровно то, чем пользуется src/ui/; время стоит — ходов сами собой здесь нет.

type Handler = (e: object) => void;
const EVENT = { stopPropagation() {}, preventDefault() {} };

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
  offsetHeight = 0;
  clientWidth = 360;
  clientHeight = 480;
  dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {} };
  classList = {
    add: (name: string) => { if (!this.className.split(' ').includes(name)) this.className = `${this.className} ${name}`.trim(); },
    remove: (name: string) => { this.className = this.className.split(' ').filter((one) => one !== name).join(' '); },
    replace() {},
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
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
    if (name === 'id') this.id = value;
    if (name === 'class') this.className = value;
  }
  removeAttribute(name: string): void { delete this.attributes[name]; }
  addEventListener(_: string, handler: Handler): void { this.handlers.push(handler); }
  contains(): boolean { return false; }
  focus(): void {}
  // Экран слушает раньше своих кнопок — как в браузере.
  click(): void {
    if (root && this !== root) for (const handler of root.handlers) handler(EVENT);
    for (const handler of this.handlers) handler(EVENT);
  }
  // Размеров здесь нет: карта встаёт как на телефоне, подписи никто не сжимает.
  querySelectorAll(): Fake[] { return []; }
  querySelector(): Fake | null { return null; }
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

export function installDom(): void {
  const document = {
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

// Экран на странице: дальше его ищет document.getElementById.
export function show(screen: HTMLElement) {
  root = screen as unknown as Fake;
  for (const seen of watching.splice(0)) seen();
  const find = (id: string) => root!.find(id);
  return {
    html: () => root!.html(),
    has: (id: string) => find(id) !== null,
    text: (id: string) => find(id)?.textContent ?? '',
    can: (id: string) => { const node = find(id); return node !== null && !node.disabled; },
    press: (id: string) => {
      const node = find(id);
      if (!node) throw new Error(`Нет кнопки ${id}`);
      node.click();
    },
  };
}
