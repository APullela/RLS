// Peer-to-peer rooms over WebRTC (PeerJS). The host's phone is the room and the referee.

const PREFIX = 'camtag-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeCode() {
  let s = '';
  const r = crypto.getRandomValues(new Uint8Array(5));
  for (const b of r) s += ALPHABET[b % ALPHABET.length];
  return s;
}

export function cleanCode(s) {
  return (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

/**
 * handlers: onHostMsg(fromId, msg)  - host only, a player's message
 *           onServerMsg(msg)        - every device, a message from the host
 *           onLeave(id)             - host only, a player's connection closed
 *           onHostGone()            - players only, lost the host
 */
export class Net {
  constructor(handlers) {
    this.h = handlers;
    this.conns = new Map();
    this.isHost = false;
    this.peer = null;
    this.hostConn = null;
    this.id = null;
    this.code = null;
  }

  host() {
    return new Promise((resolve, reject) => {
      const attempt = (n) => {
        const code = makeCode();
        const peer = new window.Peer(PREFIX + code);
        peer.on('open', (id) => {
          this.peer = peer; this.id = id; this.code = code; this.isHost = true;
          resolve(code);
        });
        peer.on('error', (e) => {
          if (!this.peer) {
            peer.destroy();
            if (e.type === 'unavailable-id' && n < 5) attempt(n + 1);
            else reject(new Error(friendly(e)));
          }
        });
        peer.on('connection', (conn) => this._accept(conn));
        peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
      };
      attempt(0);
    });
  }

  _accept(conn) {
    conn.on('open', () => this.conns.set(conn.peer, conn));
    conn.on('data', (d) => this.h.onHostMsg(conn.peer, d));
    conn.on('close', () => { this.conns.delete(conn.peer); this.h.onLeave(conn.peer); });
    conn.on('error', () => {});
  }

  join(code) {
    return new Promise((resolve, reject) => {
      let done = false;
      const fail = (e) => { if (!done) { done = true; peer.destroy(); reject(e); } };
      const peer = new window.Peer();
      peer.on('open', (id) => {
        this.peer = peer; this.id = id; this.code = code;
        const conn = peer.connect(PREFIX + code, { reliable: true });
        conn.on('open', () => { if (done) return; done = true; this.hostConn = conn; resolve(); });
        conn.on('data', (d) => this.h.onServerMsg(d));
        conn.on('close', () => { if (this.hostConn) this.h.onHostGone(this); });
      });
      peer.on('error', (e) => {
        if (!done) fail(new Error(e.type === 'peer-unavailable' ? 'No game found with that code.' : friendly(e)));
        else if (e.type === 'network' || e.type === 'peer-unavailable') this.h.onHostGone(this);
      });
      setTimeout(() => fail(new Error('Timed out connecting. Check the code and your connection.')), 15000);
    });
  }

  /** A player's message to the referee (the host sends to itself directly). */
  toHost(msg) {
    if (this.isHost) this.h.onHostMsg(this.id, msg);
    else if (this.hostConn?.open) this.hostConn.send(msg);
  }

  sendTo(id, msg) {
    if (id === this.id) { this.h.onServerMsg(msg); return; }
    const c = this.conns.get(id);
    if (c?.open) c.send(msg);
  }

  broadcast(msg) {
    for (const c of this.conns.values()) if (c.open) c.send(msg);
    this.h.onServerMsg(msg);
  }

  destroy() {
    try { this.peer?.destroy(); } catch { /* already gone */ }
  }

  kick(id) {
    const c = this.conns.get(id);
    if (c) { setTimeout(() => c.close(), 300); }
  }
}

function friendly(e) {
  if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error') return 'Could not reach the matchmaking server. Check your internet connection.';
  if (e.type === 'browser-incompatible') return 'This browser does not support peer-to-peer games.';
  return e.message || String(e.type || e);
}

/** Practice: the referee runs on this phone with no network at all. */
export class LocalNet {
  constructor(handlers) {
    this.h = handlers;
    this.isHost = true;
    this.id = 'me';
    this.code = 'SOLO';
    this.conns = new Map();
  }

  toHost(msg) { this.h.onHostMsg(this.id, msg); }
  sendTo(id, msg) { if (id === this.id) this.h.onServerMsg(msg); }
  broadcast(msg) { this.h.onServerMsg(msg); }
  kick() {}
  destroy() {}
}
