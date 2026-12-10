export function workshopId(raw) {
  const value = raw.trim();
  const pattern = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;
  if (pattern.test(value)) return value;
  try {
    const url = new URL(value);
    const path = /^\/workshop\/([^/]+)\/?$/.exec(url.pathname);
    if (url.origin === 'https://catalog.demo.redhat.com' && !url.username && !url.password &&
        !url.search && !url.hash && path && pattern.test(path[1])) return path[1];
  } catch { /* The same message also covers invalid URLs. */ }
  throw new Error('Saisis un identifiant d’atelier ou un lien catalog.demo.redhat.com/workshop/…');
}

export async function lookupWorkshop({ catalogUrl, token, id, email, password, signal }) {
  const endpoint = new URL(`/api/workshop/${id}`, catalogUrl);
  const response = await fetch(endpoint, {
    method: 'PUT', cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, accessPassword: password }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Impossible de récupérer l’attribution de l’atelier.');
  if (typeof result.username !== 'string' || typeof result.password !== 'string' || !result.variables) {
    throw new Error('Le relais a renvoyé une attribution invalide.');
  }
  return result;
}
