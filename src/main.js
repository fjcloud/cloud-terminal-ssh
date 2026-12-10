import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './style.css';
import { lookupWorkshop, workshopId } from './workshop.js';

const form = document.querySelector('#connection');
const usernameInput = form.elements.username;
const workshopPanel = document.querySelector('#workshop');
const workshopFields = document.querySelector('#workshop-fields');
const workshopInput = form.elements.workshopId;
const guideInput = form.elements.guide;
const workspace = document.querySelector('#workspace');
const guidePanel = document.querySelector('#guide-panel');
const guideFrame = document.querySelector('#guide');
const guideLink = document.querySelector('#guide-link');
const guides = {
  'rosa-ai-app-platform': 'https://fjcloud.github.io/rosa-ai-app-platform/modules/100-setup/lab_1_access_rosa.html',
  'aro-ai-app-platform': 'https://fjcloud.github.io/aro-ai-app-platform/modules/100-setup/lab_1_access_aro.html',
};
const workshopEmail = form.elements.workshopEmail;
const workshopPassword = form.elements.workshopPassword;
const manualUser = document.querySelector('#manual-user');
const hint = document.querySelector('#hint');
const copyButton = document.querySelector('#copy-workshop');
const tokenInput = form.elements.relayToken;
const connectButton = document.querySelector('#connect');
const disconnectButton = document.querySelector('#disconnect');
const status = document.querySelector('#status');
const container = document.querySelector('#terminal');
const relayUrl = import.meta.env.VITE_RELAY_URL ?? (import.meta.env.DEV ? 'ws://127.0.0.1:8787/ssh' : '');
const catalogUrl = import.meta.env.VITE_CATALOG_URL ?? (import.meta.env.DEV ? 'http://127.0.0.1:8788' : '');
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
  session.lookup?.abort();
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
  const session = { token: tokenInput.value };
  const useWorkshop = workshopPanel.open;
  let password = workshopPassword.value;
  const email = workshopEmail.value;
  current = session;
  tokenInput.value = workshopPassword.value = '';
  updateForm();
  terminal.reset();

  try {
    let username = usernameInput.value;
    let assigned;
    if (useWorkshop) {
      if (!catalogUrl) throw new Error('Proxy catalogue non configuré.');
      const id = workshopId(workshopInput.value);
      session.lookup = new AbortController();
      setStatus('Récupération du siège de l’atelier…');
      assigned = await lookupWorkshop({
        catalogUrl, token: session.token, id, email, password,
        signal: AbortSignal.any([session.lookup.signal, AbortSignal.timeout(20000)]),
      });
      password = '';
      username = assigned.username;
    }
    if (session.cancelled) return;
    setStatus('Chargement de SSH Term…');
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
      workshop: assigned && { password: assigned.password, variables: assigned.variables },
    });
    assigned = undefined;
    if (session.cancelled) stop(session);
    else setStatus('Terminal ouvert', 'active');
    await session.app.done;
  } catch (error) {
    if (!session.cancelled) {
      setStatus('Session SSH interrompue', 'error');
      terminal.writeln(`\r\n${String(error?.message ?? error).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')}`);
    }
  } finally {
    password = '';
    session.token = '';
    session.socket?.close();
    if (status.dataset.state !== 'error') setStatus('Session fermée');
    terminal.options.disableStdin = true;
    current = undefined;
    updateForm();
  }
});

disconnectButton.addEventListener('click', () => {
  if (current) stop(current);
});
window.addEventListener('pagehide', () => current?.socket?.close());

function updateForm() {
  const busy = Boolean(current);
  const workshop = workshopPanel.open;
  usernameInput.disabled = busy || workshop;
  manualUser.hidden = workshop;
  workshopFields.disabled = busy || !workshop;
  tokenInput.disabled = connectButton.disabled = busy;
  disconnectButton.disabled = !busy;
  connectButton.textContent = workshop ? 'Ouvrir l’atelier' : 'Ouvrir la session';
  const guide = workshop && guides[guideInput.value];
  guidePanel.hidden = !guide;
  workspace.toggleAttribute('data-split', Boolean(guide));
  if (guide && guideFrame.getAttribute('src') !== guide) {
    guideFrame.src = guide;
    guideLink.href = guide;
  }
  hint.textContent = workshop
    ? 'Le terminal charge les variables attribuées par le catalogue dans la session SSH.'
    : 'Saisis le mot de passe SSH dans le terminal lorsque SSH Term le demande.';
}

const initial = new URL(location.href);
const fragment = new URLSearchParams(initial.hash.slice(1));
const linkedId = fragment.get('id') ?? initial.searchParams.get('id');
const linkedGuide = fragment.get('workshop') ?? initial.searchParams.get('workshop');
if (Object.hasOwn(guides, linkedGuide)) guideInput.value = linkedGuide;
if (linkedId) {
  try {
    workshopInput.value = workshopId(linkedId);
  } catch (error) {
    setStatus(error.message, 'error');
  }
}
workshopPanel.open = Boolean(linkedId || guideInput.value);
workshopPanel.addEventListener('toggle', updateForm);
guideInput.addEventListener('change', updateForm);
updateForm();

function workshopLink() {
  const url = new URL(location.pathname, location.origin);
  const link = new URLSearchParams();
  if (guideInput.value) link.set('workshop', guideInput.value);
  if (workshopInput.value) link.set('id', workshopId(workshopInput.value));
  url.hash = link.toString();
  return url;
}
history.replaceState(null, '', workshopLink());

copyButton.addEventListener('click', async () => {
  try {
    const url = workshopLink();
    if (!url.hash) throw new Error('Choisis un guide ou renseigne un identifiant d’atelier.');
    await navigator.clipboard.writeText(url.href);
    setStatus('Lien de l’atelier copié');
  } catch (error) {
    setStatus(error.message, 'error');
  }
});
