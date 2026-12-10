import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './style.css';
import sshWasm from './generated/ssh.wasm?url';
import sshRuntime from './generated/wasm_exec.js?url';
import { lookupWorkshop, workshopId } from './workshop.js';

const $ = id => document.getElementById(id);
const form = $('start-form');
const panels = $('panels');
const terminalContainer = $('terminal');
const relayDialog = $('relay-dialog');
const relayCode = $('relay-code');
const relayUrl = import.meta.env.VITE_RELAY_URL ?? '';
const catalogUrl = import.meta.env.VITE_CATALOG_URL ?? '';
const hostKey = import.meta.env.VITE_SSH_HOST_KEY ?? '';
const bastion = 'bastion.ssh';
const workshops = {
  'rosa-ai-app-platform': { title: 'AI developer platform on ROSA', cloud: 'AWS', lab: 'rosa' },
  'aro-ai-app-platform': { title: 'AI developer platform on ARO', cloud: 'Azure', lab: 'aro' },
};

let current;
let active;
let linkedWorkshop;
let loading;
let terminal;
let fit;

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function selectLinkedWorkshop(workshop) {
  linkedWorkshop = workshop;
  const label = `${workshops[workshop].cloud} · ${workshops[workshop].title}`;
  $('workshop').replaceChildren(new Option(label, workshop, true, true));
}

function workshopLink({ workshop, id, terminalOnly = false } = {}) {
  const url = new URL(location.pathname, location.origin);
  const fragment = new URLSearchParams();
  if (workshop) fragment.set('workshop', workshop);
  if (id) fragment.set('id', id);
  if (manual) url.searchParams.set('mode', 'ssh');
  if (terminalOnly && !manual) fragment.set('view', 'terminal');
  url.hash = fragment.toString();
  return url;
}

function selectPanel(panel) {
  panels.classList.toggle('terminal-active', panel === 'terminal');
  $('guide-tab').setAttribute('aria-pressed', String(panel === 'guide'));
  $('terminal-tab').setAttribute('aria-pressed', String(panel === 'terminal'));
  if (panel === 'terminal') {
    fit?.fit();
    terminal?.focus();
  }
}

function openWorkspace(workshop, id) {
  active = { workshop, id };
  const guide = workshops[workshop];
  const hideGuide = terminalOnly || !guide;
  if (guide) selectLinkedWorkshop(workshop);
  if (!hideGuide) {
    const url = `https://fjcloud.github.io/${workshop}/modules/100-setup/lab_1_access_${guide.lab}.html`;
    $('guide').src = url;
    $('guide-link').href = url;
  }
  $('guide-panel').hidden = $('splitter').hidden = hideGuide;
  for (const element of [$('workspace'), panels]) element.classList.toggle('terminal-only', hideGuide);
  $('terminal-link').href = workshopLink({ ...active, terminalOnly: true });
  $('terminal-link').hidden = hideGuide;
  $('setup').hidden = true;
  $('workspace').hidden = $('session-actions').hidden = false;
  $('copy-link').hidden = manual;
  document.title = guide ? `${guide.title} · Cloud Terminal` : 'Cloud Terminal';
  selectPanel(hideGuide ? 'terminal' : 'guide');
  history.replaceState(null, '', workshopLink({ ...active, terminalOnly }));

  if (!terminal) {
    terminal = new Terminal({
      cursorBlink: true, fontSize: 14, lineHeight: 1.18,
      theme: { background: '#151515', foreground: '#f0f0f0' },
    });
    fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(terminalContainer);
    new ResizeObserver(() => fit.fit()).observe(terminalContainer);
  }
  terminal.reset();
  terminal.options.disableStdin = false;
  fit.fit();
}

// Called by the pinned SSH Term build. Only the configured relay receives the code.
globalThis.openBastionWebSocket = url => {
  const session = current;
  if (!session || session.cancelled || url !== relayUrl) throw new Error('Unauthorized SSH relay.');
  const socket = new WebSocket(relayUrl, ['ssh-relay', `key.${session.token}`]);
  session.socket = socket;
  session.token = '';
  return socket;
};

async function loadSshTerm() {
  await import(/* @vite-ignore */ sshRuntime);
  const go = new globalThis.Go();
  const ready = new Promise(resolve => { globalThis.sshApp = { sshIsReady: resolve }; });
  const file = await fetch(sshWasm);
  if (!file.ok) throw new Error(`Could not load SSH Term (HTTP ${file.status}).`);
  const { instance } = await WebAssembly.instantiateStreaming(file, go.importObject);
  await Promise.race([ready, go.run(instance).then(() => { throw new Error('SSH Term stopped.'); })]);
  return globalThis.sshApp.start;
}

function askForRelayCode() {
  relayDialog.returnValue = '';
  relayDialog.showModal();
  return new Promise(resolve => relayDialog.addEventListener('close', () => {
    const value = relayDialog.returnValue === 'connect' ? relayCode.value : '';
    relayCode.value = '';
    resolve(value);
  }, { once: true }));
}

$('relay-form').addEventListener('submit', event => {
  event.preventDefault();
  relayDialog.close('connect');
});
$('relay-cancel').addEventListener('click', () => relayDialog.close());

function stop(session) {
  session.cancelled = true;
  session.lookup?.abort();
  session.socket?.close();
  session.app?.close();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (current) return;
  if (!relayUrl || !/^ssh-ed25519 [A-Za-z0-9+/]+={0,2}$/.test(hostKey) || (!manual && !catalogUrl)) {
    showError('The SSH relay is not configured.');
    return;
  }

  const session = {};
  const workshop = manual ? undefined : $('workshop').value;
  current = session;
  showError('');
  const enabledFields = [...form.elements].filter(field => !field.disabled);
  for (const field of enabledFields) field.disabled = true;
  try {
    const id = manual ? undefined : workshopId($('workshop-id').value);
    if (!manual && !Object.hasOwn(workshops, workshop)) throw new Error('Choose one of the listed workshops.');
    session.token = await askForRelayCode();
    if (!session.token) return;

    let assigned;
    let username = $('username').value;
    if (!manual) {
      let password = $('password').value;
      $('password').value = '';
      $('start').textContent = 'Finding your environment…';
      $('status').textContent = 'Retrieving your assigned workshop environment…';
      session.lookup = new AbortController();
      try {
        assigned = await lookupWorkshop({
          catalogUrl, token: session.token, id, email: $('email').value, password,
          signal: AbortSignal.any([session.lookup.signal, AbortSignal.timeout(20000)]),
        });
      } finally {
        password = '';
      }
      username = assigned.username;
    }
    if (session.cancelled) return;
    $('start').textContent = 'Opening the terminal…';
    $('status').textContent = 'Opening the terminal…';
    loading ??= loadSshTerm().catch(error => {
      loading = undefined;
      throw error;
    });
    const start = await loading;
    if (session.cancelled) return;
    openWorkspace(workshop, id);
    session.app = await start({
      term: terminal,
      endpoints: [{ name: bastion, url: relayUrl }],
      hosts: [{ name: bastion, key: hostKey }],
      autoConnect: { username, hostname: bastion },
      workshop: assigned && { password: assigned.password, variables: assigned.variables },
    });
    assigned = undefined;
    if (session.cancelled) stop(session);
    else $('status').textContent = workshop ? `${workshops[workshop].cloud} · ${workshops[workshop].title}` : 'SSH terminal';
    await session.app.done;
    if (!session.cancelled) $('status').textContent = 'SSH session closed.';
  } catch (error) {
    if (!session.cancelled) {
      const message = String(error?.message ?? error);
      if (active) {
        $('status').textContent = 'The SSH session ended.';
        terminal.writeln(`\r\n${message.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')}`);
      } else {
        showError(message);
        $('status').textContent = 'The workshop could not be opened.';
      }
    }
  } finally {
    session.token = '';
    session.socket?.close();
    if (terminal) terminal.options.disableStdin = true;
    for (const field of enabledFields) field.disabled = false;
    $('start').textContent = manual ? 'Open terminal' : 'Open workshop';
    current = undefined;
  }
});

$('change').addEventListener('click', () => {
  if (current) stop(current);
  $('guide').removeAttribute('src');
  $('workspace').hidden = $('session-actions').hidden = true;
  $('setup').hidden = false;
  $('status').textContent = 'Your workshop, ready in the browser.';
  document.title = 'Cloud Terminal';
  active = undefined;
  history.replaceState(null, '', workshopLink({ workshop: linkedWorkshop, terminalOnly }));
  if (!linkedWorkshop) $('workshop').value = '';
  $('facilitator').hidden = Boolean(manual || linkedWorkshop);
  $('workshop-id').value = $('password').value = '';
  showError('');
  $(manual ? 'username' : linkedWorkshop ? 'workshop-id' : 'workshop').focus();
});

$('copy-link').addEventListener('click', async () => {
  if (!active) return;
  try {
    await navigator.clipboard.writeText(workshopLink(active).href);
    $('status').textContent = 'Workshop link copied. Each participant signs in with their own assigned email and the workshop password.';
    $('copy-link').textContent = 'Link copied';
    setTimeout(() => { $('copy-link').textContent = 'Copy workshop link'; }, 2500);
  } catch {
    $('status').textContent = 'Copy the workshop link from your browser’s address bar.';
  }
});

for (const panel of ['guide', 'terminal']) {
  $(`${panel}-tab`).addEventListener('click', () => selectPanel(panel));
}

const splitter = $('splitter');
function resize(value) {
  const width = Math.max(25, Math.min(75, value));
  panels.style.setProperty('--guide-width', `${width}%`);
  splitter.setAttribute('aria-valuenow', String(Math.round(width)));
}
splitter.addEventListener('keydown', event => {
  const value = Number(splitter.getAttribute('aria-valuenow'));
  const next = { ArrowLeft: value - 5, ArrowRight: value + 5, Home: 25, End: 75 }[event.key];
  if (next !== undefined) { event.preventDefault(); resize(next); }
});
splitter.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  splitter.setPointerCapture(event.pointerId);
  panels.classList.add('resizing');
});
splitter.addEventListener('pointermove', event => {
  if (!splitter.hasPointerCapture(event.pointerId)) return;
  const bounds = panels.getBoundingClientRect();
  resize((event.clientX - bounds.left) / bounds.width * 100);
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  splitter.addEventListener(event, () => panels.classList.remove('resizing'));
}

const incoming = new URL(location.href);
const initial = new URLSearchParams(incoming.hash.slice(1));
const manual = incoming.searchParams.get('mode') === 'ssh';
const terminalOnly = manual || initial.get('view') === 'terminal';
const requestedWorkshop = initial.get('workshop') ?? incoming.searchParams.get('workshop');
const requestedId = initial.get('id') ?? incoming.searchParams.get('id');
$('facilitator').hidden = manual || requestedWorkshop !== null || requestedId !== null;
if (manual) {
  for (const element of form.querySelectorAll('[data-workshop-field]')) {
    element.hidden = true;
    if ('disabled' in element) element.disabled = true;
  }
  $('manual-fields').hidden = $('username').disabled = false;
  $('setup-title').textContent = 'Open an SSH terminal';
  $('setup-description').textContent = 'Use the SSH user and access details supplied by your facilitator.';
  $('start').textContent = 'Open terminal';
} else {
  if (Object.hasOwn(workshops, requestedWorkshop)) selectLinkedWorkshop(requestedWorkshop);
  else if (requestedWorkshop !== null) showError('Choose one of the listed workshops.');
  if (requestedId !== null) {
    try { $('workshop-id').value = workshopId(requestedId); }
    catch (error) { showError(error.message); }
  }
}
history.replaceState(null, '', workshopLink({ workshop: linkedWorkshop, id: $('workshop-id').value, terminalOnly }));
window.addEventListener('hashchange', () => location.reload());
window.addEventListener('pagehide', () => current?.socket?.close());
