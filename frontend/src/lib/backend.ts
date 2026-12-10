// URL of a backend endpoint.
//
// CROSSROADS_API_URL is the base URL of the Modal app in modal_app.py
// (routes /simulate and /cliff). BACKEND_URL is the earlier setting: either
// the simulate function's own modal.run URL or a Flask/Cloud Run base URL.
export function backendUrl(endpoint: 'simulate' | 'cliff'): string | null {
  const base = process.env.CROSSROADS_API_URL;
  if (base) return `${base.replace(/\/$/, '')}/${endpoint}`;
  const legacy = process.env.BACKEND_URL;
  if (!legacy) return null;
  if (legacy.includes('modal.run')) {
    return endpoint === 'simulate' ? legacy : legacy.replace('-simulate.modal.run', '-cliff.modal.run');
  }
  return `${legacy}/api/${endpoint}`;
}
