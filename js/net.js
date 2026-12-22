// Peer-to-peer rooms over WebRTC (PeerJS). The host's phone is the room and the referee.

const PREFIX = 'camtag-v2-'; // v2: colours are any hue (72 of them), not six
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// PeerJS's own relay (TURN) servers no longer exist, so phones must reach each other directly.
// Several STUN providers, in case a network blocks one of them.
const PEER_OPTS = {
  config: {
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ],
  },
};

export const LINK_FAILED = "Found the game, but your phone couldn't link to the host's. Some mobile networks block this: have the host turn on their phone's hotspot, join it, then try again.";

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
        const peer = new window.Peer(PREFIX + code, PEER_OPTS);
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
      let found = false;  // reached the matchmaking server, and no "no such game" came back
      const fail = (e) => { if (!done) { done = true; peer.destroy(); reject(e); } };
      const peer = new window.Peer(PEER_OPTS);
      peer.on('open', (id) => {
        this.peer = peer; this.id = id; this.code = code;
        found = true;
        const conn = peer.connect(PREFIX + code, { reliable: true });
        conn.on('iceStateChanged', (s) => { if (s === 'failed') fail(new Error(LINK_FAILED)); });
        conn.on('error', (e) => { if (e?.type === 'negotiation-failed') fail(new Error(LINK_FAILED)); });
        conn.on('open', () => { if (done) return; done = true; this.hostConn = conn; resolve(); });
        conn.on('data', (d) => this.h.onServerMsg(d));
        conn.on('close', () => { if (this.hostConn) this.h.onHostGone(this); });
      });
      peer.on('error', (e) => {
        if (!done) fail(new Error(e.type === 'peer-unavailable' ? 'No game found with that code.' : e.type === 'negotiation-failed' ? LINK_FAILED : friendly(e)));
        else if (e.type === 'network' || e.type === 'peer-unavailable') this.h.onHostGone(this);
      });
      setTimeout(() => fail(new Error(found ? LINK_FAILED : 'Timed out reaching the matchmaking server. Check your internet connection.')), 15000);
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
