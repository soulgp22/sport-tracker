# reusable_functions.md — Fonctions et motifs réutilisables

> À consulter **avant** d'écrire une capacité importante : l'équivalent existe
> peut-être déjà. À compléter dès qu'un morceau de code mérite d'être réutilisé.

---

## Modules métier existants — ne pas réécrire

| Module | Ce qu'il fait | Dépend de l'UI ? |
|---|---|---|
| `src/lib/energyBalance.ts` | TDEE, conversion pas → kcal, hiérarchie des sources de dépense | non |
| `src/lib/nutritionCalc.ts` | calculs de macros, progression vers les objectifs | non |
| `src/lib/performanceEngine.ts` | régularité, records, métriques de séance | non |
| `src/lib/healthConnect.ts` | lecture Health Connect (pas, calories) | non |
| `src/lib/mealPhotoApi.ts` | contrat HTTP du serveur repas | non |
| `src/lib/openFoodFacts.ts` | recherche produit par code-barres | non |
| `src/lib/foodValidation.ts` | validation d'un aliment importé | non |
| `src/lib/restTimerNotifications.ts` | notifications du minuteur de repos | non |
| `src/lib/dailyGoals.ts` | progression vers les objectifs du jour (pas, séances, dépense), partagée accueil + widget | non |
| `src/lib/dateKeys.ts` | jour, mois et semaine en heure locale ; `storedDayKey` pour toute date enregistrée | non |
| `src/lib/parseNumberInput.ts` | saisie « 62,5 » ou « 62.5 », `null` si illisible | non |
| `src/lib/withTimeout.ts` | délai maximal sur une requête, lecture du corps comprise | non |
| `src/storage/storageAdapter.ts` | stockage des stores Zustand, sans limite de 2 Mo | non |
| `src/i18n/translateNow.ts` | texte traduit hors composant (notification, erreur d'import) | non |
| `src/lib/widgets/dailyGoalsWidgetSnapshot.ts` | instantané app → widget Android (AsyncStorage, expiration au jour local) | non |

Tous sont **testables sans interface** : c'est la cible pour toute nouvelle
capacité (règle 4 d'`AGENTS.md`).

---

## Motifs éprouvés

### Fonction pure + hiérarchie de sources explicite

Quand une valeur peut venir de plusieurs origines de fiabilité inégale, la
fonction retourne **la valeur ET l'origine**, et l'interface nomme toujours la
source. Voir `estimateDailyEnergyExpenditure` dans `energyBalance.ts`.

```ts
// mesuré > estimé depuis capteur > estimé depuis profil > inconnu
{ value: number | null, source: 'healthConnectCalories' | 'healthConnectSteps'
                              | 'profileTdee' | 'unknown', sourceLabelKey: string }
```

**Ne jamais présenter une estimation comme une mesure.** Sur une app de santé,
afficher un chiffre sans dire d'où il vient est pire que ne rien afficher.

### Initialisation mémoïsée d'un SDK natif

```ts
let initializationPromise: Promise<boolean> | null = null;
function ensureInitialized(hc: Module): Promise<boolean> {
  if (!initializationPromise) initializationPromise = hc.initialize().catch(…);
  return initializationPromise;
}
```

Une seule initialisation même sur appels rapprochés. Voir `healthConnect.ts`.

### Appel natif protégé, mais pas silencieux

```ts
async function safeCall<T>(context: string, fn: (m: Module) => Promise<T>): Promise<T | null> {
  const m = loadModule();
  if (!m) return null;
  try { return await fn(m); }
  catch (error) { if (__DEV__) console.warn(`[module] ${context}`, error); return null; }
}
```

Le repli reste `null`, mais l'échec est **tracé**. Trois bugs de cette base ont
survécu des jours à cause d'un `catch` muet.

### Store persisté : `merge` défensive

Toute fonction `merge` d'un store `persist` doit :
1. restaurer **explicitement chaque champ** de `partialize` ;
2. être **incapable de lever** (garde objet + validation par champ + `try/catch`) ;
3. s'accompagner d'`onRehydrateStorage`, appelé sur le chemin succès **et** erreur.

Modèle complet : `src/store/onboardingStore.ts`.

### Configuration par variables d'environnement

```ts
export const SERVER_URL = process.env.EXPO_PUBLIC_SERVER_URL ?? '';
```

Repli sur **chaîne vide**, jamais `undefined` : un `Bearer undefined` part sur le
réseau, une chaîne vide se teste. Le garde-fou en aval désactive proprement la
fonctionnalité.

### Hauteur bornée d'un panneau

Ne jamais utiliser un `maxHeight` en pourcentage si le parent n'a pas de hauteur
propre : le pourcentage ne se résout pas et l'élément croît sans limite. Utiliser
`useWindowDimensions()` et une valeur absolue.

### Respect de la barre système

```ts
const insets = useSafeAreaInsets();
// hauteur = contenu + inset, le fond couvre l'ensemble
height: TAB_BAR_CONTENT_HEIGHT + insets.bottom,
paddingBottom: insets.bottom,
```

Aucune valeur en dur : l'inset vaut ~48 dp en trois boutons, ~16 dp en geste, 0
sans barre. Voir `src/app/(tabs)/_layout.tsx`.

---

## Plugins de configuration locaux

Dans `plugins/`, réappliqués à chaque `prebuild` — c'est la **seule** façon de
modifier durablement `android/`, qui est gitignoré et régénéré.

| Plugin | Rôle |
|---|---|
| `withHealthConnect.js` | délégué de permissions + point d'entrée Android 14+ |
| `withCleanDomBundle.js` | vide `www.bundle` avant chaque bundling |
| `withAsyncStorageSize.js` | base AsyncStorage de 50 Mo au lieu de 6 |
| `react-native-android-widget` (tiers, `app.json`) | récepteur du widget `DailyGoals`, polices copiées dans `assets/fonts` natifs |

**Modèle à suivre** : commentaire d'en-tête expliquant le *pourquoi*, marqueur
unique testé avant injection (idempotence), erreur explicite si l'ancre est
introuvable.

---

## Choix « maison » assumés — et pourquoi (règle 5 bis)

Tout code maison remplaçant une solution existante doit être justifié. Voici
l'inventaire à jour.

| Code maison | Alternative écartée | Raison |
|---|---|---|
| Cache HTTP disque de `lst_catalog.py` (TTL, écriture atomique) | `nginx proxy_cache`, module `cache-handler` de Caddy | Caddy n'embarque **pas** de cache dans son binaire standard : il faudrait le recompiler avec `xcaddy`. Ajouter nginx signifierait un second serveur web devant celui qui tourne déjà. ~60 lignes de stdlib contre un service supplémentaire à maintenir. |
| Recherche par sous-chaîne normalisée | `sqlite3` + **FTS5** (dans la stdlib Python) | FTS5 est objectivement supérieur — classement par pertinence, tolérance orthographique. Pour 873 entrées et une réponse sous la milliseconde, le filtre linéaire est proportionné. **À basculer sur FTS5** dès qu'on voudra du classement par pertinence, plutôt que de complexifier le filtre. |
| `estimateActiveCaloriesFromSteps` | — | Règle métier, pas une capacité technique. Aucune bibliothèque ne connaît le rapport pas/poids voulu. |
| `ensureInitialized` mémoïsé | — | Motif de trois lignes. Une dépendance serait disproportionnée. |
| Découpage des grandes valeurs dans `storageAdapter` | `expo-sqlite` | Une vraie base serait mieux à terme, mais elle impose de migrer les données de tous les utilisateurs pour un cas encore rare. |
| Vérification des sauvegardes et des imports | `zod` | Une dépendance de plus pour trois structures. |
| Plugins `withHealthConnect` / `withCleanDomBundle` / `withAsyncStorageSize` | — | Aucune alternative : seuls les config plugins Expo survivent au `prebuild`. |

**Leçon.** Ces choix se défendent, mais aucun n'avait été **justifié au moment
de l'écrire** — ils venaient du mimétisme avec le code existant. Chercher
l'existant AVANT, et écrire la justification dans le commit, fait partie du
travail.

---

## Poids Health Connect — permission optionnelle et règle de fusion

`src/lib/healthConnect.ts` distingue désormais **deux groupes de permissions** :

| Groupe | Contenu | Vérifié par | Effet d'un refus |
|---|---|---|---|
| `REQUIRED_PERMISSIONS` | calories actives, calories totales, pas | `hasHealthPermissions()` | l'écran bascule en « permission requise » |
| `OPTIONAL_PERMISSIONS` | poids | `hasWeightPermission()` | **aucun** — le reste continue de fonctionner |

Les deux sont demandés dans la **même feuille** (`requestPermission`), mais
seul le premier groupe conditionne `granted`. Motif : le poids est arrivé après
les pas ; l'ajouter au groupe requis aurait fait basculer tous les utilisateurs
déjà autorisés en « permission requise ». **Toute nouvelle permission Health
Connect doit rejoindre le groupe optionnel, jamais le groupe requis.**

`readLatestWeight()` n'utilise PAS `todayTimeRange()` : on ne se pèse pas tous
les jours, la fenêtre est de 90 jours et le relevé le plus récent est retenu
(Health Connect ne garantit pas l'ordre des enregistrements).

`src/lib/healthWeightMerge.ts` — `resolveHealthWeightMerge(entries, sample)` est
une **fonction pure**, sans dépendance à Health Connect ni à l'UI : elle décide
`add` / `replace` / `skip` pour un relevé face aux pesées existantes. Règle :
le plus récent gagne, jour par jour. Testable sans appareil, sans permission et
sans module natif — c'est ce qui rend la règle vérifiable.

`bodyWeightStore.syncHealthWeight(sample)` applique cette décision et renvoie
`true` seulement si l'état a changé, pour ne pas réécrire le stockage à chaque
retour sur l'écran.

**Point d'écriture unique.** Le poids Health Connect n'est pas exposé par
`useHealthToday` : il est versé dans `bodyWeightStore`, déjà source unique de
l'accueil, de la progression et du bilan énergétique. Aucune règle de priorité
n'est dupliquée à l'affichage — la plus récente des pesées est la dernière du
tableau trié, quelle que soit son origine.

**Piège d'infrastructure.** `app.json` ne suffit pas : `android/` est généré et
gitignoré, Gradle lit `android/app/src/main/AndroidManifest.xml`. Une permission
ajoutée dans `app.json` seulement n'existe PAS dans l'APK — même piège que le
`versionCode`. Vérifier après installation :

```bash
adb shell dumpsys package com.sportracker.app | grep READ_WEIGHT
```

---

## Quota journalier de l'analyse photo

`src/lib/mealPhotoQuota.ts` — module **pur**, sans dépendance au stockage ni à
l'UI : `resolveQuota(state, today)` et `consumeQuota(state, today)`.
`DAILY_MEAL_PHOTO_LIMIT = 2`.

**La règle produit compte les REPAS, pas les détections.** Le compteur est
incrémenté quand une analyse est **enregistrée au journal**, pas quand elle est
lancée. Conséquence voulue : une photo ratée, une analyse relancée ou un plat
finalement abandonné ne consomment rien. L'utilisateur n'est jamais puni d'avoir
retenté.

| Élément | Rôle |
|---|---|
| `lib/mealPhotoQuota` | la règle, pure et testable sans appareil |
| `store/mealPhotoQuotaStore` | persistance seule (`{ date, mealsAnalyzed }`) |
| `MealPhotoReview` | appelle `recordAnalyzedMeal()` après l'enregistrement |
| `nutrition/photo.tsx` | le garde, **avant** le chargement du module d'analyse |

**Un seul garde suffit** : l'accueil et l'écran Nutrition poussent tous deux vers
`/(tabs)/nutrition/photo`. Ajouter un garde par bouton aurait été redondant et
aurait divergé à la première évolution.

**Remise à zéro sans tâche planifiée** : un état portant sur un autre jour est
traité comme vide. La date est **locale** (`quotaDayKey`), pas UTC, pour que le
quota suive la journée de l'utilisateur.

Au-delà de la limite, l'écran annonce qu'un compte payant lèvera la restriction,
**sans promettre de date** — il n'existe pas encore.

---

## Dépense calorique d'une séance (C01)

`src/lib/sessionCalories.ts` — `estimateSessionCalories(session, bodyweightKg?)`,
module **pur**.

**Méthode** : METs du Compendium of Physical Activities (base 3,5, plafond 6,0),
modulés par la **densité de travail** = charge totale / (poids de corps × minutes).
Dépense **nette** : `(MET − 1) × 3,5 × poids / 200 × minutes`.

| Choix | Pourquoi |
|---|---|
| `MET − 1` (net, pas brut) | le métabolisme de repos est déjà compté dans la dépense du corps ; sans ce retrait il serait compté deux fois dès qu'on additionne corps + séance |
| Pas d'âge ni de sexe | le MET est déjà normalisé par kilo ; aucune formule validée en musculation ne les exploite sans fréquence cardiaque |
| Pas de Keytel | exige la FC, et surestime en musculation (réponse presseur) |
| Travail mécanique en **modulateur** seulement | seul, il sous-estime d'un facteur ~3 |
| Arrondi à 5 kcal + fourchette ±25 % | les estimations grand public se trompent de 25 à 50 % |
| Plafond de 4 min par série | une séance oubliée ouverte ne doit pas afficher 2 000 kcal |
| 50 % du poids de corps pour une charge nulle | exercices au poids du corps ; hypothèse prudente |
| Poids **à la date de la séance** | une séance d'il y a six mois se calcule sur le poids d'alors |

`DENSITY_AT_VIGOROUS = 3` est une **hypothèse de calibration**, pas une constante
publiée : elle place une séance lourde et une séance légère typiques aux deux
extrémités de l'échelle MET. Les tests vérifient que le résultat reste dans la
plage mesurée par la littérature (200–400 kcal/h).

---

## Historique de dépense et de pas (A01 / A02)

**Aucun stockage nouveau : tout est reconstruit à la demande.**

| Composante | Source |
|---|---|
| Dépense du corps | `calculateBmr` (profil) + poids **en vigueur ce jour-là** (`getBodyweightForDate`) |
| Séances | `sessionCaloriesByDay` — `estimateSessionCalories` sur le journal des séances |
| Pas, calories mesurées | `readDailyHealthHistory` — `aggregateGroupByPeriod` de Health Connect, découpé par jour |

Un historique stocké finirait par diverger de ses sources ; celui-ci ne peut pas.

**Une seule fonction pour tout.** Chaque jour passe par
`resolveDailyEnergyExpenditure` — la même que le bilan de Nutrition et de
l'accueil. Un même jour affiche donc le même chiffre partout, et un test le
vérifie.

**Deux modes exclusifs** (choix d'Islam, 2026-09-22), portés par
`breakdown.mode` :
- `measured` — Health Connect mesure l'activité. Elle inclut déjà la marche et
  les séances : celles-ci sont affichées « dont ≈ X kcal », **jamais ajoutées** ;
- `estimated` — rien de mesuré : activité = pas **+** séances, chacun estimé.

`allowHabitualEstimate: false` pour l'historique : un jour passé sans donnée
reste `unknown` au lieu de recevoir une activité devinée qui ressemblerait à une
mesure. Le bilan du jour, lui, garde son estimation habituelle.

**Dates LOCALES** (`lib/dateKeys`) : `toISOString().slice(0, 10)` donne la date
UTC et se trompe aux deux bords de la journée — voir `known_bugs.md`.

**Profondeur** : Health Connect ne rend que ~30 jours avant la première
autorisation. `READ_HEALTH_DATA_HISTORY` a été écartée pour ne pas rouvrir la
déclaration santé ; l'historique se remplit avec le temps, et l'écran le dit.

**Début d'historique** (`historyStartDay`) : la plus ancienne donnée réelle
(séance, pesée, jour Health Connect). Avant, afficher une dépense du corps
reviendrait à inventer un historique antérieur à l'installation.

`components/ui/SegmentedTabs` : motif d'onglets extrait **à l'identique** de
Progression et Communauté, qui le dupliquaient. Communauté n'est pas migrée
(hors portée) ; elle peut l'adopter sans changement visuel. Prop
`scrollable` : même habillage, mais rangée défilante à largeur naturelle,
avec défilement automatique qui centre l'onglet actif (sans animation
au premier affichage). À utiliser au-delà de 3-4 onglets : c'est la rangée de
l'écran Stats (6 vues).

`components/history/SessionHistoryList` (séances groupées par jour, aucune
prop) et `components/history/EnergyHistoryView` (`metric` : dépense ou pas) :
les vues de l'ancien écran Historique, réutilisables n'importe où.
`EnergyHistoryView` porte `useEnergyHistory` : Health Connect n'est relu que
quand la vue est affichée, pas à chaque ouverture de l'écran qui l'héberge.

**Écran Stats et paramètre `tab`** : `/(tabs)/progress?tab=<vue>` avec
`exercises | bodyWeight | performance | sessions | energy | steps`. La vue est
**dérivée** du paramètre, jamais copiée dans un `useState` (voir
`known_bugs.md`) ; changer d'onglet passe par `router.setParams`.
`/(tabs)/history` redirige vers `?tab=sessions` ; le détail d'une séance reste
`/(tabs)/history/<id>`.

---

## En-tête éditorial des écrans (B01)

`components/ui/ScreenHeader` — kicker bleu en capitales, grand titre Oswald
(`fonts.serifBold` 34), filet de 2 px, et un emplacement `right` aligné sur le
kicker (icônes, lien). Extrait **à l'identique** de Nutrition, Progression et
Historique, qui recopient ces styles ; ces écrans ne sont pas migrés (hors
portée) et peuvent l'adopter sans changement visuel.

**Règle** : un écran qui l'emploie masque l'en-tête natif de sa pile
(`headerShown: false` dans le `_layout`). L'en-tête natif est en Archivo : c'est
lui qui faisait paraître Séance et Programmes « d'une autre app ».

Actions associées, déjà présentes dans le dépôt :
- deux actions fréquentes → forme des raccourcis de l'accueil (rayon `lg`,
  titre Oswald 18) ;
- deux raccourcis de navigation → rangée à cases des sous-actions de Nutrition
  (bordure 1 px, libellés Oswald 12 en capitales).

---

## Abonnement et quota serveur (F01)

**Facturation derrière un contrat** : `lib/billing/types.ts` (`BillingProvider`),
un seul point d'accès `lib/billing/index.ts`. L'adaptateur actuel est RevenueCat
(`lib/billing/revenueCat.ts`). Revenir à Google Play Billing en direct =
écrire un adaptateur, rien d'autre ne change (écran, store, tests).

**Prix jamais en dur** : `lib/billing/plans.ts` calcule l'économie de l'annuel
sur les prix de la boutique, arrondie vers le bas.

**Afficher ce qui sera acheté** : les offres Play (essai, prix de lancement) se
lisent sur `defaultOption`, l'option que `purchasePackage` achète
(`toFreeTrial` dans `lib/billing/revenueCat.ts`) ; le prix récurrent se lit sur
le plan de base, jamais sur le produit (qui suit l'option par défaut). Ainsi
une offre créée ou retirée dans la Play Console change l'écran sans nouvelle
version de l'app.

**Quota** : la règle pure dans `lib/mealPhotoQuota` (`limitForTier`,
`mergeServerQuota`), le contrat réseau dans `lib/mealQuotaApi`, le transport
dans `lib/mealQuotaClient`, l'état dans `store/mealPhotoQuotaStore`, et **un
hook** `hooks/useMealPhotoQuota` pour tout écran qui ouvre l'analyse. Le
serveur `lst-quota` est le vrai verrou.

**Identifiant d'appareil** : `lib/deviceIdentity` (`and-<ANDROID_ID>`), stable à
la réinstallation, propre à l'app. Réutilisable pour tout décompte par appareil.

**Service stdlib + SQLite** : `server/lst-quota/` reprend le motif de
`lst-catalog` avec en plus la configuration par fichier d'environnement (aucun
secret dans le code) et des tests `unittest` qui démarrent le vrai serveur HTTP
sur un port libre.

**Garde d'une route par Caddy** : `forward_auth` (natif) fait valider chaque
requête par un petit service avant de la transmettre, sans toucher au service
protégé — ici le routeur d'analyse.

## Demande d'avis Google Play (1.37)

**Règle pure** `lib/reviewPrompt` (`shouldRequestReview`) : 1re demande à la
3e séance terminée, puis au plus une fois tous les 120 jours. **Enveloppe**
`lib/storeReview` (`maybeRequestStoreReview`) : fenêtre officielle par
`expo-store-review`, ne lève jamais, n'enregistre la demande que si Google l'a
reçue, et attend l'hydratation du store `store/reviewPromptStore` pour ne pas
redemander trop tôt. À appeler **après** un moment positif, une fois l'écran
suivant affiché (`REVIEW_PROMPT_DELAY_MS`), jamais depuis un bouton « Noter » :
Google ne dit pas si la fenêtre s'est affichée. Réutilisable pour tout autre
moment positif (objectif atteint, badge) : même appel, autre déclencheur.

---

## Objectifs du jour et widget Android (1.39)

**Règle pure** `lib/dailyGoals` (`buildDailyGoalsSnapshot`) : trois anneaux
(pas/jour, séances/semaine, kcal actives/jour) → `{ value, goal, ratio ≤ 1,
reached }` ou `unavailable` quand la donnée manque. Jamais de 0 à la place
d'une inconnue. Cibles pas et dépense dans `store/dailyGoalsStore` (bornées par
`STEPS_GOAL_LIMITS` / `ACTIVE_KCAL_GOAL_LIMITS`) ; l'objectif hebdo de séances
reste dans `performanceStore`. Les deux cibles font partie de la sauvegarde de
profil (`lib/profileBackup`, champ `dailyGoals`, bornées à l'import ; absentes
d'une sauvegarde ancienne → valeurs courantes). La dépense ne compte vers l'objectif qu'en mode
`measured` ou `estimated` (`resolveDailyEnergyExpenditure`), jamais en repli
`habitual` : une constante du profil n'est pas une progression.

**Pont app → widget** `lib/widgets/dailyGoalsWidget` : l'accueil écrit
l'instantané (valeurs, cibles, libellés déjà traduits, jour local) puis
`requestWidgetUpdate`. Le gestionnaire headless enregistré dans `index.js`
relit l'instantané à chaque rafraîchissement (30 min) et, si Health Connect
répond, remet les pas à jour. Un instantané d'un autre jour perd ses pas et sa
dépense (`expireDailyGoalsWidgetSnapshot`). Modèle réutilisable pour tout
futur widget : **calcul pur partagé + instantané sérialisé + gestionnaire qui
ne dépend d'aucun store** (les stores zustand ne sont pas hydratés en headless).

**Format du widget** : deux entrées dans le sélecteur, un seul rendu
(`widgets/DailyGoalsWidget`) choisi par la taille RÉELLE de la cellule
(`lib/widgets/dailyGoalsLayout`, `WidgetInfo.width/height`) : bandeau 4×1
(mini-anneau + grand chiffre par objectif) ou carte 2×2 (grand anneau des pas,
deux barres). Fond bleu nuit à 65 %, ni titre ni nom d'app. Un widget
redimensionné change de disposition tout seul. **Jamais de taille fixe en dp
dans un widget** : le launcher Samsung rend une cellule deux fois plus haute
que Pixel (voir `known_bugs.md`).

**Bibliothèque retenue** `react-native-android-widget` 0.23.0 (MIT, config
plugin Expo, peer `expo ≥ 54`) : `expo-widgets` officiel est iOS seulement ;
un `AppWidgetProvider` Kotlin maison aurait exigé un plugin natif complet pour
un rendu que la bibliothèque fait déjà (RemoteViews depuis un arbre déclaratif,
SVG via AndroidSVG). Limite connue : le widget est une image, ses polices
sont celles copiées par le plugin (`fonts` dans `app.json`), et son texte ne
suit pas la langue tant que l'app n'a pas écrit un instantané.

---

## Connexion Health Connect (hook partagé)

`hooks/useHealthConnectFlow(onGranted)` → `{ connect, connecting }` : la
demande de permission et ses quatre issues dialoguées (Play Store si absent ou
périmé, page de permissions de l'app si refus, message « hors Play Store » si
refus instantané, erreur SDK brute). L'appelant ne fournit que « quoi relire si
accordé ». Consommé par Nutrition, l'accueil (anneaux « Connecter ») et Stats >
Pas. `lib/healthConnect.openHealthConnectPlayStore` l'accompagne.

---

## Pas du jour (agrégat)

`lib/healthConnect.aggregateStepsToday(hc)` (interne) : `aggregateRecord` Steps
`COUNT_TOTAL` depuis minuit local, 0 sans donnée. Utilisé par `readStepsToday`
(accueil) et `readStepsTodayInBackground` (widget). Tout nouveau total quotidien
se lit ainsi, jamais par somme de `readRecords`.

---

## Health Connect hors premier plan

`lib/healthConnect` : `requestBackgroundReadPermission()` (feuille séparée,
ne lève jamais), `readStepsTodayInBackground()` (renvoie la raison de l'échec
au lieu de l'avaler), `getHealthConnectDiagnostics()` (statut SDK + chaque
autorisation, dont l'arrière-plan), `revokeHealthPermissions()` (signale le
redémarrage requis sur Android 14+). Écran : `hooks/useHealthConnectSettings`
+ `components/settings/HealthConnectSettings`. Recalcul du widget :
`lib/widgets/dailyGoalsWidgetRefresh` (pur).

---

## Promotion Play sans re-téléversement

`scripts/play-upload.py <aab> [piste] [statut] [notes.json]` : téléversement
**reprenable** par l'API Play (morceaux de 8 Mio, jusqu'à 40 reprises au
dernier octet reçu). Remplace `eas submit`, qui envoie l'archive d'un bloc et
casse en `ECONNRESET` sur la connexion du bureau.

`scripts/play-promote.py <versionCode> <notes.json> [piste] [statut]` : promeut
un bundle déjà sur la piste interne vers `production` (ou `alpha`/`beta`) par
l'API Play, en référençant le bundle existant — zéro octet renvoyé, contre 45 à
60 min pour un `eas submit`. Refuse un versionCode absent des bundles. Clé :
`pc-api-key.json` (gitignoré). Lancer avec `python`, pas `python -I`.

`scripts/play-listing.py [fiche.md] [--apply] [--backup sortie.json]` : publie
les descriptions courte et longue des 4 langues depuis
`docs/play-store/FICHE_TEXTES.md` (sections `## Nom (xx-XX)`, deux blocs de
code : courte puis longue). Sans `--apply`, essai à blanc qui indique ce qui
changerait ; refuse un texte trop long (80 / 4 000) ou une langue absente en
ligne. Le titre (30 caractères) n'est envoyé que si la section en donne un,
en bloc de code placé avant la description courte.

`scripts/play-images.py [dossier] [--apply]` : remplace l'image de présentation
(1024 × 500) de chaque langue par `<dossier>/<langue>.png` (défaut
`docs/play-store/assets/feature`). Sans `--apply`, compare l'empreinte en ligne
et la locale ; refuse un format faux ou un fichier sans langue sur la fiche ;
ne commite que si une image change.

`docs/play-store/assets/feature/remplacer-nom.py <source> <sortie> <style>` :
remplace un nom écrit en blanc sur une bannière (masque clair et peu saturé,
inpainting OpenCV, nouvelle police à la hauteur mesurée de l'ancien texte).
Réutilisable pour un autre renommage ; la police « condensee » est une police
Windows (Bahnschrift).

---

## Thème : palettes et polices

`src/theme/palettes.ts` (`PALETTES`) et `src/theme/fonts.ts` (`FONT_THEMES`) :
registres des choix de Réglages > Apparence ; `lst` est le défaut. Ajouter une
palette = une entrée (mêmes 15 rôles, `mode` clair ou sombre, `labelKey`
traduite) ; les seuils de contraste sont imposés par `identite.test.ts`.
Ajouter une police = ses familles dans `src/theme/fontFiles.ts` (`FONT_FILES`,
chargé par `useFonts` au démarrage) puis une entrée `FONT_THEMES`. Couleurs :
`useColors()` ; police active : `fonts.*`, posée par `themeStore.setFont`.

---

## Écrans vivants et recherche (2026-12-26)

- `useTodayKey()` : le jour local, mis à jour à minuit et au retour au premier
  plan. Jamais `new Date()` dans un rendu pour connaître le jour.
- Fonctions pures à appeler dans un `useMemo` sur la liste observée :
  `selectEntriesByDay`, `mergeFoodSearch`, `findFoodById`, `listFoodCategories`,
  `mergeExerciseSearch`. Les getters de store sont réservés aux gestionnaires.
- `useDebouncedSearch(query, search)` puis `<SearchStatus>` : attente entre deux
  frappes, bandeau « hors ligne » avec « Réessayer », résultats locaux conservés.
- `foodUnitLabel(unit, t)` : unité traduite. `scaleNutrition(...)` : nutrition
  d'une entrée ramenée à une autre quantité, sans l'aliment d'origine.

---

## Outillage de vérification

```bash
# un média distant renvoie-t-il de vrais octets (pas un pointeur LFS) ?
curl -sL "$URL" | head -c 8 | grep -q RIFF || echo "ERREUR: pointeur LFS"

# signature d'un AAB (doit être la clé EAS)
python -c "import zipfile;print([n for n in zipfile.ZipFile('app.aab').namelist() if n.endswith('.RSA')])"

# manifeste compilé d'un APK
aapt2 dump xmltree app.apk --file AndroidManifest.xml | grep -i health

# décomposition du poids d'un APK par catégorie
python -c "import zipfile,collections; …"   # voir docs/tests-avant-prod.md
```
