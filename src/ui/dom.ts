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

export function button(id: string, label: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  node.id = id;
  node.addEventListener('click', onClick);
  return node;
}
