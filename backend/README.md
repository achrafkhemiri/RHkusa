# Backend ERP RH

Backend NestJS connecté à MongoDB avec Prisma ORM 6.19.

## Configuration MongoDB

MongoDB Compass est un client graphique : il ne démarre pas le serveur MongoDB.
Démarrez MongoDB Community localement et configurez le replica set `rs0`.
L'URI locale utilisée par l'application est :

```text
mongodb://127.0.0.1:27017/erp_rh?replicaSet=rs0&directConnection=true
```

Le nom `erp_rh` désigne la base. MongoDB la crée lorsqu'une première collection
est écrite. Prisma utilise un identifiant UUID stocké dans le champ `_id`.
MongoDB doit être configuré en replica set pour prendre en charge les
transactions utilisées par certaines opérations Prisma.

Avant `db push`, vérifiez que le `DATABASE_URL` local pointe bien vers
`erp_rh` sur MongoDB local. N'appliquez pas ces changements à `kusa-erp` ou à
une base de production.

Créez `.env` à partir de `.env.example` si le fichier n'existe pas. Si `.env`
existe déjà, conservez sa ligne `DATABASE_URL` et ajoutez-y les paramètres
d'authentification ci-dessous. Ne partagez jamais `.env`.

## Configuration Prisma

Le schéma de départ est dans `prisma/schema.prisma`. Il définit les utilisateurs,
les rôles, les permissions, les profils employés et les congés. MongoDB ne prend pas en charge
`prisma migrate`; utilisez `db push` pour appliquer le schéma.

```bash
npm install
npx prisma generate
npx prisma db push
```

`db push` crée la base et ses collections si le serveur est joignable. Pour
explorer les données avec Prisma Studio :

```bash
npx prisma studio
```

## Authentification et permissions

Ajoutez ces valeurs dans le fichier local `.env` avant de démarrer l'API :

- `JWT_ACCESS_SECRET` et `JWT_REFRESH_SECRET` : deux secrets différents,
  générés aléatoirement (au moins 32 caractères).
- `JWT_ACCESS_TTL_SECONDS=900`
- `JWT_REFRESH_TTL_DAYS=7`
- `FRONTEND_ORIGIN=http://localhost:4200`
- `INITIAL_ADMIN_EMAIL` et `INITIAL_ADMIN_PASSWORD` pour créer le premier
  responsable RH avec le seed.

Générez chaque secret localement avec :

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Le seed crée les rôles `HR_MANAGER` et `EMPLOYEE`, leurs permissions et le
compte responsable RH indiqué par les variables `INITIAL_ADMIN_*`. Le rôle
`EMPLOYEE` reçoit notamment `employee.read`, `leave.read`, `leave.request` et
`notification.read`; le rôle `HR_MANAGER` reçoit les permissions de gestion.
Relancez le seed après l'ajout de nouvelles permissions. Ne mettez pas de
secrets dans le code ou dans le dépôt. Le mot de passe doit contenir au moins
12 caractères. Appliquez d'abord le schéma, puis créez le compte :

```bash
npm run db:generate
npm run db:push
npm run db:seed
```

L'API expose notamment `/auth/login`, `/auth/refresh`, `/auth/logout`,
`/auth/me`, `/users` et `/roles`. Le jeton de rafraîchissement est envoyé dans
un cookie HTTP-only; les permissions sont contrôlées par les guards NestJS.

## Organisation

La phase Organisation comprend les entreprises, branches, départements,
équipes et postes. Les départements dépendent d'une entreprise et peuvent être
rattachés à une branche. Les équipes dépendent d'un département; les postes
peuvent dépendre d'une équipe et d'un autre poste pour représenter la hiérarchie.
L'organigramme expose aussi les employés actifs associés à un poste.

Après avoir démarré MongoDB localement, appliquez les nouveaux modèles au
développement local avec :

```bash
npm run db:generate
npm run db:push
npm run db:seed
```

Le seed ajoute les permissions `organization.read` et `organization.manage`
au rôle `HR_MANAGER`. L'API protégée propose `GET /organization/org-chart`,
la création (`POST`), la modification (`PATCH /:id`) et la suppression
(`DELETE /:id`) des entreprises, branches, départements, équipes et postes.
Une entité ne peut pas être supprimée tant qu'elle contient des éléments liés.
Les routes `/organization/employees` créent des fiches employé et
`/organization/employees/:id/position` affectent ou retirent un poste.
Dans l'application Angular, ouvrez **Organisation** pour gérer ces entités et
consulter l'arborescence avec les employés affectés.

## Gestion des employés

La page **Employés** permet aux responsables RH de créer, modifier, désactiver
ou supprimer les fiches sans données liées. Les profils contiennent les
coordonnées professionnelles et l'affectation; les modifications, contrats,
documents et changements de poste sont inscrits dans l'historique professionnel.
Les contrats stockent le type, la référence, les dates, les heures hebdomadaires,
le statut et les notes; les données de salaire sont réservées au module Paie.

Les documents sont conservés dans `backend/storage/employee-documents`, hors
des fichiers statiques publics. Les téléchargements passent par une API
authentifiée. Les formats autorisés sont PDF, JPEG, PNG et DOCX, jusqu'à 10 Mo.
Le dossier de stockage est ignoré par Git; prévoyez un stockage persistant et
sauvegardé pour un déploiement.
Les comptes employés doivent être associés à leur fiche et recevoir le rôle
`EMPLOYEE` pour ouvrir leur profil et déposer des demandes de congés.

## Attestations

La page **Attestations** est réservée aux responsables RH. Elle permet de gérer
des modèles texte et d'insérer les variables documentées par l'API
`GET /certificates/variables`, par exemple `{{employee.fullName}}`,
`{{employee.position}}`, `{{organization.company}}` et
`{{certificate.issueDate}}`. Les variables non autorisées sont refusées.
Le serveur génère un PDF A4 à la demande; il peut être téléchargé ou ouvert
dans le lecteur PDF du navigateur pour impression. Aucun salaire ni donnée
d'identité sensible n'est exposé par les variables.

## Paie

La page **Paie** est réservée aux utilisateurs ayant la permission `payroll.read`;
la gestion et la validation requièrent `payroll.manage`. Les salaires sont
configurés en TND, en brut mensuel, avec une date d'effet au premier jour du
mois. Les périodes mensuelles sélectionnent le dernier salaire applicable à leur
date de début. Toute prime ou retenue est saisie manuellement et stockée en
millimes pour éviter les erreurs d'arrondi.

Le calcul est volontairement simplifié : brut mensuel + primes − retenues.
Aucun impôt, cotisation sociale, prorata ou autre règle légale tunisienne n'est
calculé automatiquement. Vérifiez les montants avant validation. Une fois la
période validée, elle devient immuable et ses bulletins PDF restent accessibles
depuis l'historique.

## Comptabilité et juridique

Les pages **Comptabilité** et **Juridique** sont accessibles avec les permissions
`accounting.read` et `legal.read`; les opérations d'écriture requièrent
respectivement `accounting.manage` et `legal.manage`. Après l'ajout des modèles,
générez le client Prisma, appliquez le schéma à la base MongoDB locale `erp_rh`,
puis relancez le seed pour attribuer les permissions et créer des comptes et
journaux de départ :

```bash
npm run db:generate
npm run db:push
npm run db:seed
```

La comptabilité est une aide interne en TND, stockée en millimes. Les écritures
doivent équilibrer débits et crédits; elles restent modifiables uniquement en
brouillon et deviennent immuables après validation. Les recettes et dépenses
créent une écriture en brouillon. Les comptes initiaux sont des exemples
modifiables, non une certification de conformité comptable tunisienne. Les
impôts, la TVA et les écritures de paie ne sont pas calculés ni créés
automatiquement.

La page **Juridique** gère contrats, dossiers, échéances et pièces PDF privées
(maximum 10 Mo). Les alertes d'échéance ouvertes sont envoyées dans le centre de
notifications aux responsables RH lorsqu'elles arrivent à échéance dans les
sept jours ou sont dépassées; le contrôle quotidien est planifié à 08:00. Les
documents sont conservés dans `backend/storage/legal-documents`, répertoire
ignoré par Git. Pour un déploiement, configurez un stockage persistant et des
sauvegardes adaptées.

## Congés

Les demandes sont comptées en jours ouvrés du lundi au vendredi, sans jours
fériés. Les soldes sont gérés manuellement par année et par employé; l'approbation
déduit les jours, et l'annulation d'une demande approuvée les recrédite. Les
demandes qui chevauchent plusieurs années utilisent le solde de chacune des
années concernées. Le responsable RH est le seul à pouvoir approuver ou refuser
une demande; un employé ne peut pas approuver sa propre demande.

Le seed crée les types `ANNUAL`, `SICK` et `UNPAID`. Les comptes `EMPLOYEE`
peuvent consulter leurs soldes, envoyer et annuler leurs demandes; leur compte
doit être lié à une fiche employé. Le rôle `HR_MANAGER` peut gérer les types,
configurer les droits, traiter les demandes et consulter le calendrier complet.
Les types ou entités ayant un historique ne sont pas supprimés, mais peuvent
être désactivés.

Les notifications internes sont créées dans la même transaction que les
événements de congés : nouvelle demande et annulation pour les responsables RH,
décision pour l'employé concerné. Elles apparaissent dans le centre de
notifications en haut de l'application; aucun service email n'est configuré.

## Démarrer l'application

Dans un terminal, démarrez l'API :

```bash
npm run start:dev
```

Dans un autre terminal, démarrez Angular :

```bash
cd ..\frontend
npm start
```

Le backend répond sur `http://localhost:3000` et le frontend sur
`http://localhost:4200`.
