'use strict';
// Questionnaires : un jeu de questions distinct par poste. Utilisé par le serveur (validation) et envoyé au client.
const ROLES = {
  animateur: { label: 'Animateur', desc: "Organiser des animations, des événements et faire vivre la communauté." },
  helper: { label: 'Helper', desc: "Assurer le support des membres et répondre aux tickets." },
  moderateur: { label: 'Modérateur', desc: "Veiller au respect du règlement et au bon fonctionnement du serveur." },
};
const age = (label) => ({ label, type: 'number', required: true, min: 13, max: 99 });
const S = (label, required = true) => ({ label, type: 'short', required, max: 200 });
const L = (label, required = true) => ({ label, type: 'long', required, max: 1500 });
const Y = (label, required = true) => ({ label, type: 'yesno', required });

const RAW = {
  animateur: [
    ['Informations générales', [
      age('Quel âge as-tu ?'),
      S('Depuis combien de temps es-tu membre du SUPER NINTENDO CLUB (FR) ?'),
      L('Quelles sont tes disponibilités pendant la semaine ?'),
      Y('Es-tu disponible le week-end ?'),
      S('Possèdes-tu une console Nintendo compatible avec les animations du serveur ?'),
      S('Utilises-tu NSO, Pretendo ou Wiimmfi ?'),
      L('Quels jeux compatibles possèdes-tu ?'),
    ]],
    ['Motivation', [
      L('Pourquoi souhaites-tu devenir Animateur ?'),
      L('Pourquoi devrions-nous te choisir ?'),
      L("Quelles qualités peux-tu apporter à l'équipe d'animation ?"),
      L('As-tu déjà organisé des événements sur Discord ?'),
      L("As-tu déjà eu une expérience dans une équipe d'animation ?"),
    ]],
    ['Organisation et créativité', [
      L('Propose une animation originale que tu aimerais organiser sur le serveur.'),
      L('Comment ferais-tu pour attirer des participants à une animation ?'),
      L('Que ferais-tu si très peu de membres participaient à ton événement ?'),
      L('Comment organiserais-tu un tournoi communautaire ?'),
      L('Comment réagirais-tu si deux participants se disputaient pendant une animation ?'),
      L('Comment travaillerais-tu avec les autres Animateurs ?'),
    ]],
    ['Engagement', [
      S('Combien de temps peux-tu consacrer aux animations chaque semaine ?'),
      L('As-tu quelque chose à ajouter à ta candidature ?', false),
    ]],
  ],
  helper: [
    ['Informations générales', [
      age('Quel âge as-tu ?'),
      S('Depuis combien de temps es-tu sur le serveur ?'),
      L('Quelles sont tes disponibilités ?'),
      L('As-tu déjà travaillé dans une équipe Support sur Discord ?'),
    ]],
    ['Motivation', [
      L('Pourquoi souhaites-tu devenir Helper ?'),
      L('Pourquoi souhaites-tu rejoindre notre équipe Support ?'),
      L('Quelles qualités font de toi un bon Helper ?'),
      L('Pourquoi devrions-nous te recruter ?'),
      L("Es-tu patient avec les membres qui ont besoin d'aide ?"),
    ]],
    ['Mises en situation', [
      L("Un membre ouvre un ticket sans expliquer son problème. Que fais-tu ?"),
      L("Un membre est énervé et impatient dans son ticket. Comment réagis-tu ?"),
      L("Un membre pose une question dont tu ne connais pas la réponse. Que fais-tu ?"),
      L("Un membre ouvre plusieurs tickets pour le même problème. Comment réagis-tu ?"),
      L("Un membre te demande une information confidentielle. Que fais-tu ?"),
      L("Un ticket reste sans réponse depuis plusieurs heures. Quelle est ta réaction ?"),
      L("Un membre ne comprend pas ta réponse et continue de poser des questions. Comment l'accompagnes-tu ?"),
      L("Tu constates qu'un problème dépasse tes compétences. Que fais-tu ?"),
    ]],
    ['Engagement', [
      Y("Es-tu prêt à respecter les consignes de l'équipe Support ?"),
      Y('Es-tu capable de rester professionnel même face à un membre désagréable ?'),
      L('As-tu quelque chose à ajouter à ta candidature ?', false),
    ]],
  ],
  moderateur: [
    ['Informations générales', [
      age('Quel âge as-tu ?'),
      S('Depuis combien de temps es-tu membre du serveur ?'),
      L('Quelles sont tes disponibilités ?'),
      Y('As-tu déjà été Modérateur sur un serveur Discord ?'),
      L('Si oui, quelles étaient tes responsabilités ?', false),
    ]],
    ['Motivation', [
      L('Pourquoi souhaites-tu devenir Modérateur ?'),
      L('Pourquoi devrions-nous te faire confiance ?'),
      L('Quelles qualités peux-tu apporter à la modération ?'),
      L("Quelle est ta vision d'une bonne modération ?"),
      L('Comment définis-tu un modérateur impartial ?'),
    ]],
    ['Mises en situation', [
      L('Deux membres se disputent dans un salon public. Comment interviens-tu ?'),
      L('Un membre spamme volontairement plusieurs salons. Que fais-tu ?'),
      L('Un membre insulte un autre membre. Comment réagis-tu ?'),
      L('Ton meilleur ami enfreint le règlement. Quelle est ta réaction ?'),
      L('Un membre conteste une sanction que tu lui as donnée. Comment réagis-tu ?'),
      L('Un autre membre du staff abuse de ses permissions. Que fais-tu ?'),
      L('Tu découvres qu\'un membre contourne régulièrement les sanctions. Quelle est ta réaction ?'),
      L('Tu hésites sur la sanction à appliquer. Que fais-tu ?'),
      L("Un membre t'accuse publiquement d'abuser de tes permissions. Comment réagis-tu ?"),
      L('Comment éviterais-tu les sanctions injustifiées ?'),
    ]],
    ['Engagement', [
      Y('Es-tu prêt à respecter la hiérarchie du staff ?'),
      Y('Es-tu capable de travailler en équipe ?'),
      Y("T'engages-tu à ne jamais utiliser tes permissions à des fins personnelles ?"),
      L('As-tu quelque chose à ajouter à ta candidature ?', false),
    ]],
  ],
};

// Attribue des identifiants stables (q1, q2...) propres à chaque poste.
const QUESTIONS = {};
for (const [role, sections] of Object.entries(RAW)) {
  let n = 0;
  QUESTIONS[role] = sections.map(([title, items]) => ({
    title,
    questions: items.map((q) => ({ id: 'q' + ++n, ...q })),
  }));
}
module.exports = { ROLES, QUESTIONS };
