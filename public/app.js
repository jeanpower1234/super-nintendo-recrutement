  'use strict';
// Site public — tout le contenu dynamique est construit avec textContent (aucun innerHTML avec des données).
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
let ME = null;
const ICONS = { animateur: '🎮', helper: '🛟', moderateur: '🛡️' };

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}

function toast(msg, type = 'ok') {
  const t = h('div', { class: 'toast ' + (type === 'error' ? 'error' : ''), role: 'status' }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 5000);
}

async function api(path, opts = {}) {
  const o = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (ME && ME.csrf) o.headers['X-CSRF-Token'] = ME.csrf;
  if (opts.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
  const r = await fetch(path, o);
  let data = {}; try { data = await r.json(); } catch { /* vide */ }
  if (!r.ok) throw Object.assign(new Error(data.error || 'Une erreur est survenue.'), { status: r.status, fields: data.fields });
  return data;
}

async function loadMe() { ME = await api('/api/me'); renderNav(); }

// ---------- Navigation ----------
function go(path) { history.pushState({}, '', path); route(); window.scrollTo({ top: 0 }); }

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  e.preventDefault(); $('#nav').classList.remove('open'); go(a.getAttribute('href'));
});

window.addEventListener('popstate', route);

$('#burger').addEventListener('click', () => {
  const open = $('#nav').classList.toggle('open');
  $('#burger').setAttribute('aria-expanded', open);
});

function loginHref(next) { return '/auth/discord?next=' + encodeURIComponent(next || '/postuler'); }

function renderNav() {
  const nav = $('#nav'); nav.replaceChildren();
  nav.append(h('a', { href: '/', 'data-link': true }, 'Accueil'), h('a', { href: '/#postes', 'data-link': true }, 'Postes'), h('a', { href: '/postuler', 'data-link': true }, 'Postuler'));
  // Le menu ADMINISTRATION n'est ajouté que si le serveur confirme que la session est celle d'un administrateur.
  if (ME.isAdmin) nav.append(h('a', { class: 'admin-link', href: '/administration' }, 'ADMINISTRATION', ME.pendingCount > 0 ? h('span', { class: 'badge', title: 'Candidatures en attente' }, String(ME.pendingCount)) : null));
  if (ME.user) {
    nav.append(h('div', { class: 'userchip' }, h('img', { src: ME.user.avatar, alt: '', width: 30, height: 30 }), h('span', {}, ME.user.username)),
      h('button', { class: 'link', onclick: logout }, 'Déconnexion'));
  } else nav.append(h('a', { class: 'btn sm discord', href: loginHref(location.pathname) }, 'Se connecter avec Discord'));
}

async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch { /* ignoré */ }
  await loadMe(); toast('Tu es déconnecté.'); go('/');
}

// ---------- Composants ----------
function roleCard(key, { big, cta }) {
  const r = ME.roles[key], open = ME.settings.open[key];
  return h('article', { class: 'card role' + (big ? ' big' : '') + (open ? '' : ' closed') },
    h('div', { class: 'ico', 'aria-hidden': 'true' }, ICONS[key]), h('h3', {}, r.label), h('p', {}, r.desc), h('div', { class: 'spacer' }),
    open ? cta(key) : h('span', { class: 'pill' }, 'Candidatures fermées'));
}

function postulerBtn(key) {
  const blocked = ME.myPending;
  if (blocked) return h('button', { class: 'btn', disabled: true, title: 'Tu as déjà une candidature en attente' }, 'POSTULER');
  return ME.user ? h('a', { class: 'btn', href: '/postuler/' + key, 'data-link': true }, 'POSTULER')
    : h('a', { class: 'btn', href: loginHref('/postuler/' + key) }, 'POSTULER');
}

function modal(title, text, confirmLabel, onConfirm, danger) {
  const close = () => { m.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => e.key === 'Escape' && close();
  const ok = h('button', { class: 'btn' + (danger ? ' danger' : ''), onclick: async () => { ok.disabled = true; await onConfirm(); close(); } }, confirmLabel);
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', onclick: (e) => e.target === m && close() },
    h('div', { class: 'box' }, h('h3', {}, title), h('p', {}, text), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), ok)));
  document.body.append(m); document.addEventListener('keydown', esc); ok.focus();
}

// ---------- Vues ----------
function viewHome() {
  const msg = ME.settings.message;
  const err = new URLSearchParams(location.search).get('erreur');
  return h('div', { class: 'view' },
    err ? h('div', { class: 'notice' }, err === 'refuse' ? 'Connexion Discord annulée. Tu peux réessayer quand tu veux.' : 'La connexion Discord a échoué. Réessaie dans un instant.') : null,
    msg ? h('div', { class: 'notice' }, msg) : null,
    h('section', { class: 'hero' },
      h('h1', {}, 'REJOINS NOTRE ÉQUIPE !'),
      h('p', {}, "Le SUPER NINTENDO CLUB (FR) recrute de nouveaux membres pour rejoindre son équipe. Passionné de Nintendo, motivé et investi ? Viens faire vivre la communauté avec nous."),
      h('div', { class: 'actions' },
        h('a', { class: 'btn', href: '/postuler', 'data-link': true }, 'DÉPOSER MA CANDIDATURE'),
        h('a', { class: 'btn ghost', href: '#savoir-plus', onclick: (e) => { e.preventDefault(); $('#savoir-plus').scrollIntoView({ behavior: 'smooth' }); } }, 'EN SAVOIR PLUS'))),
    h('h2', { class: 'title', id: 'postes' }, 'Les postes disponibles'),
    h('div', { class: 'grid' }, Object.keys(ME.roles).map((k) => roleCard(k, { cta: postulerBtn }))),
    h('h2', { class: 'title', id: 'savoir-plus' }, 'Comment ça marche ?'),
    h('div', { class: 'grid steps' },
      h('div', { class: 'card' }, h('h3', {}, 'Connecte-toi'), h('p', {}, "Via Discord (OAuth2 officiel). Ton pseudo, ton identifiant et ton avatar sont récupérés automatiquement. Nous ne voyons jamais ton mot de passe.")),
      h('div', { class: 'card' }, h('h3', {}, 'Choisis un poste'), h('p', {}, "Animateur, Helper ou Modérateur : chaque poste a son propre questionnaire. Une seule candidature en attente à la fois.")),
      h('div', { class: 'card' }, h('h3', {}, 'Réponds & envoie'), h('p', {}, "Prends le temps de détailler tes réponses. Ta candidature est ensuite étudiée par l'équipe de direction.")),
    ));
}

function viewPostuler() {
  const v = h('div', { class: 'view' }, h('h1', { class: 'center' }, 'CHOISIS TON POSTE'));
  if (!ME.user) {
    v.append(h('div', { class: 'card center narrow' }, h('h3', {}, 'Connexion requise'),
      h('p', {}, "Connecte-toi avec Discord pour postuler. La simple connexion n'envoie aucune candidature."), h('br'),
      h('a', { class: 'btn discord', href: loginHref('/postuler') }, 'Se connecter avec Discord')));
    return v;
  }
  v.append(h('p', { class: 'center' }, 'Connecté en tant que ', h('strong', {}, ME.user.username), '.'));
  if (ME.myPending) v.append(h('div', { class: 'notice' }, `Tu as déjà une candidature en attente (${ME.roles[ME.myPending.role].label}). Tu pourras postuler à un autre poste une fois qu'elle aura été étudiée.`));
  v.append(h('div', { class: 'grid' }, Object.keys(ME.roles).map((k) => roleCard(k, { big: true, cta: postulerBtn }))));
  return v;
}

async function viewForm(role) {
  if (!ME.user) return go('/postuler');
  if (ME.myPending) { toast('Tu as déjà une candidature en attente.', 'error'); return go('/postuler'); }
  if (!ME.settings.open[role]) { toast('Les candidatures pour ce poste sont fermées.', 'error'); return go('/postuler'); }
  let data;
  try { data = await api('/api/questions/' + role); } catch (e) { toast(e.message, 'error'); return go('/postuler'); }
  const draftKey = `snc_draft_${ME.user.id}_${role}`;
  let draft = {}; try { draft = JSON.parse(localStorage.getItem(draftKey) || '{}'); } catch { /* ignoré */ }
  const submitKey = crypto.randomUUID();
  const fields = {};
  const form = h('form', { novalidate: true, autocomplete: 'off' });
  const bar = h('i'), total = data.sections.reduce((n, s) => n + s.questions.length, 0);

  const val = (q) => { const f = fields[q.id]; if (q.type === 'yesno') { const c = f.querySelector('input:checked'); return c ? c.value : ''; } return f.querySelector('input,textarea').value.trim(); };

  const updateProgress = () => {
    const done = data.sections.flatMap((s) => s.questions).filter((q) => val(q)).length;
    bar.style.width = (done / total * 100) + '%';
    const d = {}; data.sections.forEach((s) => s.questions.forEach((q) => { d[q.id] = val(q); }));
    try { localStorage.setItem(draftKey, JSON.stringify(d)); } catch { /* ignoré */ }
  };

  for (const sec of data.sections) {
    const fs = h('fieldset', {}, h('legend', {}, sec.title));
    for (const q of sec.questions) {
      const wrap = h('div', { class: 'field' });
      const lab = h('label', { for: q.id }, q.label, q.required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null);
      let input;
      if (q.type === 'yesno') {
        wrap.append(h('div', { class: 'lbl', id: q.id + '-l' }, q.label, q.required ? h('span', { class: 'req' }, ' *') : null));
        input = h('div', { class: 'yn', role: 'radiogroup', 'aria-labelledby': q.id + '-l' },
);

input = h('div', {
  class: 'yn',
  role: 'radiogroup',
  'aria-labelledby': q.id + '-l'
});

for (const o of ['Oui', 'Non']) {
  const radio = h('input', {
    type: 'radio',
    name: q.id,
    id: q.id + o,
    value: o
  });

  radio.checked = draft[q.id] === o;

  input.append(
    radio,
    h('label', { for: q.id + o }, o)
  );
}
        wrap.append(input);
      } else {
        wrap.append(lab);
        if (q.type === 'long') {
          input = h('textarea', { id: q.id, maxlength: q.max, rows: 4 }); input.value = draft[q.id] || '';
          const cnt = h('div', { class: 'count' }, `${input.value.length}/${q.max}`);
          input.addEventListener('input', () => { cnt.textContent = `${input.value.length}/${q.max}`; });
          wrap.append(input, cnt);
        } else {
          input = h('input', { id: q.id, type: q.type === 'number' ? 'number' : 'text', inputmode: q.type === 'number' ? 'numeric' : null, min: q.min, max: q.type === 'number' ? q.max : null, maxlength: q.type === 'number' ? null : q.max });
          input.value = draft[q.id] || ''; wrap.append(input);
        }
      }
      wrap.append(h('div', { class: 'errmsg', id: q.id + '-e' }));
      wrap.addEventListener('input', () => { wrap.classList.remove('bad'); $('.errmsg', wrap).textContent = ''; updateProgress(); });
      fields[q.id] = wrap; fs.append(wrap);
    }
    form.append(fs);
  }

  form.append(h('input', { class: 'hp', type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' }));
  const sendBtn = h('button', { class: 'btn', type: 'submit' }, 'ENVOYER MA CANDIDATURE');
  form.append(h('div', { class: 'submitrow' }, sendBtn));

  const showErrors = (errs) => {
    let first = null;
    for (const [id, msg] of Object.entries(errs)) { const w = fields[id]; if (!w) continue; w.classList.add('bad'); $('.errmsg', w).textContent = msg; first = first || w; }
    if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const answers = () => Object.fromEntries(data.sections.flatMap((s) => s.questions).map((q) => [q.id, val(q)]));

  const localCheck = () => {
    const errs = {};
    for (const q of data.sections.flatMap((s) => s.questions)) {
      const v = val(q);
      if (!v) { if (q.required) errs[q.id] = 'Ce champ est obligatoire.'; continue; }
      if (q.type === 'number' && (!/^\d{1,3}$/.test(v) || +v < q.min || +v > q.max)) errs[q.id] = `Entre un nombre valide (${q.min} à ${q.max}).`;
    }
    return errs;
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const errs = localCheck();
    if (Object.keys(errs).length) { showErrors(errs); return toast('Certaines réponses obligatoires sont manquantes.', 'error'); }
    modal('Confirmer l\'envoi', `Tu es sur le point d'envoyer ta candidature pour le poste de ${data.label}. Tu ne pourras plus la modifier.`, 'CONFIRMER L\'ENVOI', async () => {
      sendBtn.disabled = true;
      try {
        await api('/api/applications', { method: 'POST', body: { role, answers: answers(), submitKey, website: form.website.value } });
        try { localStorage.removeItem(draftKey); } catch { /* ignoré */ }
        await loadMe();
        app.replaceChildren(h('div', { class: 'view card success narrow' }, h('div', { class: 'check', 'aria-hidden': 'true' }, '✓'), h('h2', {}, 'Candidature envoyée !'),
          h('p', {}, 'Ta candidature a bien été envoyée ! Elle sera étudiée par l\'équipe de direction. Merci de l\'intérêt que tu portes au SUPER NINTENDO CLUB (FR).'), h('br'),
          h('a', { class: 'btn', href: '/', 'data-link': true }, 'Retour à l\'accueil')));
        toast('Candidature envoyée avec succès !'); window.scrollTo({ top: 0 });
      } catch (er) {
        sendBtn.disabled = false;
        if (er.fields) showErrors(er.fields);
        toast(er.message, 'error');
        if (er.status === 409) { await loadMe(); go('/postuler'); }
      }
    });
  });

  updateProgress();
  return h('div', { class: 'view' },
    h('div', { class: 'formhead' }, h('a', { class: 'btn sm ghost', href: '/postuler', 'data-link': true }, '← Retour'), h('h1', {}, 'Candidature · ' + data.label)),
    h('p', {}, 'Les champs marqués d\'une ', h('span', { class: 'req' }, '*'), ' sont obligatoires. Tes réponses sont enregistrées en brouillon sur cet appareil jusqu\'à l\'envoi.'),
    h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Avancement' }, bar), form);
}

async function route() {
  const p = location.pathname.replace(/\/+$/, '') || '/';
  app.replaceChildren(h('div', { class: 'spinner', 'aria-label': 'Chargement' }));
  if (!ME) { try { await loadMe(); } catch { return app.replaceChildren(h('div', { class: 'notice' }, 'Impossible de contacter le serveur. Réessaie dans un instant.')); } }
  else { try { await loadMe(); } catch { /* garde l'état */ } }
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === p));
  const m = p.match(/^\/postuler\/(animateur|helper|moderateur)$/);
  let view;
  if (m) view = await viewForm(m[1]);
  else if (p === '/postuler') view = viewPostuler();
  else view = viewHome();
  if (view) { app.replaceChildren(view); if (location.hash && $(location.hash)) $(location.hash).scrollIntoView(); }
}

route();
