/* Shared branding helpers: official TAThouse logos (from agency-os) + optional per-project
 * client/brand logos persisted in localStorage so Call Sheets and Quotations stay in sync. */
import { h, html } from './ui.mjs';

export const TATHOUSE_MARK = 'assets/tathouse-mark.svg';
export const TATHOUSE_MONO = 'assets/tathouse-mono.svg';
export const TATHOUSE_BADGE = 'assets/tathouse-badge.svg';
export const TATHOUSE_ICON = 'assets/tathouse-icon.svg';

const BRAND_LOGOS_KEY = 'sf_brand_logos_v1';

function readMap() {
  try {
    const raw = localStorage.getItem(BRAND_LOGOS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

export function getBrandLogo(projectId) {
  if (!projectId) return '';
  return readMap()[String(projectId)] || '';
}

export function setBrandLogo(projectId, dataUrlOrLink) {
  if (!projectId) return;
  const map = readMap();
  if (dataUrlOrLink) map[String(projectId)] = dataUrlOrLink;
  else delete map[String(projectId)];
  try { localStorage.setItem(BRAND_LOGOS_KEY, JSON.stringify(map)); } catch { /* quota */ }
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) { resolve(''); return; }
    if (file.size > 1.5 * 1024 * 1024) {
      reject(new Error('Logo image is larger than 1.5 MB — please use a smaller PNG/SVG/WebP.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
}

/* Collaborative lockup for printable headers: TAThouse logo, optionally paired with brand logo. */
export function docBrandLockup(brandLogo = '', brandName = '') {
  return h`<div class="doc-brand-lockup">
    <img src="${TATHOUSE_MONO}" alt="TAThouse" class="doc-logo">
    ${brandLogo
      ? h`<span class="doc-brand-x" aria-hidden="true">×</span>
          <img src="${brandLogo}" alt="${brandName || 'Brand'} logo" class="doc-logo doc-logo-brand">`
      : html('')}
  </div>`;
}
