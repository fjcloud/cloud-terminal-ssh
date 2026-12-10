import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './style.css';

const form = document.querySelector('#connection');
const usernameInput = form.elements.username;
const tokenInput = form.elements.relayToken;
const connectButton = document.querySelector('#connect');
const disconnectButton = document.querySelector('#disconnect');
const status = document.querySelector('#status');
const container = document.querySelector('#terminal');
const relayUrl = import.meta.env.VITE_RELAY_URL ?? (import.meta.env.DEV ? 'ws://127.0.0.1:8787/ssh' : '');
const hostKey = import.meta.env.VITE_SSH_HOST_KEY ?? '';
const bastion = 'bastion.ssh';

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
new ResizeObserver(() => fit.fit()).observe(container);

let current;
let loading;

function setStatus(message, state = 'idle') {
  status.textContent = message;
  status.dataset.state = state;
}

// Called by the pinned SSH Term build. The relay code is used only for the configured WebSocket.
globalThis.openBastionWebSocket = url => {
  const session = current;
  if (!session || session.cancelled || url !== relayUrl) throw new Error('Relais SSH non autorisé.');
  const socket = new WebSocket(relayUrl, ['ssh-relay', `key.${session.token}`]);
  session.socket = socket;
  session.token = '';
  return socket;
};

async function loadSshTerm() {
  const asset = name => new URL(`sshterm/${name}`, document.baseURI);
  await import(/* @vite-ignore */ asset('wasm_exec.js').href);
  const go = new globalThis.Go();
  const ready = new Promise(resolve => { globalThis.sshApp = { sshIsReady: resolve }; });
  const file = await fetch(asset('ssh.wasm'));
  if (!file.ok) throw new Error(`Impossible de charger SSH Term (HTTP ${file.status}).`);
  const { instance } = await WebAssembly.instantiateStreaming(file, go.importObject);
  await Promise.race([ready, go.run(instance).then(() => { throw new Error('SSH Term s’est arrêté.'); })]);
  return globalThis.sshApp.start;
}

function stop(session) {
  session.cancelled = true;
  session.socket?.close();
  session.app?.close();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (current) return;
  if (!relayUrl || !/^ssh-ed25519 [A-Za-z0-9+/]+={0,2}$/.test(hostKey)) {
    setStatus('Configuration du relais manquante', 'error');
    return;
  }
  const username = usernameInput.value;
  const session = { token: tokenInput.value };
  current = session;
  tokenInput.value = '';
  usernameInput.disabled = tokenInput.disabled = connectButton.disabled = true;
  disconnectButton.disabled = false;
  terminal.reset();
  setStatus('Chargement de SSH Term…');

  try {
    loading ??= loadSshTerm().catch(error => {
      loading = undefined;
      throw error;
    });
    const start = await loading;
    if (session.cancelled) return;
    terminal.options.disableStdin = false;
    session.app = await start({
      term: terminal,
      endpoints: [{ name: bastion, url: relayUrl }],
      hosts: [{ name: bastion, key: hostKey }],
      autoConnect: { username, hostname: bastion },
    });
    if (session.cancelled) stop(session);
    else setStatus('Terminal ouvert', 'active');
    await session.app.done;
  } catch (error) {
    if (!session.cancelled) {
      setStatus('Session SSH interrompue', 'error');
      terminal.writeln(`\r\n${String(error?.message ?? error).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')}`);
    }
  } finally {
    session.token = '';
    session.socket?.close();
    if (status.dataset.state !== 'error') setStatus('Session fermée');
    terminal.options.disableStdin = true;
    usernameInput.disabled = tokenInput.disabled = connectButton.disabled = false;
    disconnectButton.disabled = true;
    current = undefined;
  }
});

disconnectButton.addEventListener('click', () => {
  if (current) stop(current);
});
window.addEventListener('pagehide', () => current?.socket?.close());
