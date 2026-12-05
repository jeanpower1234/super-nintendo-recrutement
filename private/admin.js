'use strict';
// Interface d'administration. Ce fichier n'est servi par le serveur qu'à un administrateur authentifié,
// et chaque appel /api/admin/* est de nouveau vérifié côté serveur.
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
let ME = null, pending = 0;
const ROLE_LABEL = { animateur: 'Animateur', helper: 'Helper', moderateur: 'Modérateur' };
const ST_LABEL = { pending: 'En attente', accepted: 'Acceptée', refused: 'Refusée' };
const fmt = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}
function toast(msg, type) { const t = h('div', { class: 'toast ' + (type === 'error' ? 'error' : '') }, msg); $('#toasts').append(t); setTimeout(() => t.remove(), 4500); }
async function api(path, opts = {}) {
  const o = { method: opts.method || 'GET', headers: { 'X-CSRF-Token': ME ? ME.csrf : '' }, credentials: 'same-origin' };
  if (opts.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
  const r = await fetch(path, o);
  let d = {}; try { d = await r.json(); } catch { /* vide */ }
  if (!r.ok) throw new Error(d.error || 'Erreur (' + r.status + ')');
  if (typeof d.pendingCount === 'number') { pending = d.pendingCount; renderSide(); }
  return d;
}
function confirmModal(title, text, label, fn) {
  const close = () => m.remove();
  const ok = h('button', { class: 'btn danger', onclick: async () => { ok.disabled = true; try { await fn(); } finally { close(); } } }, label);
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', onclick: (e) => e.target === m && close() },
    h('div', { class: 'box' }, h('h3', {}, title), h('p', {}, text), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), ok)));
  document.body.append(m); ok.focus();
}

const MENU = [['dashboard', 'Tableau de bord'], ['candidatures', 'Candidatures'], ['en-attente', 'En attente'], ['acceptees', 'Acceptées'], ['refusees', 'Refusées'], ['parametres', 'Paramètres']];
function currentRoute() { return (location.hash.replace(/^#\/?/, '') || 'dashboard'); }
function renderSide() {
  const cur = currentRoute().split('/')[0];
  $('#side').replaceChildren(...MENU.map(([k, l]) => h('a', { href: '#/' + k, class: cur === k || (cur === 'candidature' && k === 'candidatures') ? 'active' : '' }, l,
    k === 'en-attente' && pending > 0 ? h('span', { class: 'badge' }, String(pending)) : null)));
}

function viewDashboard(s) {
  const st = (n, l, c) => h('div', { class: 'stat ' + (c || '') }, h('b', {}, String(n)), h('span', {}, l));
  return h('div', { class: 'view' }, h('h1', {}, 'Tableau de bord'), h('br'), h('div', { class: 'stats' },
    st(s.total, 'Candidatures au total'), st(s.animateur, 'Animateur'), st(s.helper, 'Helper'), st(s.moderateur, 'Modérateur'),
    st(s.pending, 'En attente', 'pending'), st(s.accepted, 'Acceptées', 'accepted'), st(s.refused, 'Refusées', 'refused')));
}

async function viewList(title, fixedStatus) {
  const f = { role: '', status: fixedStatus || '' };
  const box = h('div'), chips = h('div', { class: 'chips' });
  const defs = [['Toutes', null, null], ['Animateurs', 'role', 'animateur'], ['Helpers', 'role', 'helper'], ['Modérateurs', 'role', 'moderateur']];
  if (!fixedStatus) defs.push(['En attente', 'status', 'pending'], ['Acceptées', 'status', 'accepted'], ['Refusées', 'status', 'refused']);
  async function load() {
    chips.replaceChildren(...defs.map(([l, k, v]) => h('button', { class: 'chip' + ((!k && !f.role && (!f.status || fixedStatus)) || (k && f[k] === v) ? ' on' : ''), onclick: () => {
      if (!k) { f.role = ''; if (!fixedStatus) f.status = ''; } else f[k] = f[k] === v ? '' : v; load();
    } }, l)));
    const q = new URLSearchParams(); if (f.role) q.set('role', f.role); if (f.status) q.set('status', f.status);
    try {
      const d = await api('/api/admin/applications?' + q);
      box.replaceChildren(d.applications.length ? h('div', { class: 'tablewrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['Candidat', 'Poste', 'Date', 'Statut'].map((t) => h('th', {}, t)))),
        h('tbody', {}, d.applications.map((a) => h('tr', { tabindex: '0', onclick: () => { location.hash = '#/candidature/' + a.id; }, onkeydown: (e) => e.key === 'Enter' && (location.hash = '#/candidature/' + a.id) },
          h('td', {}, h('div', { class: 'who' }, h('img', { src: a.avatar, alt: '', width: 36, height: 36 }), a.username)),
          h('td', {}, a.roleLabel), h('td', {}, fmt(a.createdAt)), h('td', {}, h('span', { class: 'st ' + a.status }, ST_LABEL[a.status]))))))) : h('div', { class: 'empty' }, 'Aucune candidature.'));
    } catch (e) { toast(e.message, 'error'); }
  }
  const v = h('div', { class: 'view' }, h('h1', {}, title), h('br'), chips, box);
  await load(); return v;
}

async function viewDetail(id) {
  const a = await api('/api/admin/applications/' + id);
  const stEl = h('span', { class: 'st ' + a.status }, ST_LABEL[a.status]);
  const setStatus = async (s) => { try {
    const r = await api(`/api/admin/applications/${id}/status`, { method: 'PATCH', body: { status: s } }); stEl.className = 'st ' + s; stEl.textContent = ST_LABEL[s];
    const b = r.bot, extra = b ? [b.role ? 'rôle : ' + b.role : '', b.dm ? 'MP : ' + (b.dm === 'ok' ? 'envoyé' : 'impossible (MP fermés ?)') : ''].filter(Boolean).join(' · ') : '';
    toast('Statut : ' + ST_LABEL[s] + (extra ? ' — ' + extra : ''), b && (b.dm === 'échec' || b.role === 'échec') ? 'error' : undefined);
  } catch (e) { toast(e.message, 'error'); } };
  const note = h('textarea', { maxlength: 4000, 'aria-label': 'Note privée' }); note.value = a.note;
  const sections = [];
  for (const x of a.answers) { let s = sections.find((z) => z.t === x.s); if (!s) sections.push(s = { t: x.s, items: [] }); s.items.push(x); }
  return h('div', { class: 'view detail' },
    h('a', { class: 'btn sm ghost', href: '#/candidatures' }, '← Retour'),
    h('div', { class: 'dhead' }, h('img', { src: a.avatar, alt: '' }), h('div', {}, h('h1', {}, a.username), h('div', { class: 'meta' }, 'Identifiant Discord : ', h('code', {}, a.discordId)),
      h('div', { class: 'meta' }, 'Poste : ', h('strong', {}, a.roleLabel), ' · Envoyée le ', fmt(a.createdAt)), h('div', {}, 'Statut : ', stEl))),
    h('div', { class: 'actbar' }, h('button', { class: 'btn ok', onclick: () => setStatus('accepted') }, 'ACCEPTER'), h('button', { class: 'btn danger', onclick: () => setStatus('refused') }, 'REFUSER'), h('button', { class: 'btn warn', onclick: () => setStatus('pending') }, 'METTRE EN ATTENTE')),
    sections.map((s) => h('section', { class: 'ans' }, h('h3', {}, s.t), h('dl', {}, s.items.map((x) => [h('dt', {}, x.q), h('dd', { class: x.a ? '' : 'none' }, x.a || 'Non renseigné')])))),
    h('section', { class: 'ans note' }, h('h3', {}, 'Note privée (administrateurs uniquement)'), h('br'), note, h('br'), h('br'),
      h('button', { class: 'btn sm', onclick: async () => { try { await api(`/api/admin/applications/${id}/note`, { method: 'PATCH', body: { note: note.value } }); toast('Note enregistrée.'); } catch (e) { toast(e.message, 'error'); } } }, 'Enregistrer la note')),
    h('div', { class: 'actbar' }, h('button', { class: 'btn danger', onclick: () => confirmModal('Supprimer la candidature', `Supprimer définitivement la candidature de ${a.username} ? Cette action est irréversible.`, 'SUPPRIMER', async () => {
      try { await api('/api/admin/applications/' + id, { method: 'DELETE' }); toast('Candidature supprimée.'); location.hash = '#/candidatures'; } catch (e) { toast(e.message, 'error'); }
    }) }, 'SUPPRIMER LA CANDIDATURE')));
}

async function viewSettings() {
  const s = await api('/api/admin/settings');
  const boxes = {};
  const msg = h('textarea', { maxlength: 300, placeholder: 'Message affiché en haut de la page d\'accueil (facultatif)' }); msg.value = s.message;
  return h('div', { class: 'view' }, h('h1', {}, 'Paramètres du recrutement'), h('br'),
    h('div', { class: 'ans' }, h('h3', {}, 'Postes ouverts'), h('div', { class: 'toggles' }, Object.entries(ROLE_LABEL).map(([k, l]) =>
      h('label', { class: 'toggle' }, h('span', {}, 'Recrutement ' + l), boxes[k] = h('input', { type: 'checkbox', checked: s.open[k] })))),
      h('h3', {}, 'Message d\'annonce'), h('br'), msg, h('br'), h('br'),
      h('button', { class: 'btn sm', onclick: async () => {
        try { await api('/api/admin/settings', { method: 'PUT', body: { open: Object.fromEntries(Object.keys(boxes).map((k) => [k, boxes[k].checked])), message: msg.value } }); toast('Paramètres enregistrés.'); } catch (e) { toast(e.message, 'error'); }
      } }, 'Enregistrer')),
    h('div', { class: 'ans' }, h('h3', {}, 'Administrateurs autorisés'), h('p', { class: 'meta' }, 'Définis dans la variable ADMIN_DISCORD_IDS du fichier .env (modifiable uniquement sur le serveur) :'),
      h('p', {}, s.adminIds.map((i) => h('code', {}, i + ' ')))));
}

async function route() {
  renderSide();
  const [r, arg] = currentRoute().split('/');
  app.replaceChildren(h('div', { class: 'spinner' }));
  try {
    let v;
    if (r === 'dashboard') v = viewDashboard(await api('/api/admin/stats'));
    else if (r === 'candidatures') v = await viewList('Candidatures');
    else if (r === 'en-attente') v = await viewList('Candidatures en attente', 'pending');
    else if (r === 'acceptees') v = await viewList('Candidatures acceptées', 'accepted');
    else if (r === 'refusees') v = await viewList('Candidatures refusées', 'refused');
    else if (r === 'parametres') v = await viewSettings();
    else if (r === 'candidature' && /^\d+$/.test(arg || '')) v = await viewDetail(arg);
    else v = h('div', { class: 'empty' }, 'Page introuvable.');
    app.replaceChildren(v);
  } catch (e) { app.replaceChildren(h('div', { class: 'notice' }, e.message)); }
}
(async () => {
  const r = await fetch('/api/me', { credentials: 'same-origin' }); ME = await r.json();
  if (!ME.isAdmin) return location.replace('/');
  pending = ME.pendingCount || 0;
  $('#burger').addEventListener('click', () => { const o = $('#nav').classList.toggle('open'); $('#burger').setAttribute('aria-expanded', o); });
  window.addEventListener('hashchange', route); route();
})();
