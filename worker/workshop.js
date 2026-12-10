const encoder = new TextEncoder();
const catalog = 'https://catalog.demo.redhat.com/api/workshop/';
const mappings = {
  AWS_ACCESS_KEY_ID: 'aws_access_key_id',
  AWS_SECRET_ACCESS_KEY: 'aws_secret_access_key',
  AWS_SESSION_TOKEN: 'aws_session_token',
  AWS_REGION: 'aws_region',
  AWS_DEFAULT_REGION: 'aws_default_region',
  AWS_SANDBOX_ACCOUNT_ID: 'aws_sandbox_account_id',
  OPENSHIFT_API_URL: 'openshift_api_url',
  OPENSHIFT_CONSOLE_URL: 'openshift_console_url',
  OPENSHIFT_CLUSTER_ADMIN_TOKEN: 'openshift_cluster_admin_token',
  OPENSHIFT_API_CA_CERT: 'openshift_api_ca_cert',
};

async function readJson(message, limit) {
  const reader = message.body?.getReader();
  if (!reader) throw new Error('Données absentes');
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new Error('Données trop volumineuses');
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export function bastionAssignment(payload, host) {
  const rows = Object.values(payload?.assignment?.data ?? {});
  const matches = rows.filter(row => typeof row?.bastion_public_hostname === 'string' &&
    row.bastion_public_hostname.toLowerCase() === host.toLowerCase());
  if (matches.length !== 1) return null;
  const row = matches[0];
  const username = row.bastion_ssh_user_name;
  const password = row.bastion_ssh_password;
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(username) ||
      typeof password !== 'string' || !password || password.length > 256 || /[\x00\r\n]/.test(password)) {
    return null;
  }
  const variables = {};
  for (const [name, field] of Object.entries(mappings)) {
    const value = row[field];
    if (typeof value === 'string' && value && !value.includes('\0') && encoder.encode(value).length <= 16384) {
      variables[name] = value;
    }
  }
  variables.AWS_REGION ??= variables.AWS_DEFAULT_REGION;
  variables.AWS_DEFAULT_REGION ??= variables.AWS_REGION;
  return { username, password, variables };
}

export async function lookupWorkshop(request, id, host, headers) {
  const json = (body, status) => Response.json(body, { status, headers });
  if (request.method !== 'PUT') return json({ message: 'Utilise PUT pour consulter une attribution.' }, 405);
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
    return json({ message: 'Une requête JSON est requise.' }, 415);
  }
  let body;
  try {
    const data = await readJson(request, 4096);
    const email = typeof data?.email === 'string' ? data.email.trim() : '';
    const accessPassword = data?.accessPassword;
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof accessPassword !== 'string' || !accessPassword || accessPassword.length > 128 || /[\r\n\0]/.test(accessPassword)) {
      throw new Error('Identifiants invalides');
    }
    body = JSON.stringify({ email, accessPassword });
  } catch {
    return json({ message: 'Vérifie l’adresse e-mail et le mot de passe de l’atelier.' }, 400);
  }
  try {
    const response = await fetch(catalog + id, {
      method: 'PUT', body, redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      const message = {
        400: 'Le catalogue a refusé les identifiants de l’atelier.',
        401: 'Le catalogue a refusé les identifiants de l’atelier.',
        403: 'Le catalogue a refusé les identifiants de l’atelier.',
        404: 'Atelier introuvable.',
        409: 'Aucun siège disponible pour cet atelier.',
        410: 'Cet atelier a expiré.',
        429: 'Le catalogue est occupé. Réessaie dans un instant.',
      }[response.status];
      return json({ message: message ?? 'Le catalogue Red Hat est indisponible.' }, message ? response.status : 502);
    }
    const assignment = bastionAssignment(await readJson(response, 1024 * 1024), host);
    if (!assignment) return json({ message: 'Cette attribution ne correspond pas au bastion SSH configuré.' }, 422);
    return json(assignment, 200);
  } catch {
    return json({ message: 'Impossible de récupérer l’attribution depuis le catalogue Red Hat.' }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = /^\/api\/workshop\/([A-Za-z0-9][A-Za-z0-9_-]{1,63})$/.exec(url.pathname);
    if (!path || url.search) return new Response('Introuvable', { status: 404 });
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', 'X-Content-Type-Options': 'nosniff' };
    const origin = request.headers.get('Origin');
    if (!origin || origin !== env.SITE_ORIGIN) return new Response('Accès refusé', { status: 403, headers });
    headers['Access-Control-Allow-Origin'] = origin;
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...headers, 'Access-Control-Allow-Methods': 'PUT', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' },
      });
    }
    const token = /^Bearer ([a-f0-9]{48})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+opentlc\.com$/i.test(env.SSH_HOST ?? '') ||
        !/^[a-f0-9]{48}$/.test(env.RELAY_TOKEN ?? '')) {
      return Response.json({ message: 'Proxy catalogue indisponible.' }, { status: 503, headers });
    }
    if (!token || !crypto.subtle.timingSafeEqual(encoder.encode(token), encoder.encode(env.RELAY_TOKEN))) {
      return Response.json({ message: 'Code du relais refusé.' }, { status: 403, headers });
    }
    return lookupWorkshop(request, path[1], env.SSH_HOST, headers);
  },
};
