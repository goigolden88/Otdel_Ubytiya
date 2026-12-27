// Элемент с классом, текстом и детьми — без innerHTML: текст карт остаётся текстом.
type Child = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

// Заменить содержимое; replaceChildren — с Chrome 86, а мы обещаем и 80.
export function fill(node: Element, ...children: Child[]): void {
  node.textContent = '';
  node.append(...children);
}

export function button(id: string, label: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  node.id = id;
  node.addEventListener('click', onClick);
  return node;
}

// Элемент внутри другого: окна ещё может не быть на странице, и document его не найдёт.
export function within(node: Element, id: string): HTMLElement | null {
  for (const child of node.children) {
    const found = child.id === id ? child as HTMLElement : within(child, id);
    if (found) return found;
  }
  return null;
}
