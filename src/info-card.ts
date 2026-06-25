import { CLOUDS } from './clouds';

let backdrop: HTMLElement | null = null;

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') hideInfoCard();
}

/** Show a modal info card describing one debris event. */
export function showInfoCard(id: string, count: number): void {
  const cloud = CLOUDS.find((c) => c.id === id);
  if (!cloud) return;

  hideInfoCard();

  backdrop = document.createElement('div');
  backdrop.id = 'info-backdrop';
  backdrop.innerHTML = `
    <div id="info-card" role="dialog" aria-modal="true" aria-label="${cloud.label}">
      <button class="info-close" aria-label="Close">×</button>
      <div class="info-head">
        <span class="swatch" style="background:${cloud.color}"></span>
        <h2>${cloud.label}</h2>
      </div>
      <div class="info-meta">
        <span>${cloud.date}</span>
        <span>~${cloud.altitudeKm} km</span>
        <span>${count.toLocaleString()} tracked</span>
      </div>
      <p class="info-summary">${cloud.summary}</p>
    </div>
  `;

  // Click outside the card (on the backdrop) closes it.
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) hideInfoCard();
  });
  backdrop.querySelector('.info-close')?.addEventListener('click', hideInfoCard);
  document.addEventListener('keydown', onKeydown);

  document.body.appendChild(backdrop);
}

/** Show a simple titled definition modal (object types, orbit regimes). */
export function showDefinitionCard(title: string, body: string): void {
  hideInfoCard();

  backdrop = document.createElement('div');
  backdrop.id = 'info-backdrop';
  backdrop.innerHTML = `
    <div id="info-card" role="dialog" aria-modal="true" aria-label="${title}">
      <button class="info-close" aria-label="Close">×</button>
      <div class="info-head"><h2>${title}</h2></div>
      <p class="info-summary">${body}</p>
    </div>
  `;

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) hideInfoCard();
  });
  backdrop.querySelector('.info-close')?.addEventListener('click', hideInfoCard);
  document.addEventListener('keydown', onKeydown);

  document.body.appendChild(backdrop);
}

export function hideInfoCard(): void {
  if (!backdrop) return;
  document.removeEventListener('keydown', onKeydown);
  backdrop.remove();
  backdrop = null;
}
