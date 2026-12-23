/* Print / Save-as-PDF portal for modal-generated documents (Quick Call Sheet, Quotation / Bill).
 * Mounts the printable HTML directly under <body> so @media print can hide the app shell and
 * modal chrome reliably on mobile Safari, Android Chrome, and desktop without popup blockers. */
import { unwrap } from './ui.mjs';

export function printDocument(docHtml) {
  let portal = document.getElementById('doc-print-portal');
  if (!portal) {
    portal = document.createElement('div');
    portal.id = 'doc-print-portal';
    portal.className = 'doc-print-portal';
    document.body.append(portal);
  }
  portal.innerHTML = unwrap(docHtml);
  document.body.classList.add('printing-portal');

  const cleanup = () => {
    document.body.classList.remove('printing-portal');
    portal.innerHTML = '';
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 60);
  setTimeout(cleanup, 60000);
}
