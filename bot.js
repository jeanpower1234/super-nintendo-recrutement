'use strict';
/**
 * Met le bot Discord "en ligne" (connexion à la Gateway Discord).
 * Aucune dépendance : utilise le WebSocket intégré à Node.js 22.
 * Le jeton vient uniquement de la variable d'environnement DISCORD_BOT_TOKEN.
 */
const GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json';

function start(token) {
  if (typeof WebSocket === 'undefined') return console.error('Bot : WebSocket indisponible, mets Node.js à jour (>= 22).');
  let ws, hb, seq = null, ackOk = true, retry = 0, stopped = false;

  function connect() {
    ws = new WebSocket(GATEWAY);
    ws.addEventListener('message', (ev) => {
      let p; try { p = JSON.parse(ev.data); } catch { return; }
      if (p.s != null) seq = p.s;
      switch (p.op) {
        case 10: { // Hello : démarre le battement de cœur, puis s'identifie
          const every = p.d.heartbeat_interval;
          clearInterval(hb); ackOk = true;
          setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify({ op: 1, d: seq })), every * Math.random());
          hb = setInterval(() => {
            if (!ackOk) return ws.close(4000, 'no ack');
            ackOk = false; ws.readyState === 1 && ws.send(JSON.stringify({ op: 1, d: seq }));
          }, every);
          ws.send(JSON.stringify({ op: 2, d: {
            token, intents: 0, // 0 = aucun intent privilégié nécessaire pour être en ligne
            properties: { os: process.platform, browser: 'snc-recrutement', device: 'snc-recrutement' },
            presence: { status: 'online', afk: false, activities: [{ name: 'les candidatures', type: 3 }] },
          } }));
          break;
        }
        case 11: ackOk = true; break;
        case 1: ws.send(JSON.stringify({ op: 1, d: seq })); break;
        case 7: case 9: ws.close(4000, 'reconnect'); break;
        case 0: if (p.t === 'READY') { retry = 0; console.log(`✔ Bot en ligne : ${p.d.user.username}`); } break;
      }
    });
    ws.addEventListener('close', (ev) => {
      clearInterval(hb);
      if ([4004, 4010, 4011, 4012, 4013, 4014].includes(ev.code)) {
        stopped = true;
        return console.error(`Bot : connexion refusée par Discord (code ${ev.code}). Vérifie DISCORD_BOT_TOKEN.`);
      }
      if (stopped) return;
      const wait = Math.min(30000, 1000 * 2 ** retry++);
      console.warn(`Bot déconnecté (${ev.code}), nouvelle tentative dans ${wait / 1000}s…`);
      setTimeout(connect, wait);
    });
    ws.addEventListener('error', () => { /* géré par l'événement close */ });
  }
  connect();
}
module.exports = { start };
