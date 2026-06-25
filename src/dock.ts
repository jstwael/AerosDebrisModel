export interface DockItem {
  id: string;
  label: string;
  /** Inner SVG markup for the 24×24 icon. */
  icon: string;
  /** The panel toggled by this dock button. */
  element: HTMLElement;
}

/**
 * Left-edge dock of icon buttons. Each button toggles its panel; at most one
 * panel is open at a time, so the globe stays unobstructed by default.
 */
export function buildDock(items: DockItem[]): void {
  const dock = document.createElement('div');
  dock.id = 'dock';

  const buttons: Record<string, HTMLButtonElement> = {};
  let openId: string | null = null;

  function closeAll(): void {
    for (const it of items) {
      it.element.classList.remove('open');
      buttons[it.id].classList.remove('active');
    }
    openId = null;
  }

  function toggle(id: string): void {
    const willOpen = openId !== id;
    closeAll();
    if (willOpen) {
      const it = items.find((i) => i.id === id)!;
      it.element.classList.add('open');
      buttons[id].classList.add('active');
      openId = id;
    }
  }

  for (const item of items) {
    item.element.classList.add('panel');
    if (!item.element.isConnected) document.body.appendChild(item.element);
    const btn = document.createElement('button');
    btn.className = 'dock-btn';
    btn.type = 'button';
    btn.title = item.label;
    btn.setAttribute('aria-label', item.label);
    btn.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${item.icon}</svg>`;
    btn.addEventListener('click', () => toggle(item.id));
    buttons[item.id] = btn;
    dock.appendChild(btn);
  }

  // Esc closes the open panel.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openId) closeAll();
  });

  document.body.appendChild(dock);
}

export const ICONS = {
  filter:
    '<path fill="currentColor" d="M3 5h18a1 1 0 0 1 .8 1.6L15 14.5V20a1 1 0 0 1-1.5.87l-3-1.7A1 1 0 0 1 10 18.3v-3.8L2.2 6.6A1 1 0 0 1 3 5z"/>',
  info:
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 11v5M12 7.5h.01"/>',
  chart:
    '<path fill="currentColor" d="M4 13h3v7H4zM10.5 8h3v12h-3zM17 4h3v16h-3z"/>',
  risk:
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/>',
} as const;
