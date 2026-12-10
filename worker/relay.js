import { connect } from 'cloudflare:sockets';

const protocol = 'ssh-relay';
const maxPending = 1024 * 1024;
const tokenFormat = /^[a-f0-9]{48}$/;
const allowedHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+opentlc\.com$/i;
const encoder = new TextEncoder();

export default {
  async fetch(request, env, context) {
    if (new URL(request.url).pathname !== '/ssh') return new Response('Introuvable', { status: 404 });
    const origin = request.headers.get('Origin');
    if (!origin || origin !== env.SITE_ORIGIN) {
      return new Response('Accès refusé', { status: 403, headers: { Vary: 'Origin' } });
    }
    const cors = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' },
      });
    }
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket requis', { status: 426, headers: cors });
    }
    if (!allowedHost.test(env.SSH_HOST ?? '') || !tokenFormat.test(env.RELAY_TOKEN ?? '')) {
      return new Response('Relais indisponible', { status: 503, headers: cors });
    }
    const protocols = request.headers.get('Sec-WebSocket-Protocol')?.split(',').map(p => p.trim());
    const token = protocols?.find(p => p.startsWith('key.'))?.slice(4) ?? '';
    if (!protocols?.includes(protocol) || !tokenFormat.test(token) ||
        !crypto.subtle.timingSafeEqual(encoder.encode(token), encoder.encode(env.RELAY_TOKEN))) {
      return new Response('Accès refusé', { status: 403, headers: cors });
    }

    const tcp = connect({ hostname: env.SSH_HOST, port: 22 });
    const timeout = setTimeout(() => { void tcp.close().catch(() => {}); }, 10000);
    try {
      await tcp.opened;
    } catch {
      return new Response('Bastion inaccessible', { status: 502, headers: cors });
    } finally {
      clearTimeout(timeout);
    }

    const [client, server] = Object.values(new WebSocketPair());
    server.binaryType = 'arraybuffer';
    server.accept();
    const writer = tcp.writable.getWriter();
    let pending = 0;
    let writes = Promise.resolve();
    let closed = false;

    function close(code, reason) {
      if (closed) return;
      closed = true;
      if (server.readyState === WebSocket.OPEN) server.close(code, reason);
      void tcp.close().catch(() => {});
    }

    server.addEventListener('message', ({ data }) => {
      if (closed) return;
      if (!(data instanceof ArrayBuffer)) return close(1003, 'Données binaires requises');
      if (pending + data.byteLength > maxPending) return close(1009, 'File pleine');
      pending += data.byteLength;
      writes = writes.then(async () => {
        if (!closed) await writer.write(new Uint8Array(data));
      }).catch(() => close(1011, 'Connexion SSH interrompue')).finally(() => {
        pending -= data.byteLength;
      });
    });
    server.addEventListener('close', () => close(1000, 'Session fermée'));
    server.addEventListener('error', () => close(1011, 'WebSocket interrompu'));

    context.waitUntil((async () => {
      try {
        for await (const chunk of tcp.readable) {
          if (closed) break;
          server.send(chunk);
        }
        close(1000, 'Session fermée');
      } catch {
        close(1011, 'Connexion SSH interrompue');
      }
    })());
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { ...cors, 'Sec-WebSocket-Protocol': protocol },
    });
  },
};
