# Tests.md — Stratégie de test

> **Règle fondatrice : un bug corrigé = un test qui l'aurait attrapé.**
> Le bug s'écrit dans [known_bugs.md](known_bugs.md), le test s'écrit ici et dans le code.
> Le portail complet avant publication : [docs/tests-avant-prod.md](docs/tests-avant-prod.md).

---

## Les deux règles qui décident de tout

### 1. Un test qui ne peut pas échouer ne prouve rien

Après avoir écrit un test de régression, **réintroduire volontairement le défaut**
et vérifier qu'il rougit. Puis restaurer.

C'est non négociable : un test de dialogue avait été écrit, validé, commité — il
passait **avant comme après** le correctif. Il ne prouvait rien, et le bug est
resté en production.

```bash
cp src/lib/monModule.ts /tmp/sauvegarde.bak
# réintroduire le défaut
npx jest src/lib/__tests__/monModule.test.ts --ci   # doit ROUGIR
cp /tmp/sauvegarde.bak src/lib/monModule.ts
```

Attendu : **exactement** les tests visés rougissent, les voisins restent verts. Si
tout rougit, le test est trop large ; si rien ne rougit, il est inutile.

### 2. Aucune dépendance à l'horloge, au réseau ou à l'ordre

Un test qui passait le 14 juillet et échouait les autres jours a failli bloquer la
CI. Toute date doit être injectée, jamais lue depuis `new Date()` dans le code
testé.

---

## Commandes

| Quoi | Commande |
|---|---|
| Typage | `npx tsc --noEmit` |
| Tests | `npx jest --ci` |
| Un fichier | `npx jest <chemin> --ci` |
| Lint | `npm run lint` |

⚠️ Utiliser le `npx` de kimi-desktop (le npm standard est cassé sur cette machine).

**État actuel : 43 suites / 347 tests.** Toute baisse du total doit être
**explicable** — nombre exact de cas retirés, et pourquoi. Une baisse inexpliquée
est une régression déguisée.

---

## Ce qui est couvert

| Domaine | Fichier | Ce qu'il protège |
|---|---|---|
| Hydratation du store | `src/store/__tests__/onboardingStore.test.ts` | `merge` ne peut plus lever, `completed` restauré |
| Dialogues | `src/components/ui/__tests__/AppDialog.test.tsx` | hauteur bornée en pixels, pas en pourcentage |
| Health Connect | `src/lib/__tests__/healthConnect.test.ts` | `initialize()` avant lecture des permissions |
| Bilan énergétique | `src/lib/__tests__/energyBalance.test.ts` | conversion pas → kcal, hiérarchie des 4 sources |
| Capacité photo | `src/lib/__tests__/mealPhotoCapability.test.ts` | garde-fou quand la config serveur manque |
| Scan code-barres | `src/lib/__tests__/openFoodFacts.test.ts` | passerelle `/v1/products`, les 4 cas : trouvé, introuvable, serveur non configuré, injoignable |
| Notifications | `src/lib/__tests__/performanceNotifications.test.ts` | déterminisme (`now` injecté) |
| i18n | test de parité | les 4 langues (fr, en, es, de) restent complètes |
| Recherche d'aliments | `src/store/__tests__/foodStore.test.ts` | « aucun résultat » et « serveur injoignable » restent deux états distincts ; les aliments personnels survivent à la fusion |
| Profil (nom/prénom) | `src/store/__tests__/performanceStore.test.ts` | trim, bornage à 60 caractères, chaîne vide → `undefined` ; réhydratation réelle d'un état persisté antérieur |
| Sauvegarde de profil | `src/lib/__tests__/profileBackup.test.ts` | aller-retour export/import ; sauvegarde hostile (nombre, objet, 100 000 caractères) |
| Saisie du poids | `src/lib/__tests__/sanitizeWeightInput.test.ts` | un seul séparateur décimal, 6 caractères maximum |
| Tuiles de l'accueil | `src/constants/__tests__/homeTiles.test.ts` | ni `programs` ni `foods`, exactement 4 entrées |
| Destination du CTA profil | `src/constants/__tests__/routes.test.ts` | « Compléter mon profil » mène à l'écran qui contient réellement les champs |

---

## Ce qui n'est PAS couvert — et le sera par un humain

Ces vérifications n'existent que sur appareil ou à l'écran. Les tests unitaires
ne les remplacent pas.

| À vérifier | Pourquoi les tests ne suffisent pas |
|---|---|
| Démarrage de l'APK release | trois crashs sont passés avec tous les tests verts |
| Rendu visuel après changement de mise en page | CSS et markup valides séparément peuvent ne plus se connaître |
| **Textes des états vides, après tout remaniement de navigation** | la parité i18n vérifie qu'une clé existe, jamais que son texte est encore *vrai*. Un sous-titre a continué de renvoyer vers un onglet supprimé (voir known_bugs.md n°12) |
| **Destination des invitations à compléter un champ** | quand un champ change d'écran, les boutons qui invitent à le renseigner peuvent continuer de pointer vers l'ancien (voir known_bugs.md n°11) |
| Health Connect avec de vraies données | l'émulateur n'a aucune donnée de santé |
| Viewer 3D | les exercices avec modèle ne sont pas dans le catalogue de base |

---

## Validation avant publication — obligatoire

Un `eas submit` n'est légitime qu'après :

1. `npx tsc --noEmit` → 0 erreur
2. `npx jest --ci` → 0 échec
3. build release réussi
4. **APK installé et lancé sur l'émulateur** `SportTracker_Pixel8`
5. `adb logcat -b crash -d` → **vide**
6. AAB signé avec la clé EAS (`META-INF/E96922A6.RSA`)

L'étape 4 aurait évité un crash publié à tous les testeurs, pour quinze secondes
de test.

Tester aussi le **mode trois boutons**, configuration la plus répandue :

```bash
adb shell cmd overlay enable com.android.internal.systemui.navbar.threebutton
```

---

## Ne jamais affaiblir un test pour faire passer la validation

Interdit : supprimer une assertion gênante, ajouter un `skip`, élargir une
tolérance, retirer un cas. Si un test échoue, soit le code est faux, soit le test
l'est — dans les deux cas il faut comprendre avant de toucher.

Un exécutant qui rapporte « tout est vert » doit être **vérifié** : relancer les
tests soi-même et lire le diff.

---

## Tests ajoutés le 2026-08-16 (5 correctifs après la 1.8.0)

Chacun a été **vérifié par sabotage** : le défaut est réintroduit, le test doit
rougir, puis le code est restauré. Le message d'échec obtenu est indiqué.

| Fichier | Ce qu'il prouve | Message obtenu au sabotage |
|---|---|---|
| `src/components/exercises/__tests__/ExerciseDetailView.test.tsx` | l'animation est rendue pour un exercice absent de `exerciseGifs`, `exerciseMedia` et sans `remoteMediaBaseUrl` — le cas de ~850 exercices sur 873 | `Unable to find an element with testID: expo-image` |
| `src/app/(tabs)/progress/__tests__/index.test.tsx` | « Poids actuel » est absent de l'onglet Exercices et présent sur Poids corporel | `Found multiple elements with text: Poids actuel` et `expect(received).toBeNull()` |
| `src/app/(tabs)/__tests__/index.test.tsx` | l'accueil affiche « — » sans pesée, la valeur sinon | `Expected: "—" / Received: "0"` |
| `src/app/__tests__/onboarding.test.tsx` | le prénom saisi arrive dans `performanceStore` ; vide → `undefined`, pas chaîne vide | `Expected: "Marc" / Received: undefined` |
| `src/app/(tabs)/__tests__/profile.test.tsx` | chaque rangée du Profil ouvre la bonne destination | `Expected: "/(tabs)/nutrition/goals" / Received: "/(tabs)/settings"` |

Contre-exemple conservé : le premier test livré pour le média montait
`AnimatedExerciseImage` **seul**, alors que le garde-fou fautif était chez le
parent. Il restait vert avec la régression en place. Il est gardé — il documente
le composant — mais il ne protège de rien. **Toujours tester au niveau où vit le
défaut.**

### Vérification à l'écran (émulateur `SportTracker_Pixel8`)

Un changement visuel n'est pas validé par la suite de tests. Parcours effectué :
onboarding complet, accueil, Progression (3 onglets), Profil, création d'un
programme, séance active. `adb logcat -b crash -d` vide.

## Tests ajoutés le 2026-08-18 (audit UI/UX écran par écran, avant la 1.14.0)

Chaque test ci-dessous a été **vérifié par sabotage** : le défaut a été réintroduit,
le test a rougi, puis le correctif a été remis. Un test qui passe avant comme après
n'aurait rien prouvé.

| Test | Fichier | Ce qu'il attrape | Rouge constaté au sabotage |
|---|---|---|---|
| Fin de séance → historique, jamais session | `src/app/(tabs)/session/__tests__/active.test.tsx` | le `replace` parasite de l'effet de garde | `Number of calls: 2`, dont `/(tabs)/session` |
| Bouton d'abandon sur l'écran de chargement | `src/components/nutrition/__tests__/MealPhotoReview.test.tsx` | l'état `loading` redevenu cul-de-sac | `Unable to find an element with text: Annuler` |
| Pas de détail technique dans l'alerte | idem | le retour de la concaténation `${detail}` | message contenant `fetch failed` |
| « 1 exercice » au singulier | `src/app/(tabs)/session/__tests__/index.test.tsx` | le retour de la clé toujours-plurielle | `Unable to find an element with text: 1 exercice` |
| Minuteur de repos en anglais | `src/components/session/__tests__/RestTimerModal.test.tsx` | tout littéral français réintroduit | mot français rendu alors que `language: 'en'` |
| Libellés visibles des 4 icônes Nutrition | `src/app/(tabs)/nutrition/__tests__/index.test.tsx` | icônes redevenues muettes | `getByText` sur le libellé |

### Ce que ces tests ne peuvent PAS attraper

Deux défauts de cette série sont **invisibles en test unitaire** et n'ont été trouvés
qu'à l'écran, sur l'APK release installé sur `SportTracker_Pixel8` :

- le **chevauchement** du titre Historique avec la barre système (`edges` sans
  `'top'`) : RNTL ne calcule aucune mise en page, tout élément est « présent » ;
- l'**écran blanc** lui-même : il fallait voir le rendu pour constater qu'il n'y
  avait plus rien. Le test de régression écrit ensuite cible la *cause* (le double
  `replace`), pas le symptôme.

C'est le rappel du niveau 4 du portail : un écran se vérifie sur un appareil.

### Piège d'outillage rencontré

`npx jest "src/app/(tabs)/..."` ne trouve **aucun test** : jest interprète le motif
comme une expression régulière et les parenthèses de `(tabs)` cassent la
correspondance. Cibler par nom (`npx jest -t "nom du test"`) ou échapper le chemin.

De même, `npx tsc --noEmit | grep -v "npm notice"` renvoie le code de sortie du
`grep`, pas celui de `tsc` : un `$?` à 1 y signifie « grep n'a rien filtré », pas
« la compilation a échoué ». Rediriger vers un fichier et lire `$?` juste après.


## Tests ajoutes le 2026-08-19 (ajout rapide de calories, pas sur l'accueil)

| Test | Ce qu'il attrape | Rouge constate au sabotage |
|---|---|---|
| Ajout rapide ecrit bien au journal | l'appel a `addFoodEntry` supprime | `Expected length: 1 / Received length: 0` |
| Macros a 0 sur un ajout calorique | une repartition macro devinee | idem |
| Total du jour augmente du montant | le total non recalcule | idem |
| Pas + calories rendus sur l'accueil | le rendu des metriques retire | `Unable to find an element with text: 8000 pas` |
| Aucun « 0 » trompeur sans donnee | un fallback a zero | — |

**Piege rencontre pendant la verification** : le premier sabotage de l'ajout rapide a
ete applique sur `QuickCaloriesModal.tsx`, alors que l'appel a `addFoodEntry` se
trouve dans `nutrition/index.tsx`. Le `sed` n'a rien modifie, le test est reste vert,
et cela ressemblait a un test qui ne prouve rien. **Toujours verifier que le sabotage
a reellement change le fichier** (relire la ligne apres modification) avant de
conclure qu'un test est inutile.

**Non verifiable sur emulateur** : l'affichage reel des pas. L'image `google_apis`
n'embarque pas Health Connect. Seul l'etat « donnee indisponible » a pu etre constate
a l'ecran ; l'affichage des valeurs demande un appareil reel.

## Test ajoute le 2026-08-19 (catalogue d'exercices par defaut)

`src/store/__tests__/communityCatalogDefault.test.ts` importe
`community/bodyweight-fitness-beginner.json` TEL QUEL, sans installer aucun
pack au prealable, et verifie que les 12 exercices qu'il reference se
resolvent tous et que chaque jour importe contient au moins un exercice.

Sabotage : import remis sur `exercises.core.json` (22 exercices) -> le test
rougit avec les 12 noms exacts dans `unknownExercises`
(« Bodyweight Squat », « Dead Bug », ... ). Restaure -> vert.

**Piege de fixture identifie en ecrivant ce test** : les tests d'import
existants de `programStore.test.ts` installent deja le catalogue complet dans
un `beforeAll`, ce qui les faisait passer meme quand l'app reelle, au premier
lancement, ne le contenait pas. Un test isole, dans son propre fichier, sans
cette installation prealable, etait necessaire pour prouver le defaut.

## Test ajoute le 2026-08-21 (noms d'exercices)

`scripts/validate-exercise-names.test.js` lance le validateur sur le vrai catalogue et
echoue s'il reste une violation BLOQUANTE (R1 unicite / R2 materiel / R4 vide).

R3 (coherence de mouvement) est volontairement NON bloquante : trop de faux positifs
(« Floor Press » -> « Developpe couche au sol » est correct mais viole la regle). Elle
sert de rapport a relire, pas de barriere.

Sabotage verifie : en reintroduisant le doublon d'origine (offline-110 et offline-283
tous deux « Elevation laterale aux halteres ») le validateur sort en 1 et le test
rougit ; apres restauration il repasse au vert.

**Ce que ce test aurait attrape** : le defaut vivait dans les donnees depuis des mois,
invisible pour toute la suite existante — aucun test ne regardait la coherence entre
`name`, `nameFr` et `equipment`.

## Piege d'execution : `npx jest --ci` n'est PAS `npm test -- --ci`

Le 2026-08-22, deux suites (`MealPhotoReview`, `AppDialog`) ont echoue avec
`npx jest --ci`, chacune apres ~13 s, alors qu'elles passaient isolement. Avec
`npm test -- --ci` — la commande du depot, qui ajoute `--runInBand` — les
66 suites et 480 tests passent.

Cause : `npx jest` lance les suites EN PARALLELE. Le catalogue d'exercices fait
1,6 Mo et est importe par plusieurs suites ; la contention fait deborder les
delais.

**Toujours utiliser `npm test`**, pas `npx jest` directement. Un echec obtenu
avec la mauvaise commande fait perdre du temps a chercher une regression qui
n'existe pas.
## Retour arriere : `src/app/(tabs)/__tests__/backBehavior.test.tsx`

Deux niveaux, parce que la valeur seule ne prouve rien et le comportement seul
ne prouve pas qu'il est branche :

1. **Cablage** — `TabLayout` est rendu avec `<Tabs>` mocke ; le test verifie que
   la prop `backBehavior` vaut bien `history`.
2. **Comportement** — le VRAI `TabRouter` d'expo-router est instancie avec la
   vraie liste des 11 onglets ; cinq parcours reels sont rejoues puis un
   `GO_BACK` est applique. Chaque cas assert deux choses : `history` ramene au
   menu precedent, ET le defaut de la bibliotheque (`undefined`) ramenait bien a
   `index` — c'est l'oracle qui documente la cause.

Deux gardes completent : l'accueil reste la destination quand il EST le menu
precedent, et depuis l'accueil initial le retour laisse sortir de l'application
(pas de piege).

Sabotage verifie le 2026-08-27 : en retirant `backBehavior="history"` de
`src/app/(tabs)/_layout.tsx`, le test de cablage rougit
(`Expected: "history" / Received: undefined`) ; apres restauration, 8/8 au vert.

Verifie aussi sur l'emulateur (APK release 1.23.0, `SportTracker_Pixel8`) :
Profil -> Reglages -> retour = Profil (position de defilement conservee), puis
retour = Nutrition, puis retour = Accueil. `adb logcat -b crash -d` vide.

## Poids Health Connect : `healthWeightMerge` + `healthConnect` + HomeScreen

Trois niveaux, chacun avec son sabotage verifie le 2026-08-27 :

1. **Regle pure** — `src/lib/__tests__/healthWeightMerge.test.ts` couvre les six
   cas de `resolveHealthWeightMerge` : ajout, saisie manuelle plus recente
   preservee, remplacement d'une pesee plus ancienne (id conserve), idempotence,
   relevé ancien versé à l'historique sans voler la premiere place, et entree
   heritee sans champ `source` traitee comme une saisie.
   *Sabotage* : `sameDay.date >= sample.time` inverse en `<` -> 5 tests rouges.

2. **Contrat des permissions** — `src/lib/__tests__/healthConnect.test.ts`
   verifie que `hasHealthPermissions()` reste **true** quand le poids est
   refuse. C'est la regression qui compte : le poids dans le groupe requis
   ferait perdre l'affichage des pas a tous les utilisateurs deja autorises.
   *Sabotage* : `Weight` deplace dans `REQUIRED_PERMISSIONS` -> 5 tests rouges,
   dont trois qui n'ont rien a voir avec le poids — preuve que le defaut se
   propage.

3. **Cablage** — `src/app/(tabs)/__tests__/index.test.tsx` verifie que l'ecran
   d'accueil verse bien le releve dans `bodyWeightStore` avec
   `source: 'healthConnect'`, et qu'avec la permission refusee il ne lit meme
   pas le poids et ne touche pas aux pesees existantes.
   *Sabotage* : appel a `syncHealthWeight` retire -> 1 test rouge.

**Ce que ces tests NE prouvent PAS** : aucune lecture reelle de Health Connect
n'a ete faite. L'emulateur `SportTracker_Pixel8` n'a pas l'application Health
Connect, donc ni la feuille de permission ni un vrai enregistrement de poids
n'ont ete exerces. Seuls le build, la declaration de la permission dans l'APK
installe et l'absence de crash au demarrage ont ete verifies sur appareil.
La chaine complete reste a valider sur un telephone reel avec Health Connect
et au moins une pesee enregistree.

## Instructions francaises : `src/data/__tests__/instructionsFr.test.ts`

Quatre garanties sur les donnees, pas sur le code :

1. les 873 fiches ont bien des `instructionsFr` ;
2. aucune occurrence de `banque` / `banques` / `banquette` / `banctte` — les
   quatre formes, parce que la troisieme est le meme defaut et la quatrieme est
   ce qu'une correction naive sans `\b` produisait ;
3. aucune phrase restee en anglais (marqueurs sans ambiguite : « this will be
   your », « starting position », « kneel in front »…) ;
4. aucun adjectif feminin apres « banc » (`banc plate`, `banc inclinée`…) : le
   genre change en corrigeant, les accords doivent suivre.

Sabotage verifie le 2026-08-29 : en remettant « une banquette plate » sur
`offline-180` et la phrase anglaise sur `offline-419`, deux tests rougissent ;
apres restauration, 7/7 au vert et 516 tests sur 69 suites.

**Ce que ce test aurait attrape** : un defaut present dans les donnees depuis
des mois, invisible pour les 509 tests existants — aucun ne lisait le contenu
des instructions.


## Quota photo : règle pure + garde d'écran

Deux niveaux, deux sabotages vérifiés le 2026-09-16 :

1. **La règle** — `src/lib/__tests__/mealPhotoQuota.test.ts` : limite à 2, décompte,
   blocage au 2e repas, remise à zéro le lendemain, état corrompu (négatif ou
   aberrant), et date **locale** et non UTC.
   *Sabotages* : limite portée à 3 → 5 tests rouges ; suppression du test de date
   dans `resolveQuota` → le test de remise à zéro rougit seul.

2. **Le garde** — `src/app/(tabs)/nutrition/__tests__/photoQuota.test.tsx` : l'écran
   laisse passer à 1 repas, bloque à 2 en annonçant le compte payant, rouvre
   l'accès le lendemain, et surtout **ne sollicite pas `canUseMealPhoto()`** quand
   le quota est atteint — sinon la caméra s'ouvrirait avant le blocage.
   *Sabotage* : `if (quota.reached)` remplacé par `if (false)` → 1 test rouge.

**Non vérifié à l'écran** : l'écran « limite atteinte » n'a pas été photographié
sur l'émulateur. Amener le compteur à 2 exigerait deux analyses réelles (serveur
+ caméra), et l'APK release n'est pas débogable, donc le compteur AsyncStorage
n'est pas amorçable par `adb`. Le test de composant couvre le rendu et le
contenu de cet écran.


## Dépense d'une séance (C01)

`src/lib/__tests__/sessionCalories.test.ts` (10 tests) et
`src/app/(tabs)/history/__tests__/sessionDetailCalories.test.tsx` (3 tests).

Le test clé n'est pas mathématique mais empirique : **une séance typique d'une
heure doit rester dans 200–400 kcal**, la plage mesurée par la littérature. Une
formule élégante qui sort de cette plage est fausse.

Sabotages vérifiés le 2026-09-22, chacun rougit :
- dépense **brute** au lieu de nette → « retire le métabolisme de repos » ;
- suppression du plafond de durée → « plafonne la durée d'une séance oubliée » ;
- la charge n'influence plus le MET → 2 tests (lourde > légère, bornes du MET) ;
- **poids actuel** au lieu du poids à la date de la séance → test de câblage.

Piège rencontré en écrivant les tests : une fixture à **une seule série** sur
60 min déclenchait le plafond (1 × 4 min), et le test attendait 210 kcal pour en
recevoir 15. Le code était juste, la fixture ignorait sa propre règle.


## Historique dépense et pas (A01 / A02)

| Fichier | Couvre |
|---|---|
| `lib/__tests__/energyBreakdown.test.ts` (7) | les deux modes exclusifs, séances « dont », pas de devinette pour un jour passé |
| `lib/__tests__/energyHistory.test.ts` (11) | jour local aux deux bords, poids à la date, invariant historique = bilan du jour, agrégats mois/année, début d'historique |
| `lib/__tests__/healthConnect.test.ts` (+4) | agrégation par jour, zéro traité comme absence, découpage `DAYS`, dégradation sans module |
| `app/(tabs)/history/__tests__/energyHistoryScreen.test.tsx` (7) | onglets, lignes, états vides, rappel de profondeur |

**Rétrocompatibilité** : les 33 tests existants de `energyBalance` passent sans
modification — sans séance, le calcul est strictement l'ancien.

Sabotages vérifiés le 2026-09-22, chacun rougit :
- clé de jour UTC au lieu de locale → 1 test ;
- l'historique devine une activité (`allowHabitualEstimate: true`) → 2 tests ;
- double comptage : séances ajoutées à l'activité mesurée → 2 tests.

Vérifié sur l'émulateur : homme, 80 kg, 180 cm, 32 ans → « Corps 1 770 »,
exactement Mifflin-St Jeor (800 + 1 125 − 160 + 5). « Activité inconnue sur 1 j »
affiché à raison (ni pas, ni séance, ni Health Connect sur l'émulateur).

**Non vérifié à l'écran** : les lignes avec pas et calories mesurées réelles —
l'émulateur n'a pas Health Connect. Couvert par les tests de composant.


## Harmonisation Séance et Programmes (B01)

`app/(tabs)/__tests__/sessionProgramsHeader.test.tsx` (7) : les deux piles
masquent leur en-tête natif ; les deux écrans dessinent `ScreenHeader` en Oswald ;
pas de titre « Séance en cours » en double ; les grandes actions de Programmes
gardent leur destination et leur police Oswald.

Sabotages vérifiés le 2026-09-22, chacun rougit :
- en-tête natif réactivé (`headerShown: true`) → 1 test ;
- titre de `ScreenHeader` en Archivo → 2 tests ;
- « Séance en cours » répété sous l'icône → 1 test ;
- grandes actions en Archivo → 1 test.

Vérifié sur l'émulateur (APK release) : Séance vide, avec programme déplié et
jour choisi, séance en cours ; Programmes vide et avec un programme ; logcat
crash vide.


## Abonnement et quota serveur (F01)

| Fichier | Couvre |
|---|---|
| `server/lst-quota/test_lst_quota.py` (16, `python -m unittest`) | jour local, droit RevenueCat (grâce, sans fin), cache et `refresh`, panne RevenueCat, idempotence, 402 au 3e repas, anciennes versions admises puis coupées, rétention 30 jours |
| `lib/__tests__/mealPhotoQuota.test.ts` (+6) | paliers 2/100, fusion serveur/téléphone (maximum des compteurs, palier, autre jour) |
| `lib/__tests__/mealQuotaApi.test.ts` (7) | signe du décalage, en-têtes, requêtes, lecture des réponses, identifiants d'analyse, identifiant d'appareil |
| `lib/billing/__tests__/billing.test.ts` (11) | économie de l'annuel calculée, présélection, traduction RevenueCat, annulation vs erreur, pas de succès sans droit |
| `store/__tests__/mealPhotoQuotaStore.test.ts` (4) | déclarations hors ligne conservées puis renvoyées dans l'ordre, `refresh` après achat |
| `components/subscription/__tests__/Paywall.test.tsx` (11) | contexte, gain 2→100, annuel présélectionné, prix répété, erreurs, conditions, abonné, succès |
| `components/nutrition/__tests__/MealPhotoReviewQuota.test.tsx` (3) | 402 sans alerte d'erreur, état rangé, en-têtes envoyés |
| `nutrition/__tests__/photoQuota.test.tsx` (7) | offre au 2e repas gratuit, verrou serveur après réinstallation, abonné au-delà de 2, limite à 100 sans vente |
| `nutrition/__tests__/addPhotoQuota.test.tsx` (2) | **régression** : le bouton photo d'« Ajouter un repas » respecte la limite |

Sabotages vérifiés le 2026-09-22, chacun rougit : bouton photo sans garde ;
402 traité comme une panne ; fusion au minimum ; économie arrondie vers le
haut ; pas de `refresh` après l'achat ; succès sans droit actif ; déclaration
retirée avant confirmation du serveur ; serveur `>` au lieu de `>=` ; jour UTC ;
`consume` non idempotent.

**Non vérifiable sans configuration d'Islam** : un achat réel (compte
RevenueCat, profil marchand, produits Play).


## Écran Stats (fusion Progression + Historique)

| Fichier | Couvre |
|---|---|
| `components/ui/__tests__/SegmentedTabs.test.tsx` | variante par défaut ; variante défilante : l'onglet actif est **centré**, borné au défilement possible, quel que soit l'ordre des mesures |
| `components/history/__tests__/SessionHistoryList.test.tsx` | regroupement par jour, séance libre, lien vers le détail, état vide |
| `progress/__tests__/index.test.tsx` | **régression** : changement de `tab` sur un écran déjà monté ; `setParams` à l'appui ; Séances ; `tab` inconnu ; en-tête Stats |
| `progress/__tests__/statsActivity.test.tsx` | vues Dépense et Pas (tests déplacés de l'ancien écran Historique) |
| `history/__tests__/historyRedirect.test.tsx` | `/history` redirige vers `?tab=sessions` |
| `__tests__/index.test.tsx` (+4) | **régression** : les pas mènent aux pas, le poids au poids ; sans pas, chevron collé au poids |

Sabotages vérifiés le 2026-09-26, chacun rougit : `useState` initialisé par le
paramètre ; un seul bouton pour la bande ; onglet calé à gauche au lieu
d'être centré ; suppression de `scrollTo` ; chevron sorti du groupe du poids.

## Serveur d'analyse injoignable (1.32)

`components/nutrition/__tests__/MealPhotoReview.test.tsx` (+3) : caméra
affichée pendant que la sonde `/health` est en attente ; sonde rejetée ou
HTTP 503 → « Analyse indisponible », jamais le message d'échec d'analyse.
Sabotages vérifiés le 2026-09-26 : écran d'attente remis, anciennes clés
d'erreur remises ; chacun rougit.

## Quota photo par analyse réussie (1.35)

| Fichier | Couvre |
|---|---|
| `components/nutrition/__tests__/MealPhotoReviewQuotaCount.test.tsx` | **régression** : 2 analyses sans enregistrer, la 3e refusée sans appel serveur ; échec (aucun aliment, HTTP 500) sans décompte ; pas de double décompte à l'ajout au journal ; abonné à 100/100 |
| `app/__tests__/mealPhotoQuotaSession.test.tsx` | **régression** : le résultat de la dernière analyse autorisée reste affiché ; l'offre apparaît à la tentative suivante |

Sabotages vérifiés le 2026-10-15, chacun rougit : garde retirée (2 tests),
ancien décompte à l'enregistrement (3), double décompte (1), décompte des
analyses ratées (1), garde d'entrée réactive de l'écran (2), signal
`onQuotaExceeded` ignoré (1).

## Historique Health Connect (1.36)

`lib/__tests__/healthConnect.test.ts` (+2) : **régression**, les pas restent
quand les calories sont refusées (rouge avec l'ancien `Promise.all`) ; `null`
quand les trois lectures sont refusées. Le correctif natif (patch de la
bibliothèque) se vérifie sur appareil réel : Stats → Pas, puis Dépense.

## Demande d'avis Google Play (1.37)

| Fichier | Couvre |
|---|---|
| `lib/__tests__/reviewPrompt.test.ts` | règle : rien avant 3 séances, demande à 3, pas de redemande avant 120 jours, date illisible non bloquante ; enveloppe : demande mémorisée, fenêtre indisponible ou échec Google sans mémorisation ni exception, stockage non lu → rien |
| `app/(tabs)/session/__tests__/active.test.tsx` (+2) | fin de séance : appel avec le nombre de séances, **après** 1,5 s (rien à 1 499 ms) ; rien si on continue la séance |

Sabotages vérifiés le 2026-10-18, chacun rougit : seuil à 2 (2 tests), délai de
120 jours retiré (2), mémorisation retirée (2), garde d'hydratation retirée
(1), appel immédiat pendant la navigation (1), appel retiré (1). L'affichage
réel ne se teste que sur une version installée depuis le Play Store (piste de
test interne) : Google n'affiche rien pour un APK installé à la main.

## Essai gratuit Play (1.38)

| Fichier | Couvre |
|---|---|
| `lib/billing/__tests__/billing.test.ts` (+4) | essai lu sur l'option **achetée** (`defaultOption`), semaine convertie en 7 jours, durée en mois sans conversion, aucun essai sur le plan de base ; **prix récurrent du plan de base, jamais « 0 € »** même si le produit porte le prix de la phase gratuite |
| `components/subscription/__tests__/Paywall.test.tsx` (+3) | sans essai, rien ne parle d'essai ; avec essai : durée sur la carte annuelle, bouton « Essayer gratuitement », « 7 jours gratuits, puis 79,99 € / an », mention de résiliation ; l'essai suit l'offre sélectionnée (mensuel = abonnement normal) |

Sabotages vérifiés le 2026-10-18, chacun rougit : prix lu sur le produit (0 €),
semaine non convertie, essai lu sur le plan de base, bouton toujours
« S'abonner », mention légale retirée, essai de l'annuel affiché sur le
mensuel. L'affichage réel ne se voit qu'avec l'offre `essai-7j` **active** et
un compte Google jamais abonné à `lst_premium`, sur une version installée
depuis le Play Store.

## Objectifs du jour et widget Android (1.39)

| Fichier | Couvre |
|---|---|
| `lib/__tests__/dailyGoals.test.ts` | ratio borné à 1, `reached`, donnée absente → `unavailable` (jamais 0), zéro pas = progression à 0, arrondi, négatif refusé, objectif à zéro sans division ; `clampGoal` bornes et valeurs invalides |
| `store/__tests__/dailyGoalsStore.test.ts` | setters bornés ; `merge` restaure les deux champs ; stockage absent, corrompu ou hors bornes → défaut |
| `lib/__tests__/dailyGoalsWidgetSnapshot.test.ts` | aller-retour AsyncStorage le même jour ; **le lendemain, pas et dépense redeviennent inconnus, pas les séances** ; JSON corrompu ou incomplet refusé |
| `lib/__tests__/dailyGoalsWidget.test.tsx` | Android : instantané écrit puis `requestWidgetUpdate` ; iOS : rien ; échec natif avalé ; gestionnaire : état vide sans instantané, anneaux tels quels, pas rafraîchis depuis Health Connect sans toucher aux autres anneaux, clics et autres widgets ignorés ; `ringSvg` piste seule à 0, arc borné |
| `widgets/__tests__/DailyGoalsWidget.directive.test.ts` | **régression** : `"use no memo"` reste en première ligne du fichier widget (sans elle, widget vide sur le launcher — voir `known_bugs.md`) |
| `lib/__tests__/dailyGoalsLayout.test.ts` | choix bandeau / carte selon la forme de la cellule (4×1, 2×2, 4×2, taille inconnue) ; métriques bornées (hauteur du bandeau, anneau de la carte, barre utile) |
| `widgets/__tests__/DailyGoalsWidget.tree.test.tsx` | **régression** : arbre construit par le vrai `buildWidgetTree` de la bibliothèque — bandeau (3 mini-anneaux, chiffres, libellé + objectif, ni titre ni marque, fond `#a60e1727` = 65 %), carte (1 anneau, `2/3`, `410/500`, barres remplies au prorata), bascule de disposition au redimensionnement, tirets sans donnée, état vide — rouge avec un fragment `<>`, une disposition fixe, un fond opaque ou une barre fixe |
| `lib/__tests__/profileBackup.test.ts` (+3) | objectifs pas/dépense : aller-retour sauvegarde → restauration ; sauvegarde antérieure à 1.39 sans `dailyGoals` → valeurs courantes conservées ; chaîne ou hors bornes → valeur courante ou borne, jamais la valeur reçue |
| `app/(tabs)/__tests__/index.test.tsx` (+5) | sans Health Connect ni profil : « Connecter » / « Profil », séances 0 / 3 ; pas 6 240 face à 8 000 et 2 séances de la semaine (dimanche exclu) ; **la dépense « habituelle » du profil ne compte pas** ; anneaux et « Régler » → bons écrans ; même instantané publié vers le widget |

Sabotages vérifiés le 2026-10-20, chacun rougit : expiration retirée (1),
dépense habituelle comptée (1), ratio non borné (1), pas Health Connect
ignorés dans le gestionnaire (1), fragment `<>` réintroduit dans l'anneau (2),
restauration des objectifs retirée (1), borne retirée à l'import (1) ;
le 2026-10-22 : disposition fixe (3), fond opaque (1), barre fixe (1), carte
non redessinée par l'accueil (1). Le rendu du widget (image RemoteViews,
polices copiées par le plugin) ne se voit que sur appareil : voir la
vérification à l'écran ci-dessous.

## Connexion Health Connect depuis l'accueil et Stats (1.39.3)

| Fichier | Couvre |
|---|---|
| `lib/__tests__/dailyGoals.test.ts` (+4) | `resolveGoalRingTap` : progression → historique ; pas « Connecter » → connexion ; dépense « Profil » → profil, « Connecter » → connexion ; séances indisponibles → historique |
| `hooks/__tests__/useHealthConnectFlow.test.tsx` | accordée → `onGranted`, aucun dialogue ; non installé → Play Store ; refus → page de permissions de l'app ; refus instantané → message « hors Play Store » ; erreur SDK → message brut |
| `components/history/__tests__/EnergyHistoryList.test.tsx` | Stats > Pas sans permission : bouton « Connecter Health Connect » qui appelle `onConnect`, aucun détour par Nutrition ; pas de bouton pendant la connexion ni une fois accordée |
| `app/(tabs)/__tests__/index.test.tsx` (+3, 1 réécrit) | anneau « Connecter » (pas, dépense) → `requestHealthPermissionsWithStatus`, puis le jour relu remplace « Connecter » ; « Profil » → profil sans demande ; avec données → historiques |
| `app/(tabs)/progress/__tests__/statsActivity.test.tsx` (1 réécrit, +1) | permission accordée sans pas → aucun bouton ; sans permission → bouton qui lance la demande |

Sabotages vérifiés le 2026-10-26, chacun rougit : règle « toujours historique »
(3), « Profil » ignoré (1), `onGranted` oublié (1), retour vers Nutrition (2).
Vérifié sur l'émulateur : l'appui sur l'anneau ouvre la feuille Health Connect.

## Widget en arrière-plan et Health Connect dans Paramètres (1.39.4)

| Fichier | Couvre |
|---|---|
| `lib/__tests__/dailyGoalsWidgetRefresh.test.ts` | recalcul app fermée : pas frais → pas ET dépense recalculés (même règle que l'accueil) ; lendemain → kcal des séances d'hier retirées ; nouvelle semaine → séances à 0 ; lecture impossible même jour → instantané conservé ; lendemain → pas et dépense inconnus ; ancien instantané sans entrées → seuls les pas |
| `lib/__tests__/dailyGoals.test.ts` (+3) | `goalActiveKcalFrom` : mesure / estimation, connecté sans activité = 0, repli habituel ou profil incomplet = null |
| `lib/__tests__/dailyGoalsWidgetSnapshot.test.ts` (+3) | entrées valides conservées, profil partiel accepté, entrées illisibles ignorées sans perdre l'instantané |
| `lib/__tests__/dailyGoalsWidget.test.tsx` (1 réécrit, +1) | gestionnaire : lecture d'arrière-plan réussie → anneaux recalculés et trace `ok` ; refus → instantané conservé et raison tracée |
| `hooks/__tests__/useHealthConnectFlow.test.tsx` | la connexion accordée ouvre ensuite la feuille d'arrière-plan ; jamais en cas d'échec |
| `components/settings/__tests__/HealthConnectSettings.test.tsx` | statut par état (chargement, connecté, non connecté, non installé, à mettre à jour, indisponible) ; connecter puis relire ; 4 autorisations et trace du widget ; bouton arrière-plan et guidage si refus ; réinitialiser avec confirmation et consigne de redémarrage ; échec natif montré ; Play Store si absent |

Sabotages vérifiés le 2026-10-27, chacun rougit : gestionnaire sans relecture
(1), dépense figée (2), semaine non remise à zéro (1), séances d'hier comptées
(1), pas de feuille d'arrière-plan (1), réinitialisation sans confirmation (2),
statut toujours « connecté » (2). Vérifié sur l'émulateur (APK release) : app
tuée, refus puis succès du rafraîchissement ; réinitialisation, redémarrage,
reconnexion par les deux feuilles.

## Permission d'arrière-plan retirée (1.39.4, vc 61)

| Fichier | Couvre |
|---|---|
| `lib/__tests__/healthConnect.test.ts` (+2) | drapeau `BACKGROUND_READ_DECLARED` faux : `requestBackgroundReadPermission` ne touche pas le module natif et renvoie false ; diagnostics `background: false, backgroundSupported: false` même si HC la rapporte ; la feuille de connexion ne la contient pas |
| `components/settings/__tests__/HealthConnectSettings.test.tsx` (+1) | arrière-plan non déclaré : 3 autorisations, ni ligne arrière-plan, ni bouton, ni état du widget ; Réinitialiser reste |

Sabotages vérifiés le 2026-10-28, chacun rougit : garde du drapeau retirée dans
`requestBackgroundReadPermission` (1), état du widget affiché sans garde (1),
`backgroundSupported` forcé à vrai dans Paramètres (1), texte d'aide arrière-plan toujours affiché (1).

## Nom Platelift (1.40.0, vc 62)

`src/config/__tests__/brand.test.ts` :
- `app.json` → `expo.name` vaut `APP_NAME` (`src/config/brand.ts`) et plus
  aucun champ ne contient « Life Sport Tracker » (texte de la caméra compris) ;
- aucune traduction des 4 langues ni le repli Health Connect ne garde l'ancien
  nom ;
- `community/index.json` ne signe plus aucun programme de l'ancien nom.

Sabotages (2026-11-06) : ancien nom remis dans une traduction anglaise → rouge ;
dans `expo.name` et dans un auteur de programme → 2 tests rouges.

## Pas du jour par agrégat (Samsung, 2026-11-06)

`lib/__tests__/healthConnect.test.ts` (+2, 1 remplacé) :
- `readStepsToday` lit `aggregateRecord` Steps depuis minuit local : deux sources
  brutes de 5000 pas chacune (montre + téléphone) donnent 5000, pas 10000 ;
- `readStepsTodayInBackground` (widget) lit le même agrégat ;
- jour sans donnée (`COUNT_TOTAL` absent) → 0.

Sabotages (2026-11-06) : ancien code (somme brute) → 3 rouges ; repli `?? 0`
retiré → 1 rouge.

## Visuels Play à l'ancien nom (2026-11-07)

Pas de test automatique : le nom est dans les pixels. Contrôle reproductible :
`python scripts/play-images.py` (essai à blanc) doit afficher « (identique) »
pour les 4 langues, c'est-à-dire que l'empreinte en ligne est celle de
`docs/play-store/assets/feature/<langue>.png`. Contre-épreuve faite avant
l'envoi : les empreintes en ligne différaient pour les 4 langues ; un dossier
dont les fichiers ne portent pas un code de langue de la fiche est refusé.
Rendu vérifié à l'œil : zone modifiée limitée au nom (différence de pixels
bornée à x 141–455, y 67–116), haltère et symbole intacts ; vidéos relues aux
coupures 2,4 s et 28,9 s.

## Personnalisation : palettes, polices, roue dentée (2026-11-07)

`src/theme/__tests__/identite.test.ts` :
- `lst` reste la palette par défaut, aux couleurs exactes ;
- T3 : chaque famille citée par un thème de police est chargée par `FONT_FILES`
  (sinon police système sans erreur) ;
- T4 (par palette) : contraste WCAG ≥ 4,5 pour le texte, le texte secondaire
  sur cartes, `primaryText` sur `primary`, l'accent et `tertiary` ; ≥ 3 pour le
  texte estompé et ≥ 3,5 pour `danger` (seuils de `lst`) ;
- T5 : noms de palettes et de polices traduits dans les 4 langues.

`src/store/__tests__/themeStore.test.ts` (+2) : `setFont` change aussitôt les
jetons de `fonts` ; une police persistée est active dès la réhydratation.

`src/app/(tabs)/__tests__/index.test.tsx` (+1) : la roue dentée de l'en-tête
de l'accueil ouvre `/(tabs)/settings`.

Sabotages (2026-11-07), chacun → 1 rouge : `activateFont` retirée de `setFont` ;
retirée de la réhydratation ; `Barlow_800ExtraBold` retirée de `FONT_FILES` ;
texte secondaire de « Nuit » assombri à `#4a5568` ; roue dentée vers le profil.

Pas de test pour l'arrondi de la carte 1RM (style pur) : vérifié à l'écran.

## Quota serveur : jour de l'analyse (2026-11-12)

`server/lst-quota/test_lst_quota.py` (+2, 18 au total) :
- un arriéré d'analyses vieilles de 60, 20, 9, 3 et 1 jours, déclaré d'un coup,
  laisse le compteur du jour à 0 ; une analyse du jour compte 1 ;
- un instant futur ou antérieur à 2026 compte aujourd'hui.

Sabotage (2026-11-12) : `analysis_day` court-circuité → 1 rouge.
Contrôle réel : émulateur avec historique, analyse acceptée, serveur à 1 pour
le jour ; `deploy-from-pc.sh` : 3e analyse refusée (402).

## Passe d'audit du 2026-12-26

**Jest applique le React Compiler** (`supportsReactCompiler` dans
`jest.config.js`), comme l'app livrée, et tourne à l'heure de Paris
(`process.env.TZ`) : sans cela, les écrans figés et les erreurs de jour UTC
restaient verts.

| Fichier | Ce qu'il garde |
|---|---|
| `src/app/(tabs)/__tests__/liveScreens.test.tsx` | repas, aliment, fiche visibles sans recharger ; passage à minuit ; recherche hors ligne |
| `src/hooks/__tests__/useTodayKey.test.tsx` | le jour change à minuit et au retour au premier plan |
| `src/app/(tabs)/programs/__tests__/dayEditor.test.tsx` | champ vidé puis ressaisi, virgule |
| `src/app/(tabs)/session/__tests__/active.test.tsx` | saisie illisible, journée vide, séance sans série, repos |
| `src/store/__tests__/activeSessionStore.test.ts` | séance conservée, remplacement d'exercice, repos à 0 s |
| `src/store/__tests__/programStore.test.ts` | relecture complète, import mal formé |
| `src/lib/__tests__/profileBackup.test.ts` | sauvegarde vérifiée avant remplacement |
| `src/storage/__tests__/storageAdapter.test.ts` | ligne < 2 Mo, emoji non coupé, rien d'écrasé |
| `src/lib/__tests__/healthConnect.test.ts` | calories par agrégat, lectures indépendantes |
| `src/store/__tests__/exerciseSearch.test.ts`, `foodStore.test.ts` | réponse en retard ignorée |
| `src/lib/__tests__/restTimerNotifications.test.ts` | heure de reprise silencieuse, même identifiant |
| `src/components/__tests__/iconButtonsNamed.test.ts` | aucun bouton à icône seule sans nom (lit toutes les sources) |

**Sabotages (2026-12-26)** : 31 défauts réintroduits un par un, chacun → au moins
1 rouge. Six premières versions restaient vertes parce qu'elles ne reproduisaient
pas le vrai défaut : pour un écran figé, il faut remettre le getter obtenu par
`useStore((s) => s.getX)` ET sa présence dans les dépendances. Un
`useStore.getState().getX()` n'est pas mis en cache et ne prouve rien.
