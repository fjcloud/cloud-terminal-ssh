import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './style.css';
import { guestHost, sshNetwork } from './network.js';

const form = document.querySelector('#connection');
const usernameInput = form.elements.username;
const tokenInput = form.elements.relayToken;
const connectButton = document.querySelector('#connect');
const disconnectButton = document.querySelector('#disconnect');
const status = document.querySelector('#status');
const container = document.querySelector('#terminal');
const relayUrl = import.meta.env.VITE_RELAY_URL ?? (import.meta.env.DEV ? 'ws://127.0.0.1:8787/ssh' : '');
const hostKey = import.meta.env.VITE_SSH_HOST_KEY ?? '';
const guestUrl = name => new URL(`${import.meta.env.BASE_URL}guest/${name}`, document.baseURI);

const terminal = new Terminal({
  cursorBlink: true,
  disableStdin: true,
  fontSize: 14,
  lineHeight: 1.18,
  theme: { background: '#09100f', foreground: '#e6eceb', cursor: '#9cddc6' },
});
const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(container);
const observer = new ResizeObserver(() => fit.fit());
observer.observe(container);

let current;
terminal.onResize(({ cols, rows }) => current?.pty?.resize(cols, rows));
terminal.onData(data => {
  const session = current;
  if (session?.pty) void session.pty.write(data).catch(() => { void stop(session); });
});

function setStatus(message, state = 'idle') {
  status.textContent = message;
  status.dataset.state = state;
}

async function getGuestAsset(name) {
  const response = await fetch(guestUrl(name));
  if (!response.ok) throw new Error(`Impossible de charger ${name} (HTTP ${response.status}).`);
  return response;
}

async function getDistro(BaseDisk) {
  const bytes = new Uint8Array(await (await getGuestAsset('alpine.erofs')).arrayBuffer());
  return new BaseDisk({
    size: bytes.length,
    identity: 'alpine-unkernel-0.3.0',
    read: (offset, length) => bytes.subarray(offset, offset + length),
  });
}

async function getPackages() {
  const names = await (await getGuestAsset('packages.json')).json();
  if (!Array.isArray(names) || !names.length || !names.every(name => /^[a-zA-Z0-9._+-]+\.apk$/.test(name))) {
    throw new Error('La liste des paquets OpenSSH est invalide.');
  }
  return Object.fromEntries(await Promise.all(names.map(async name => [
    name, new Uint8Array(await (await getGuestAsset(name)).arrayBuffer()),
  ])));
}

async function stop(session) {
  session.cancelled = true;
  session.network.close();
  if (session.pty) await session.pty.close().catch(() => {});
  if (session.vm) await session.vm.stop();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (current) return;
  if (!relayUrl || !/^ssh-ed25519 [A-Za-z0-9+/]+={0,2}$/.test(hostKey)) {
    setStatus('Configuration du relais manquante', 'error');
    return;
  }
  const username = usernameInput.value;
  const session = {};
  session.network = sshNetwork(relayUrl, tokenInput.value, message => { session.networkError = message; });
  current = session;
  tokenInput.value = '';
  usernameInput.disabled = tokenInput.disabled = connectButton.disabled = true;
  disconnectButton.disabled = false;
  terminal.reset();
  setStatus('Démarrage d’Unkernel…');

  try {
    const [{ BaseDisk, createKernel }, packages] = await Promise.all([import('unkernel/web'), getPackages()]);
    const distro = await getDistro(BaseDisk);
    if (session.cancelled) return;
    session.vm = await createKernel({
      distro, net: session.network,
      mounts: { '/ssh-config': { ...packages, known_hosts: `${guestHost} ${hostKey}\n` } },
    });
    if (session.cancelled) return;
    const install = await session.vm.exec('apk', [
      'add', '--no-network', '--repositories-file', '/dev/null',
      ...Object.keys(packages).map(name => `/ssh-config/${name}`),
    ], { user: 'root', timeout: 60000 });
    if (session.cancelled) return;
    if (install.exitCode !== 0) throw new Error(install.stderr.trim() || 'Installation OpenSSH échouée.');
    session.pty = await session.vm.spawn('ssh', [
      '-tt', '-o', 'UserKnownHostsFile=/ssh-config/known_hosts', '-o', 'StrictHostKeyChecking=yes',
      '-o', 'HostKeyAlgorithms=ssh-ed25519', '-o', 'UpdateHostKeys=no', '-o', 'ConnectTimeout=12',
      '-o', 'ServerAliveInterval=30', '-o', 'NumberOfPasswordPrompts=1', '-l', username, guestHost,
    ], { cols: terminal.cols, rows: terminal.rows, env: { TERM: 'xterm-256color' } });
    if (session.cancelled) return;
    terminal.options.disableStdin = false;
    terminal.focus();
    setStatus('Terminal ouvert', 'active');
    await session.pty.output.pipeTo(new WritableStream({
      write: bytes => new Promise(resolve => terminal.write(bytes, resolve)),
    }));
    const end = await session.pty.ended;
    if (session.networkError) throw new Error(session.networkError);
    if (!session.cancelled && (end.type !== 'exit' || end.code !== 0)) {
      setStatus('Session SSH interrompue', 'error');
    } else {
      setStatus('Session fermée');
    }
  } catch (error) {
    if (!session.cancelled) {
      const message = session.networkError ?? error.message;
      setStatus('Ouverture de session échouée', 'error');
      terminal.writeln(`\r\n${message}`);
    }
  } finally {
    await stop(session).catch(() => {});
    if (status.dataset.state === 'active' || status.textContent === 'Démarrage d’Unkernel…') setStatus('Session fermée');
    terminal.options.disableStdin = true;
    usernameInput.disabled = tokenInput.disabled = connectButton.disabled = false;
    disconnectButton.disabled = true;
    current = undefined;
  }
});

disconnectButton.addEventListener('click', () => {
  if (current) void stop(current).catch(() => {});
});
window.addEventListener('pagehide', () => current?.network.close());
