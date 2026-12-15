/* Shared application state: which project is open, sidebar state, route parsing. */
import { query } from './db.mjs';

export const state = {
  projects: [],
  projectId: null,
  collapsed: false,
  route: { name: 'dashboard', params: {}, query: {} },
};

export async function loadProjects() {
  const { rows } = await query('select * from projects order by id');
  state.projects = rows;
  if (!state.projects.some((p) => p.id === state.projectId)) state.projectId = null;
  return rows;
}
export const currentProject = () => state.projects.find((p) => p.id === state.projectId) ?? null;

export function parseRoute(hash) {
  const raw = String(hash || '').replace(/^#/, '') || '/';
  const [pathPart, queryPart] = raw.split('?');
  const q = {};
  new URLSearchParams(queryPart ?? '').forEach((v, k) => { q[k] = v; });
  const parts = pathPart.split('/').filter(Boolean);
  if (!parts.length) return { name: 'dashboard', params: {}, query: q, hash: raw };
  if (parts[0] === 'projects' && parts[1]) {
    const id = Number(parts[1]);
    const view = parts[2] ?? 'script';
    return { name: view, params: { id }, query: q, hash: raw };
  }
  return { name: parts[0], params: {}, query: q, hash: raw };
}
export function go(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: location.href, newURL: location.href }));
  else location.hash = hash;
}
/* Builds the hash for a view, optionally with query parameters ({ phase: 'Shoot' }). */
export function projectLink(id, view, query_ = {}) {
  const kept = Object.entries(query_).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  const qs = kept.length ? `?${new URLSearchParams(kept.map(([k, v]) => [k, String(v)])).toString()}` : '';
  return `#/projects/${id}/${view}${qs}`;
}
export const currentLink = (view, query_ = '') => `#/projects/${state.projectId}/${view}${query_}`;

export const VIEWS = {
  script: 'Script',
  breakdown: 'Breakdown',
  shots: 'Shot List',
  storyboard: 'Storyboards',
  schedule: 'Stripboard',
  moodboards: 'Moodboards',
  locations: 'Locations',
  crew: 'Crew & Talent',
  budget: 'Budget',
  tasks: 'Tasks',
  'call-sheets': 'Call Sheets',
  sides: 'Sides',
  continuity: 'Continuity',
};
