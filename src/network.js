export const guestHost = 'bastion.ssh';
const guestAddress = '198.18.0.1';
const missingHost = () => Object.assign(new Error('Hôte inconnu'), { code: 'ENOTFOUND' });
const receiveLimit = 8 * 1024 * 1024;

export function sshNetwork(url, token, onError) {
  const connections = new Set();
  return {
    async lookup(name) {
      if (name !== guestHost) throw missingHost();
      return [guestAddress];
    },
    connect({ host, port }, events) {
      if ((host !== guestHost && host !== guestAddress) || port !== 22) throw missingHost();
      const socket = new WebSocket(url, ['ssh-relay', `key.${token}`]);
      socket.binaryType = 'arraybuffer';
      const queue = [];
      let queuedBytes = 0;
      let paused = false;
      let destroyed = false;
      let drainTimer;
      let open = false;
      let closeEvent;

      function finish(error) {
        if (destroyed) return;
        connection.destroy();
        if (error) onError(error.message);
        else events.onEnd();
        events.onClose(error);
      }

      const connection = {
        get buffered() { return socket.bufferedAmount; },
        write(bytes) {
          if (destroyed || socket.readyState !== WebSocket.OPEN) return;
          socket.send(bytes);
          drainTimer ??= setInterval(() => {
            if (socket.bufferedAmount === 0) {
              clearInterval(drainTimer);
              drainTimer = undefined;
            }
            events.onDrain();
          }, 20);
        },
        end() { socket.close(); },
        destroy() {
          if (destroyed) return;
          destroyed = true;
          connections.delete(connection);
          clearInterval(drainTimer);
          queue.length = 0;
          socket.close();
        },
        pause() { paused = true; },
        resume() {
          paused = false;
          while (!destroyed && !paused && queue.length) {
            const bytes = queue.shift();
            queuedBytes -= bytes.byteLength;
            events.onData(bytes);
          }
          if (closeEvent && !queue.length) finish(closeEvent.error);
        },
      };
      connections.add(connection);
      socket.addEventListener('open', () => {
        open = true;
        if (!destroyed) events.onConnect();
      });
      socket.addEventListener('message', ({ data }) => {
        if (destroyed) return;
        const bytes = new Uint8Array(data);
        if (!paused) return events.onData(bytes);
        queuedBytes += bytes.byteLength;
        if (queuedBytes > receiveLimit) return finish(new Error('Le tampon de réception est plein.'));
        queue.push(bytes);
      });
      socket.addEventListener('close', ({ code }) => {
        const error = code === 1000 ? null : new Error(open
          ? 'La connexion au relais a été interrompue.'
          : 'Le relais SSH est inaccessible ou le code du relais a été refusé.');
        closeEvent = { error };
        if (!queue.length) finish(error);
      });
      return connection;
    },
    close() {
      for (const connection of connections) connection.destroy();
    },
  };
}
