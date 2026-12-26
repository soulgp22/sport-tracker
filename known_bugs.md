# known_bugs.md — Bugs rencontrés et comment ne pas les refaire

> Un bug corrigé s'écrit ici **et** donne un test dans [Tests.md](Tests.md).
> Lire ce fichier **avant** de diagnostiquer : le symptôme est peut-être déjà connu.
> Format : symptôme observable → cause racine → correctif → comment l'éviter.

---

## Le motif qui revient : l'erreur avalée en silence

**Trois bugs distincts, une même mécanique.** Une exception réelle est attrapée par
un `catch` qui la transforme en état d'apparence normale. Le défaut devient
invisible et survit des jours.

| Symptôme | Erreur avalée par |
|---|---|
| Écran blanc au démarrage | le `.catch()` interne du middleware `persist` de zustand |
| Health Connect toujours déconnecté | `catch { return null }` de `safeCall` |
| Bundles DOM accumulés | Gradle qui ignore un dossier produit par un outil tiers |

**Règle :** un `catch` qui renvoie une valeur de repli doit **journaliser** l'erreur
(au moins sous `__DEV__`). Le repli reste identique, mais l'échec cesse d'être muet.

---

## 1. L'app se lance et se ferme immédiatement (1.3.1)

**Symptôme** — écran de démarrage, puis le processus meurt. Aucun message.

**Cause** — `expo-navigation-bar` installé en version **canary**
(`56.0.4-canary-20260701`). Son `NavigationBarModule` implémentait
`com.facebook.react.interfaces.ExtraWindowEventListener`, interface absente de
React Native 0.85.3. Expo instancie **tous** ses modules natifs d'un bloc dans
`MainApplication.onCreate` : un seul module irrésolvable fait tomber l'application
entière, avant la première ligne de JavaScript.

```
java.lang.NoClassDefFoundError: Failed resolution of:
  Lexpo/modules/navigationbar/NavigationBarModule;
```

**Correctif** — épingler `expo-navigation-bar` en `56.0.3` (dernière stable).

**À éviter** — ne jamais installer de version canary/beta/rc. Le paquet a fini par
être retiré complètement en 1.3.7.

---

## 2. L'onboarding se relance à chaque démarrage

**Symptôme** — l'onboarding réapparaît alors qu'il a été complété.

**Cause** — la fonction `merge` du middleware `persist` retournait
`{ ...current, profile }`. `current` étant l'état initial (`completed: false`), le
champ `completed` sauvegardé n'était **jamais** restauré. La donnée était bien
écrite sur le disque, elle était ignorée à la relecture.

**Correctif** — restaurer explicitement chaque champ de `partialize`, avec repli
typé. Voir `src/store/onboardingStore.ts`.

**À éviter** — dans un `merge` personnalisé, **tout** champ de `partialize` doit
être restauré explicitement. Vérifier les autres stores persistés.

---

## 3. Écran blanc infini au démarrage

**Symptôme** — indicateur de chargement qui tourne indéfiniment, aucune erreur.

**Cause** — `merge` accédait à `persisted.profile` sans vérifier que `persisted`
soit un objet. Zustand peut l'appeler avec `undefined`, `null` ou un format
ancien. L'exception était avalée par le `.catch()` du middleware :
`onFinishHydration` n'était jamais appelé, `hasHydrated` restait faux pour
toujours.

**Correctif** — trois couches : `merge` défensive qui ne peut plus lever,
`onRehydrateStorage` (appelé sur le chemin succès **et** erreur), et un délai de
sécurité de 5 s si le stockage ne répond jamais.

**À éviter** — toute fonction appelée par un middleware qui avale les exceptions
doit être incapable de lever.

---

## 4. Le bandeau de boutons recouvre le texte des dialogues

**Symptôme** — sur une modale à message long, le bouton « Confirmer » s'affiche
par-dessus le texte.

**Cause** — `card: { maxHeight: '82%' }` alors que le parent `safe` n'avait
**aucune hauteur propre**. Un pourcentage se résout contre la hauteur du parent :
sans hauteur, il ne se résout pas et la carte croît sans limite. Un `flexShrink`
sur un enfant n'a alors rien à comprimer.

**Correctif** — hauteur absolue dérivée de `useWindowDimensions()`.

**À éviter** — un premier correctif (`flexShrink: 1`) traitait le symptôme et avait
été validé sur un diff et des tests verts. **Le bug persistait sur l'appareil.**
Une contrainte en pourcentage exige un parent dimensionné.

---

## 5. L'app n'apparaît pas dans Health Connect

**Symptôme** — impossible d'accorder les permissions santé : l'app n'est pas dans
la liste de Health Connect.

**Cause** — le manifeste n'exposait que
`androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE`, valable pour Android 13 avec
l'APK Health Connect séparé. Depuis **Android 14 (API 34)**, Health Connect est
intégré au système et ne liste que les applications exposant un `activity-alias`
avec `VIEW_PERMISSION_USAGE` + catégorie `HEALTH_PERMISSIONS`.

**Correctif** — passe `withAndroidManifest` dans `plugins/withHealthConnect.js`.

**À éviter** — « le code appelle l'API » ne veut pas dire « la fonctionnalité
marche ». Vérifier le manifeste **compilé** :
`aapt2 dump xmltree <apk> --file AndroidManifest.xml`.

---

## 6. Health Connect redemande la permission à chaque ouverture

**Symptôme** — le bouton « Connecter » revient à chaque lancement, et les données
restent à 0.

**Cause** — le SDK `react-native-health-connect` exige `initialize()` avant tout
appel. Il était appelé dans `requestPermissions` et `readCalories`, mais **pas**
dans `hasHealthPermissions`. L'appel levait, `safeCall` avalait l'exception et
retournait `null` → l'app concluait que la permission manquait, puis sortait de la
fonction **avant** de lire les données.

**Une seule cause, deux symptômes** : le second n'était qu'une conséquence du premier.

**Correctif** — helper `ensureInitialized(hc)` mémoïsé, appliqué partout.

---

## 7. L'APK grossit de ~8,5 Mo à chaque build

**Symptôme** — APK de 286 Mo contenant quatre copies du même bundle.

**Cause** — le viewer 3D est un composant DOM (`'use dom'`). Expo le compile en
bundle web écrit dans `android/app/build/generated/assets/react/<variante>/www.bundle/`,
sous un nom **haché qui change à chaque build**. Le dossier n'étant jamais vidé, le
nouveau fichier s'ajoutait à côté de l'ancien, et le packaging embarquait tout.

**Correctif** — `plugins/withCleanDomBundle.js` injecte une tâche Gradle qui vide
`www.bundle` avant chaque bundling. Versionné, donc valable sur toute machine et
sur EAS.

**À éviter** — un nettoyage manuel ne tient pas : `android/` est gitignoré.

---

## 8. `three` n'est pas une dépendance morte

**Symptôme** — après retrait de `three`, le bundling Metro échoue :
`Unable to resolve module three from @google/model-viewer`.

**Cause** — `@google/model-viewer` ne l'embarque pas, il le déclare en
`peerDependency` (`^0.183.0`).

**À éviter** — un paquet absent des imports du projet peut être **requis par une
dépendance**. Vérifier les `peerDependencies` avant de supprimer.

---

## 9. Les images des exercices ne s'affichent pas

**Symptôme** — catalogue sans illustrations.

**Cause** — trois causes empilées : seulement 22 exercices avaient une image
embarquée, `exerciseMedia` était un objet vide, et les URL pointaient vers un
dossier **suivi par Git LFS** — `raw.githubusercontent.com` renvoyait alors un
fichier pointeur de 130 octets au lieu de l'image.

**À éviter** — vérifier qu'une URL de média renvoie de vrais octets :

```bash
curl -sL "$MEDIA_BASE/offline-529.webp" | head -c 8 | grep -q RIFF \
  || echo "ERREUR: pointeur LFS ou fichier invalide"
```

---

## 10. Test dépendant de l'horloge réelle

**Symptôme** — un test passait le 14 juillet, échouait tous les autres jours.

**Cause** — fixtures à dates figées confrontées à `new Date()` dans le code testé.

**Correctif** — `now` injectable, valeur par défaut inchangée en production.

**À éviter** — aucun test ne doit dépendre de l'horloge, du réseau ou de l'ordre
d'exécution.

---

## 11. Un texte d'aide envoie vers un écran qui ne contient plus le champ

**Symptôme** — sur l'écran Nutrition, la carte « Bilan du jour » affiche
« Il manque : ton sexe. » et un bouton « Compléter mon profil ». Le bouton menait
aux **Réglages**, où le champ sexe n'existait plus : il venait d'être déplacé vers
le nouvel écran `/(tabs)/profile`. L'utilisateur atterrissait sur un écran qui ne
contenait pas ce qu'on venait de lui demander.

**Cause** — une destination de navigation écrite en dur
(`router.push('/(tabs)/settings')`) est restée en place quand les champs qu'elle
visait ont déménagé. Rien ne reliait les deux : ni le type, ni un test.

**Correctif** — destination extraite dans `src/constants/routes.ts`
(`PROFILE_COMPLETION_DESTINATION`) et couverte par un test qui rougit si l'on
remet l'ancienne valeur.

**À éviter** — quand un champ change d'écran, chercher **tous** les endroits qui
invitent à le renseigner, pas seulement ceux qui l'affichent. Un `grep` sur le nom
du champ ne suffit pas : ces invitations le nomment en langage naturel, dans les
traductions.

---

## 12. Une traduction nomme un onglet supprimé

**Symptôme** — l'état vide de l'écran Séance affichait « Créez d'abord un programme
**dans l'onglet Programmes** », alors que cet onglet venait d'être retiré de la
barre de navigation.

**Cause** — la clé `session.noProgramsSubtitle` a été *réutilisée* lors du
remaniement de la navigation, sans que son contenu soit relu. Les tests de parité
i18n vérifient qu'une clé existe dans les 4 langues, jamais que son texte est
encore vrai.

**Correctif** — reformuler dans les 4 langues pour décrire **l'action**
(« Créez d'abord un programme pour démarrer une séance. ») plutôt que de nommer un
emplacement de l'interface.

**À éviter** — ne jamais nommer un onglet, un menu ou une position d'écran dans un
texte : ces mots deviennent faux au premier remaniement. Décrire l'action, qui
reste vraie quel que soit le chemin. Après toute modification de navigation,
relire les textes des états vides — aucun test ne peut les valider.

---

## 13. Un module de données placé dans le répertoire de routes

**Symptôme** — pas de défaut visible, mais `src/app/(tabs)/homeTiles.ts` et
`src/app/(tabs)/__tests__/` avaient été créés pour rendre une constante testable.

**Cause** — `src/app/` est le répertoire de routes d'expo-router : chaque fichier y
est interprété comme une page. Un module sans export par défaut y provoque un
avertissement de route invalide, et un fichier de **test** s'y retrouve embarqué
dans l'application publiée.

**Correctif** — déplacer vers `src/constants/`, qui accueille déjà `meals.ts`,
`colors.ts`, `equipmentProfiles.ts` et son propre répertoire `__tests__`.

**À éviter** — vérifier avant d'ajouter un fichier dans `src/app/` :

```bash
find src/app -type f ! -name "*.tsx"   # doit rester vide
find src/app -type d -name "__tests__" # doit rester vide
```

---

## Pièges d'outillage (pas des bugs applicatifs)

- **`adb emu kill` peut répondre OK sans tuer le processus.** Vérifier
  `tasklist | grep qemu` et forcer avec `taskkill //F //IM qemu-system-x86_64.exe`.
- **Health Connect *est* testable sur émulateur** : l'image Android 15 l'embarque
  via APEX. Ouvrir avec
  `adb shell am start -a android.health.connect.action.HEALTH_HOME_SETTINGS`.
- **Tester le mode trois boutons** (configuration la plus courante) :
  `adb shell cmd overlay enable com.android.internal.systemui.navbar.threebutton`.
- **Ne jamais filtrer la sortie d'un build** (`| tail`, `| grep`) : en cas
  d'échec, le message d'erreur est perdu. Rediriger vers un fichier.
- **`npm` standard est cassé sur cette machine** : utiliser celui de kimi-desktop.

---

## Le garde-fou de média cachait l'animation de 850 exercices

**Symptôme** — l'écran de séance affichait une bande grise vide de 150 dp
au-dessus de la liste des exercices, et l'écran de détail restait souvent muet.

**Cause** — le test de disponibilité du média, dupliqué dans
`ExerciseDetailView` et repris tel quel ailleurs :

```ts
Boolean(exerciseGifs[id] || exerciseMedia[id] || exercise.remoteMediaBaseUrl)
```

est beaucoup plus restrictif que le composant qu'il protège. Mesures :
`exerciseGifs` ne contient que **23** entrées groupées, `exerciseMedia` est un
objet **vide** (`= {}`), et `remoteMediaBaseUrl` n'est renseigné que pour les
exercices installés depuis un pack communautaire (`communityStore.ts`). Or
`AnimatedExerciseImage` retombe seul sur `DEFAULT_EXERCISE_MEDIA_BASE_URL` :

```
curl -sI .../media/exercises/offline-001.webp  → 200, 48 850 octets, RIFF/WEBP
curl -sI .../media/exercises/offline-010.webp  → 200, 67 450 octets
curl -sI .../media/exercises/offline-100.webp  → 200, 93 780 octets
```

873 fichiers y sont servis. Le garde-fou masquait donc ce qui existait.

**Correctif** — inverser la logique : afficher par défaut, masquer seulement
après échec réel. `AnimatedExerciseImage` reçoit une prop optionnelle
`onUnavailable`, appelée depuis un effet (jamais pendant le rendu), et le parent
retire son cadre à ce moment-là.

**À éviter** — ne pas dupliquer un test de disponibilité en amont d'un composant
qui sait déjà décider. Le bon critère n'est pas « je sais d'avance qu'un média
existe » mais « le composant a essayé et a échoué ».

## Un bloc placé entre l'en-tête et les branches d'onglets s'affiche partout

**Symptôme** — « POIDS ACTUEL 93 KG » visible sur les trois onglets de
Progression, y compris Exercices et Niveaux.

**Cause** — dans `progress/index.tsx`, le bloc était écrit entre la rangée
d'onglets et le premier `mode === …`. Il n'appartenait donc à aucune branche.
Il n'y avait pas de condition fautive à corriger : il fallait déplacer le bloc.

**À éviter** — dans un écran à onglets rendu par une chaîne de ternaires, tout
ce qui est écrit avant la chaîne est un en-tête partagé. Vérifier à l'écran, pas
seulement dans le code : un test qui ne monte qu'un seul onglet ne voit rien.

## `app.json` n'est pas la source du numéro de version Android

Rappel : `android/` est généré et gitignoré, Gradle lit
`android/app/build.gradle` (`versionCode`, `versionName`). Modifier les DEUX
avant publication, puis vérifier sur l'appareil :

```bash
adb shell dumpsys package com.sportracker.app | grep -E "versionCode|versionName"
```

## Pièges d'émulateur rencontrés le 2026-08-16

- **Un APK debug ne s'installe pas par-dessus un build release**
  (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`) : signatures différentes. Désinstaller
  d'abord — ce qui efface les données de l'app.
- **Le dev-client n'ouvre pas le bundle tout seul** : il affiche son lanceur.
  Passer par le schéma de l'app, pas par `expo-development-client` :
  `adb shell am start -a android.intent.action.VIEW -d "sport-tracker://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081"`
- **La bulle flottante du dev-client masque le bouton d'en-tête droit.**
  La déplacer par un `input swipe` avant de viser un `+` ou un engrenage.

## Deux navigations concurrentes laissent un écran blanc sans issue

**Symptôme** — terminer une séance amenait sur un écran « Séance » sans barre
d'onglets, avec une flèche retour ; appuyer sur cette flèche donnait un écran
**totalement vide** (dump uiautomator : 0 élément cliquable, 0 texte). Seul le
bouton retour matériel d'Android permettait d'en sortir.

**Cause** — dans `session/active.tsx`, deux navigations partaient pour le même
événement. `handleFinish` appelait `finishSession()` (qui met `active` à `null`)
puis `router.replace('/(tabs)/history')`. Mais l'effet de garde

```ts
useEffect(() => { if (!active) router.replace('/(tabs)/session'); }, [active, router]);
```

réagissait au même passage à `null` et lançait un **second** `replace`. C'est lui
qui empilait un écran Séance au-dessus du navigateur d'onglets — d'où la barre du
bas disparue — et la flèche retour dépilait alors vers la route `active` désormais
sans séance, qui ne rend rien.

Cause aggravante : `session/_layout.tsx` déclarait `BackToHomeButton` **sans jamais
le brancher**, contrairement aux 7 autres layouts qui font tous
`headerLeft: () => <BackToHomeButton />`. L'écran utilisait donc la flèche par
défaut du Stack, qui dépile aveuglément.

**Correctif** — un `leavingRef` passé à `true` avant `finishSession()` et
`cancelSession()`, testé dans l'effet (`if (!active && !leavingRef.current)`), et
le `headerLeft` enfin branché.

**À éviter** — quand un handler navigue *et* modifie un état qu'un effet surveille
pour naviguer aussi, les deux partent. Le symptôme visible (écran blanc) est à deux
sauts de la cause (double `replace`) : ne pas corriger l'écran d'arrivée.

## Un écran de chargement sans bouton d'abandon est un cul-de-sac

**Symptôme** — Nutrition > Appareil photo, serveur d'analyse injoignable :
« Chargement du modèle IA… » restait affiché indéfiniment, sans croix, sans
en-tête, sans bouton. Aucune sortie par l'interface.

**Cause** — dans `MealPhotoReview.tsx`, la branche `screen === 'loading'` ne rendait
qu'un `ActivityIndicator` et un `Text`, alors que la branche `screen === 'capture'`
juste en dessous possédait, elle, un bouton `common.cancel` câblé sur `requestClose`.
L'affordance existait, elle n'avait pas été reportée sur l'état voisin.

**À éviter** — vérifier que **chaque** état d'un composant à états offre une sortie.
Un `onRequestClose` sur la `Modal` ne suffit pas : il ne couvre que le retour
matériel Android, invisible pour l'utilisateur.

## Un message d'erreur technique brut livré en production

**Symptôme** — la modale d'échec d'analyse affichait littéralement
`fetch failed: Fetch request has been canceled`.

**Cause** — `MealPhotoReview.tsx` concaténait volontairement `engineError.message`
au message utilisateur, avec un commentaire assumant le choix (« le message
générique masque la cause réelle »). Utile en développement, mais livré à tous.

**Correctif** — le détail part dans `console.warn`, l'utilisateur ne voit que le
message traduit.

**À éviter** — une affordance de débogage volontaire doit être conditionnée à
`__DEV__` ou envoyée dans les logs, jamais rendue à l'écran par défaut.

## Un `SafeAreaView` sans `edges: top` sous un `headerShown: false`

**Symptôme** — le titre « HISTORIQUE / Activité » se superposait à l'heure et aux
icônes système.

**Cause** — `history/_layout.tsx` déclare `headerShown: false` (l'écran dessine son
propre en-tête), mais `history/index.tsx` ouvrait
`<SafeAreaView edges={['bottom']}>` : aucune marge haute, le contenu démarrait à
y=0.

**À éviter** — dès qu'un écran passe en `headerShown: false`, ses `edges` doivent
inclure `'top'`. Le défaut ne se voit qu'à l'écran : RNTL ne calcule aucune mise en
page et ne peut pas l'attraper.

## Un compteur toujours au pluriel, alors que le motif correct existait déjà

**Symptôme** — « 1 exercices » dans l'onglet Séance, alors que l'écran Programmes
affichait correctement « 1 exercice » pour la même donnée.

**Cause** — `session/index.tsx` utilisait `session.dayExercises`, dont la valeur est
figée au pluriel dans les 4 langues. Le projet possédait pourtant déjà
`program.exerciseCount.one` / `.other` et le motif
`t(n !== 1 ? '...other' : '...one', { count: n })`, utilisé dans `programs/[id]/index.tsx`.

**À éviter** — chercher le motif existant avant d'ajouter une clé. Ici la
correction n'a demandé **aucune** nouvelle traduction.

## Le minuteur de repos n'était pas internationalisé du tout

**Symptôme** — non visible en français. En anglais, espagnol ou allemand, le
minuteur affiché à chaque série restait en français : « REPOS », « RESTANT »,
« Passer », « Série 1 / 3 », « Précédente : … ».

**Cause** — `RestTimerModal.tsx` n'importait même pas `useTranslation` : tous ses
textes étaient des littéraux français.

**Pourquoi les tests ne l'ont pas vu** — le test de parité i18n compare les **clés
déclarées** entre les 4 langues. Un texte en dur ne passe par aucune clé : il est
invisible pour ce test, par construction. La parité était verte et le composant
monolingue.

**À éviter** — la parité des clés ne prouve pas l'internationalisation. Pour le
vérifier, rendre un écran avec `language: 'en'` et assurer qu'aucun mot français
n'y apparaît.

## Défauts constatés à l'audit du 2026-08-18 mais NON corrigés en 1.14.0

Trois points relevés en parcourant l'app écran par écran, volontairement laissés de
côté : leur correction demande un changement de structure, pas un correctif minimal,
et ce n'est pas ce qu'on fait la veille d'une publication.

**1. « Sauvegarde et restauration » et « Apparence et langue » mènent au même écran.**
`profile.tsx` lignes 179 et 202 poussent toutes deux vers `/(tabs)/settings`. La
sauvegarde existe bien (DocumentPicker, Sharing, `restoreProfileBackup`), mais plus
bas dans l'écran : le lien dépose l'utilisateur en haut, sur l'apparence, ce qui
donne l'impression d'un lien cassé. Corriger proprement demande soit un paramètre de
section avec défilement automatique, soit d'extraire la sauvegarde dans son propre
écran. À noter : `profile.test.tsx:64` **fige ce comportement comme attendu** — le
test devra changer en même temps.

**2. Quitter les réglages ramène sur l'Accueil, pas sur Profil.**
`settings` est déclaré comme onglet caché (`href: null`) dans `(tabs)/_layout.tsx` ;
`router.push('/(tabs)/settings')` bascule donc d'onglet au lieu d'empiler un écran,
et le retour matériel revient à l'onglet par défaut. Le corriger demande de sortir
les réglages du navigateur d'onglets — changement d'architecture de navigation.

**3. Grandes zones vides sur la fiche exercice et pendant une séance.**

⚠️ **Correction du 2026-08-19 — l'analyse initiale était FAUSSE.** Il était écrit ici
qu'« aucune description n'existe pour les ~870 exercices du catalogue ». Vérification
faite dans `src/data/exercises.catalog.json` (873 entrées) :

| Champ | Renseigné |
|---|---|
| `instructionsFr` | **873 / 873** (4,3 étapes en moyenne) |
| `target`, `equipment`, `bodyPart`, `nameFr` | 873 / 873 |
| `secondaryMuscles` | 601 / 873 |

Le vide n'était donc pas une absence de données : c'est de la donnée **déjà embarquée
dans l'APK et jamais rendue**. `ExerciseDetailView.tsx` n'affichait que `bodyPart` et
`equipment`. Pire, le helper `getExerciseDisplayInstructions()` existait dans
`constants/exerciseI18n.ts` et n'était appelé **nulle part** dans l'application.

**La leçon** : avant de classer un écran vide en « manque de contenu », ouvrir le jeu
de données et compter. L'affirmation inverse avait été écrite sans vérifier, et elle
aurait envoyé le sujet en backlog produit alors qu'il suffisait de rendre l'existant.

Reste vrai en revanche pour la séance en cours : la liste se remplit à mesure que les
exercices du jour sont ajoutés, il n'y a rien de plus à afficher.


## La fiche exercice n'affichait pas des donnees pourtant embarquees

**Symptome** — environ 60 % de blanc sous l'image et le titre d'un exercice.

**Cause** — `ExerciseDetailView.tsx` ne rendait que `bodyPart` et `equipment`, alors
que le catalogue embarque `target`, `secondaryMuscles` et surtout `instructionsFr`
pour 873 exercices sur 873. Le helper `getExerciseDisplayInstructions()` existait
dans `constants/exerciseI18n.ts`, gerait meme le repli anglais — et n'etait appele
**nulle part**. Les cles i18n `exercise.instructions`, `exercise.secondary` et
`exercise.equipment` etaient elles aussi deja traduites dans les 4 langues.

Ce n'etait donc pas une fonctionnalite a creer mais un **branchement oublie** : le
travail de donnees et de traduction avait ete fait, l'ecran n'a jamais consomme le
resultat.

**Correctif** — carte d'informations (principal / secondaires / materiel) puis
instructions numerotees. Une seule cle ajoutee : `exercise.primary`.

**Piege a eviter** — une ligne dont la donnee manque ne doit pas s'afficher :
272 exercices sur 873 n'ont aucun muscle secondaire, et un libelle suivi du vide
aurait recree le defaut de « ligne fantome » reproche ailleurs a l'app. Le test le
verifie et rougit si la garde saute.

**Comment le trouver ailleurs** — chercher les helpers exportes qui n'ont aucun
appelant :
`grep -rln "nomDuHelper" src/` ne renvoyant que son fichier de definition est le
signe d'un branchement oublie.

## `edges` sans `'top'` : le meme defaut sur un second ecran

Apres correction sur `history/index.tsx`, le meme chevauchement du titre avec la
barre systeme a ete constate sur `exercises/index.tsx` (« BIBLIOTHEQUE » sous
l'heure). Il avait ete **rate au premier passage de l'audit** : l'ecran avait ete
ouvert et juge correct.

Balayage fait ensuite sur tout le projet — c'etait le dernier. Le critere exact :

```
headerShown: false dans le _layout   +   SafeAreaView edges sans 'top'
```

Tous les autres ecrans ont `headerShown: true` et recoivent leur marge de l'en-tete
natif ; leur `edges={['bottom']}` est donc correct. Verifier les deux conditions
ensemble, pas `edges` seul.

## Une modale maison qui ne compense pas l'inset bas

**Symptome** — dans « Ajout rapide de calories », les boutons « Ajouter » et
« Annuler » etaient coupes en deux par la barre de navigation systeme. Cliquables,
mais illisibles.

**Cause** — la modale declare `navigationBarTranslucent` : sur Android la barre de
navigation se superpose alors au contenu. Il faut compenser par un `paddingBottom`
egal a l'inset bas.

**Ce qui rend ce bug agacant** — `src/components/ui/AppDialog.tsx` traitait DEJA
exactement ce cas, commentaire d'explication a l'appui. La solution existait dans le
projet et n'a pas ete reutilisee lors de la creation d'une nouvelle modale.

**A eviter** — avant d'ecrire une Modal, regarder comment AppDialog gere ses insets.
Et surtout : ce defaut est INVISIBLE en test unitaire (RNTL ne calcule aucune mise en
page). Il ne se voit qu'a l'ecran, sur un appareil a barre de navigation a trois
boutons.

## Les pas n'etaient jamais lus sur l'ecran d'accueil

`src/app/(tabs)/index.tsx` passait `healthSteps: null` EN DUR a
`resolveDailyEnergyExpenditure`. L'accueil ne consultait donc jamais Health Connect,
ce qui rendait la depense estimee indisponible meme quand l'autorisation etait
accordee et que les pas existaient.

Le bloc de lecture (disponibilite -> permission -> lecture, rafraichi au focus)
existait dans l'ecran Nutrition. Il est desormais extrait dans
`src/hooks/useHealthToday.ts` et consomme par les DEUX ecrans, au lieu d'etre
duplique.

## Les programmes communautaires arrivaient vides : mauvais catalogue par defaut

**Symptome** — Islam : « tous les programmes ils sont la juste pour remplir mais
une fois dedans y a rien d'interessant ». Le catalogue de 90 programmes
telechargeables (`community/*.json`) existait bien, mais telecharger un
programme produisait des jours vides ou quasi vides.

**Cause** — l'app charge par defaut `exercises.core.json` (22 exercices), pas
le catalogue complet `exercises.catalog.json` (873). Les 90 fichiers de
`community/` referencent leurs exercices par NOM (leur `exerciseId` est
systematiquement `null`), et l'import resout ce nom contre le catalogue
CHARGE, pas contre le catalogue complet distant. Mesure faite sur les 90
fichiers : **80 % des exercices ne se resolvaient pas** contre les 22 par
defaut ; les programmes `bodyweight-*` tombaient a **0 %** — telecharges,
ils arrivaient entierement vides.

Le pack qui aurait comble ce manque existait deja
(`community/exercises-all.json`, 851 exercices, expose comme
`exercisePacks` dans `index.json`), mais rien ne le liait au telechargement
d'un programme : il fallait penser a aller le chercher separement via
« Plus d'exercices » dans l'onglet Exercices.

**Pourquoi les tests ne l'ont pas vu** — `programStore.test.ts` installe le
pack complet (`installPack('test-remote-pack', remoteCatalog.exercises)`)
dans un `beforeAll`, AVANT tous les tests d'import du fichier. Les tests
tournaient donc contre un catalogue complet que l'app elle-meme n'avait
jamais au premier lancement. Un `beforeAll` qui prepare un etat plus riche
que l'etat reel de production masque le defaut au lieu de le prouver.

**Correctif retenu (decision produit, pas une simple correction)** — trois
options ont ete presentees : telechargement automatique du pack au moment
d'importer un programme, confirmation explicite avant de completer l'import,
ou embarquer le catalogue complet des le depart. Choisi : la troisieme.
`exerciseCatalogStore.ts` charge desormais `exercises.catalog.json`
directement. Cout accepte : +1,6 Mo sur la taille de l'APK pour tous les
utilisateurs, en echange de zero friction et zero surprise, pour toujours.

**A eviter** — un `beforeAll`/fixture qui installe plus de donnees que l'etat
initial reel de l'application est un angle mort : il valide un scenario qui
n'est pas celui du premier lancement. Le test de regression ajoute
(`communityCatalogDefault.test.ts`) importe un vrai fichier de `community/`
SANS aucun pack pre-installe, precisement pour couvrir cet etat.

## Les noms francais d'exercices etaient faux : few-shot recopie, sans aucun controle

**Symptome** — signale par Islam sur captures : « Elevation laterale aux halteres »
affiche sur un exercice de bonds lateraux sur cones, « Tirage vertical » sur un
auto-massage au rouleau. Le nom, l'image et les instructions ne parlaient pas du
meme exercice.

**Cause** — `scripts/retranslate-names.mjs` faisait traduire les 873 noms par un LLM
local (Ollama qwen3:14b) avec des exemples few-shot contenant les REPONSES completes :

```
Dumbbell Lateral Raise [shoulders] => Elevation laterale aux halteres
Lat Pulldown [lats]                => Tirage vertical
```

Face a un nom qu'il ne savait pas traduire, le modele RECOPIAIT l'exemple le plus
proche par ressemblance superficielle. « **Lat**eral Cone Hops » a herite du premier,
« **Lat**issimus Dorsi-SMR » du second, « London Bridges » du troisieme.

**Ampleur mesuree** : 141 noms FR annoncaient un materiel contredisant le champ
`equipment`, et 31 noms FR etaient partages par 65 exercices. Les noms ANGLAIS,
eux, etaient corrects — c'est la traduction seule qui etait corrompue.

**Le vrai defaut n'etait pas le modele, c'est qu'aucun controle ne validait sa
sortie.** Changer de modele reduit le risque sans l'eliminer : n'importe quel LLM
peut halluciner sur « London Bridges ».

**Correctif** — trois pieces :
1. `scripts/validate-exercise-names.mjs` : R1 unicite, R2 coherence materiel,
   R3 coherence de mouvement EN<->FR **dans les deux sens**, R4 non vide ;
2. le script de traduction passe sur l'API DeepSeek, par lots, et **re-soumet au
   modele toute traduction rejetee** (3 tentatives) ;
3. **repli sur le nom anglais** si une regle bloquante resiste. Principe acte :
   *un nom francais faux est pire qu'un nom anglais non traduit* — « London Bridges »
   fait chercher ailleurs, « Tirage vertical a la barre, assis » fait faire le
   mauvais exercice.

**Severite des regles — decision importante.** R1/R2/R4 sont BLOQUANTES (objectives,
sans faux positif). R3 est un AVERTISSEMENT : les noms anglais emploient des
formulations variees qui designent pourtant le bon mouvement (« Floor Press »,
« Board Press », « Front Delt Raise »). Mesure : 211 declenchements avant
retraduction, dont une large majorite de faux positifs. En faire une regle bloquante
aurait degrade ~150 traductions CORRECTES en anglais — pire que le defaut soigne.

**Resultat** : 854 traduits, 179 reprises, 19 replis en anglais, violations bloquantes
153 -> 0. Les 28 avertissements R3 restants ont ete relus un par un ; 3 vraies erreurs
d'halterophilie en sont sorties et ont ete corrigees a la main (Power Clean n'est pas
un souleve de terre, Snatch Pull non plus, Split Clean n'est pas un epaule-JETE).

**Piege decouvert par les tests** : `community/exercises-all.json` est une COPIE du
catalogue (851 exercices) servie en pack telechargeable. Corriger
`src/data/exercises.catalog.json` seul ne suffisait pas : les exercices telecharges
ont priorite dans `mergeCatalog`, donc le pack aurait REECRIT les anciens noms fautifs
par-dessus les corrections. 768 noms y ont ete resynchronises. **Toute correction du
catalogue doit etre repercutee dans le pack.**

**A eviter** — ne jamais laisser une generation par LLM ecrire dans un fichier de
donnees sans validation automatique de sa sortie. Et se mefier des exemples few-shot
contenant des reponses completes : ils deviennent des reponses par defaut.

## Un pack telecharge ecrasait a vie le catalogue embarque

**Symptome** — Islam, apres la retraduction des 873 noms : « les exercices sont
toujours n'importe quoi ». Les anciens noms fautifs revenaient malgre la correction.

**Cause** — `mergeCatalog` donnait la priorite aux exercices TELECHARGES :

```ts
const merged = new Map(coreCatalog.map((e) => [e.id, e]));
downloaded.forEach((e) => merged.set(e.id, e));   // le pack ecrase l'embarque
```

Or `downloadedExercises` est PERSISTE dans AsyncStorage (`partialize`). Un
utilisateur ayant installe le pack « Plus d'exercices » avant le correctif gardait
donc ses anciennes donnees **a vie** : a chaque demarrage, `merge` rejouait le pack
perime par-dessus le catalogue livre avec l'app. Mettre a jour l'application n'y
changeait rien — c'est ce qui rendait le correctif invisible cote utilisateur.

**Correctif** — le catalogue embarque fait autorite : un pack ne peut qu'AJOUTER des
exercices absents, jamais ecraser une entree livree avec l'app. C'est sans perte
depuis la 1.16.0, ou les 873 exercices sont embarques : le pack est devenu redondant
(ses 851 ids existent tous dans le catalogue).

**A eviter** — quand une donnee livree avec l'application peut etre recouverte par une
donnee persistee cote client, toute correction de cette donnee devient invisible pour
les utilisateurs existants. Se demander systematiquement : *qui gagne au prochain
demarrage ?* Un correctif de contenu ne suffit pas si le cache local le rejoue.

**Lecon de diagnostic** : le correctif des noms etait juste, mais je l'ai declare
livre sans verifier le chemin de MISE A JOUR — seulement le premier lancement. Le
defaut n'etait pas dans la donnee corrigee mais dans ce qui la recouvrait.

## Programmes communautaires : jours incoherents et seances trop legeres

**Symptome** — Islam : « les programmes sont n'importe quoi », « trop peu
d'exercices par seance ».

**Mesure avant correctif** : 353 jours, **5,3 exercices par seance** en moyenne
(min 4). Et surtout, sur le profil poids du corps, le jour « Haut du corps A »
contenait *Prone Manual Hamstring* (ischio-jambiers) et *Russian Twist* — 2
exercices sur 4 seulement concernaient le haut du corps. Les jours « Full Body »
n'avaient **aucun exercice de tirage**.

**Cause** — dans `scripts/generate-community-programs.py`, les splits du profil
`bodyweight` n'utilisaient aucun slot de tirage. Un commentaire l'assumait :
« aucune traction/rowing sans barre n'existe ». Les slots libres etaient combles
par `posterior`, dont les cibles sont `hamstrings` et `glutes` — d'ou des
exercices de JAMBES dans des jours de HAUT DU CORPS.

Or le catalogue contient bien *Pullups*, *Chin-Up*, *Inverted Row*,
*Scapular Pull-Up*, *V-Bar Pullup*, tous classes `body only`. L'affirmation du
commentaire etait fausse.

**Correctif** — les splits bodyweight reprennent de vrais slots de tirage, et la
densite passe de 5 a 6-7 slots par jour sur tous les profils. Resultat mesure :
**6,7 exercices par seance** (min 5, max 8), 2351 exercices references, 0 non
resolu, validate-community.mjs vert.

**Consequence assumee et documentee** : une traction demande une barre. La
description du profil ne peut donc plus promettre « Aucun materiel (100 % poids du
corps) » — elle annonce desormais « Poids du corps (barre de traction ou table
pour les tirages) ». Mieux vaut une promesse exacte qu'un programme sans dos.

**A eviter** — quand un slot ne peut pas etre rempli, le boucher avec ce qui reste
disponible produit un jour qui ne correspond plus a son titre. Soit on trouve un
exercice coherent, soit on renomme le jour honnetement.

## 24 exercices affichaient encore leur nom ANGLAIS apres la retraduction

**Symptome** — Islam, capture a l'appui apres la 1.19.0 : « il y a toujours un
probleme avec le nom des exercices ». La capture montrait pourtant un nom
CORRIGE (« Sauts lateraux par-dessus cones ») : le defaut etait ailleurs.

**Constat** — 24 exercices sur 873 affichaient leur nom anglais dans une
interface francaise : *EZ-Bar Curl*, *Spider Curl*, *Front Dumbbell Raise*,
*Machine Shoulder (Military) Press*... Ce sont les REPLIS : le validateur avait
rejete leur traduction 3 fois, donc le nom anglais avait ete inscrit — comme
prevu par la regle « un nom anglais vaut mieux qu'un nom francais faux ».

**Deux causes distinctes.**

1. **Defaut du validateur lui-meme.** La regle R2 imposait que tout nom
   contenant « a la barre » ait `equipment = 'barbell'`. Or le catalogue
   distingue `e-z curl bar` (9 exercices). « Curl a la barre EZ » etait donc
   rejete a tort, et l'exercice retombait en anglais. Corrige par une regle plus
   specifique testee AVANT la generique (`excludePhrases`).

2. **Collisions de noms (R1).** Plusieurs exercices anglais distincts visent le
   meme nom francais naturel : *Front Dumbbell Raise* et *Front Two-Dumbbell
   Raise*, *Leverage Shoulder Press* et *Machine Shoulder (Military) Press*. Le
   modele ne trouvait pas de nom distinct en 3 tentatives. Corrige en demandant
   explicitement de DISTINGUER (un bras / deux bras, machine convergente...).

**Erreur de donnee trouvee au passage** : *Close-Grip EZ Bar Curl* et *Decline
EZ Bar Triceps Extension* portaient `equipment: barbell` alors que leur nom
anglais dit « EZ Bar ». Corrige dans le catalogue.

**Resultat** : 24 -> 4 noms anglais restants (*Groiners*, *Superman*,
*Crucifix*, *Body-Up*), qui n'ont pas d'equivalent francais courant et pour
lesquels l'anglais est le bon choix.

**Le validateur a attrape MES propres corrections manuelles** : en renommant a
la main, j'ai cree deux collisions (« Developpe militaire a la machine » en
double) et une violation R2 (« Pompe prise serree sur haltere » sur un exercice
`body only`). C'est exactement ce pour quoi il existe.

**A retenir** — un repli automatique vers l'anglais est un bon garde-fou, mais
il MASQUE le probleme : chaque repli est un echec du validateur ou de la
traduction, pas un resultat acceptable par defaut. Il faut compter les replis et
les examiner, pas seulement verifier que le validateur passe au vert.

## Ignorer une donnee perimee ne suffit pas : il faut la PURGER

Suite du correctif « le catalogue embarque fait autorite » (1.19.0). Ce correctif
faisait GAGNER le catalogue livre, mais les 851 exercices telecharges restaient
dans AsyncStorage — simplement ignores.

Islam : « fait en sorte que ca reste pas ». Il a raison, et pour deux raisons :

1. **~1,6 Mo de donnees perimees** conservees sans aucun usage sur l'appareil ;
2. **un piege latent** : la donnee fautive dort, prete a ressortir si la regle de
   priorite changeait un jour. Un correctif qui neutralise un defaut sans
   supprimer sa cause laisse une bombe a retardement.

**Correctif** — invariant applique aux DEUX endroits :
- a la rehydratation (`merge`), tout exercice telecharge dont l'id existe dans le
  catalogue embarque est retire de l'etat, donc du stockage a la prochaine
  ecriture ;
- dans `installPack`, un exercice deja livre avec l'app n'est meme plus
  enregistre — sinon re-telecharger le pack ré-empilerait les 851 entrees.

`installedPackIds` est vide si la purge n'a rien laisse : afficher « installe »
alors qu'aucun exercice telecharge ne subsiste induirait l'utilisateur en erreur.

Les deux chemins partagent le meme index `coreById` : deux criteres divergents
auraient reintroduit le probleme par une porte differente.

**A retenir** — « le bon comportement gagne » et « la mauvaise donnee n'existe
plus » sont deux garanties differentes. La premiere depend d'une regle qu'un
futur changement peut casser ; la seconde est definitive.

## Le retour arriere ramenait a l'accueil au lieu du menu precedent

Signale par Islam le 2026-08-27 : « les retours arriere ne reviennent pas a
chaque fois au menu precedent mais a l'accueil parfois ».

**Cause racine** — Programmes, Exercices, Aliments, Historique, Communaute et
Reglages ne sont PAS des ecrans empiles : ce sont des ONGLETS masques
(`href: null` dans `src/app/(tabs)/_layout.tsx`). Passer de Nutrition a Aliments
est donc un changement d'onglet, pas un `push`. Or le `backBehavior` par defaut
du `TabRouter` de React Navigation vaut `firstRoute` : tout retour arriere
depuis un onglet non-premier renvoie sur le PREMIER onglet declare — l'accueil.

Le defaut ne dependait donc pas de l'ecran mais du type de saut :
- saut a l'interieur d'un onglet (`nutrition` -> `nutrition/add`) : retour correct ;
- saut d'un onglet a un autre (`nutrition` -> `foods`) : retour a l'accueil.

D'ou le « parfois » : c'est exactement la frontiere entre les deux.

**Correctif** — une seule ligne : `backBehavior="history"` sur `<Tabs>`. Le
routeur rejoue alors la pile de visites ; l'accueil n'est atteint que s'il etait
reellement l'ecran precedent.

Parcours mesures avant/apres (vrai `TabRouter`, vraie liste d'onglets) :

| Parcours | avant (`firstRoute`) | apres (`history`) |
|---|---|---|
| Nutrition -> Aliments | accueil | Nutrition |
| Programmes -> Communaute | accueil | Programmes |
| Progression -> Historique | accueil | Progression |
| Seance -> Exercices | accueil | Seance |
| Profil -> Reglages | accueil | Profil |
| Accueil -> Nutrition | accueil | accueil (correct : il EST le precedent) |

**Consequence de nommage** — le composant `BackToHomeButton` present dans cinq
`_layout.tsx` ne ramenait plus a l'accueil : renomme `BackButton`, et la cle i18n
`common.backHome` (« Retour a l'accueil ») devient `common.back` (« Retour ») dans
les 4 langues. Un nom qui ment sur le comportement est un piege pour la prochaine
lecture.

**A retenir** — quand une section est un onglet masque plutot qu'un ecran empile,
le retour arriere n'obeit plus au stack mais au `TabRouter`. Le defaut n'etait
dans aucun ecran : il etait dans le contrat du navigateur parent.


## READ_WEIGHT bloque TOUTE publication, y compris le track interne

Le 2026-08-27, l'ajout de `android.permission.health.READ_WEIGHT` a fait echouer
`eas submit` avec :

> Google Api Error: Invalid request - You must let us know whether your app
> includes any health features.

**Cause racine** — les permissions pas / calories passaient sans probleme, mais
une **mesure corporelle** fait basculer l'application dans la categorie
« applications de sante » cote Google Play. Tant que la **Declaration relative
aux applications de sante** n'est pas remplie dans *Contenu de l'application*,
Play refuse tout televersement — pas seulement la production : le track interne
aussi. Cinq tentatives automatiques, cinq refus, aucun binaire publie.

**Ce qui a ete fait** — retrait de la permission aux TROIS endroits, pas deux :

1. `app.json` ;
2. `android/app/src/main/AndroidManifest.xml` (genere et gitignore : Gradle lit
   celui-la, `app.json` seul ne suffit pas — meme piege que le `versionCode`) ;
3. `OPTIONAL_PERMISSIONS` dans `src/lib/healthConnect.ts`.

Le point 3 n'est pas cosmetique : **demander une permission absente du manifeste
peut faire rejeter la feuille Health Connect entiere**, donc faire perdre les
pas et les calories qui fonctionnaient. Retirer du manifeste sans retirer de la
demande aurait transforme un blocage de publication en regression fonctionnelle.

**Piege de logique introduit par le retrait** — `[].every(...)` vaut `true`.
Sans garde explicite, `hasWeightPermission()` aurait repondu « autorise » alors
que la permission n'est meme pas declaree, et l'app aurait tente une lecture
vouee a l'echec a chaque affichage. Le garde `OPTIONAL_PERMISSIONS.length === 0`
est teste, et son retrait fait rougir deux tests.

**A retenir** — une permission Android ne se retire pas d'un fichier mais d'une
chaine : manifeste genere, configuration Expo, et code qui la demande. En oublier
un maillon donne soit un binaire refuse, soit une regression silencieuse.


## « banque plate » : un defaut lexical invisible pour toute la suite de tests

Les 873 fiches d'exercices ont ete traduites automatiquement. Le francais
produit est globalement fluide — ce qui a masque un defaut systematique pendant
des mois : **« banque » pour *bench***, 204 occurrences sur 109 exercices,
visible des l'ouverture de n'importe quelle fiche.

Aucun test ne regardait le contenu de `instructionsFr`. Le prestataire de test
ferme ne l'a pas signale non plus (voir le rapport du 2026-08-29).

**Pourquoi PAS une retraduction.** Repasser 873 fiches dans un modele aurait
coute cher, pris des heures, et risque de degrader du texte deja correct — pour
un probleme purement lexical. Des regles deterministes sont plus sures,
verifiables et rejouables : `scripts/fix-instructions-fr.mjs`.

**Trois pieges rencontres en ecrivant la correction :**

1. **Faux positifs.** « rangee » (a row of cones) et « boucle » (the loop of a
   band) ont ete verifies contre l'anglais : ce sont des traductions CORRECTES.
   Les « corriger » aurait introduit des fautes. Un audit qui ne verifie pas ses
   propres signalements fabrique des regressions.
2. **Frontieres de mot.** Un premier jet remplacait `/banque/` sans `\b` : le
   motif mordait a l'interieur de « banquette » et produisait « banctte » —
   9 occurrences d'un mot inexistant. Le garde-fou ne le voyait pas puisqu'il ne
   cherchait que « banque ». Il surveille desormais les trois formes.
3. **Le genre change.** `la banque` -> `le banc` fait passer le nom au masculin :
   tous les accords suivants doivent suivre (`banque plate` -> `banc plat`,
   `banque inclinee reglee` -> `banc incline regle`, `equipee` -> `equipe`).
   Un balayage des accords feminins restants a montre 5 cas — tous CORRECTS,
   car ils s'accordaient avec un autre nom (main, jambes, barre, prise).

Un exercice avait par ailleurs une phrase entiere restee en anglais
(`offline-419`), et un accord faux (« un seul poignee »).

**A retenir** — un texte fluide n'est pas un texte juste. Une traduction
automatique se relit sur son VOCABULAIRE metier, pas sur sa syntaxe, et la
verification doit porter sur les donnees, pas seulement sur le code.


## Deux permissions declarees sans jamais servir

`RECORD_AUDIO` (microphone) et `SYSTEM_ALERT_WINDOW` (superposition d'ecran)
figuraient dans le manifeste genere alors qu'aucune ligne du code applicatif ne
les utilise. Declarer le micro sans s'en servir est un motif de signalement chez
Play, et obligeait la politique de confidentialite a s'en expliquer.

**Origine, tracee :**
- `SYSTEM_ALERT_WINDOW` vient du manifeste **debug** de React Native
  (`node_modules/react-native/ReactAndroid/src/debug/AndroidManifest.xml`), pour
  l'overlay de developpement. Elle n'avait rien a faire dans un build release.
- `RECORD_AUDIO` n'est declaree par AUCUNE dependance : c'est un residu d'une
  ancienne configuration d'`expo-camera`. Le plugin porte pourtant deja
  `recordAudioAndroid: false` — un `prebuild` neuf ne l'aurait pas ajoutee.

**Pourquoi elles survivaient** : `android/` est genere UNE FOIS puis gitignore.
Corriger la configuration Expo ne nettoie pas un manifeste deja ecrit. C'est le
meme piege que le `versionCode` et que `READ_WEIGHT`.

**Correctif aux deux endroits :**
1. `android.blockedPermissions` dans `app.json` — durable, Expo injecte
   `tools:node="remove"` a chaque futur prebuild ;
2. suppression des deux lignes du manifeste genere — sans quoi le build courant
   les aurait conservees.

Verifie sur appareil apres desinstallation et reinstallation propre :
`adb shell dumpsys package com.sportracker.app` ne mentionne plus ni
`RECORD_AUDIO` ni `SYSTEM_ALERT_WINDOW`.

**A retenir** — corriger la configuration Expo ne suffit jamais tant que
`android/` existe deja. Toute permission se verifie sur l'APK INSTALLE, pas dans
`app.json`.


## Une date UTC range mal une activité, aux DEUX bords de la journée

Piège identifié en écrivant l'historique (A01/A02), et d'abord mal compris.

`new Date().toISOString().slice(0, 10)` renvoie la date **UTC**, pas la date de
l'utilisateur. Mon premier test affirmait qu'une séance à 23 h 30 « basculerait
au lendemain à l'est de Greenwich ». C'est **faux** : à l'est, l'heure locale est
en avance sur l'UTC, donc 23 h 30 à Paris = 21 h 30 UTC, même jour. Le test
n'aurait rien attrapé en France.

Le vrai comportement :
- à l'**est** (France) : une séance juste **après minuit** glisse au jour UTC
  **précédent** ;
- à l'**ouest** (Amériques) : une séance **tardive** glisse au jour UTC
  **suivant**.

**Correctif** : `lib/dateKeys` (`localDayKey`, `startOfLocalDay`…) pour tout le
code nouveau. Le test couvre les deux bords, ce qui le rend utile dans tout
fuseau non UTC. En fuseau UTC strict, aucun cas ne peut le faire échouer —
limite documentée.

**Non corrigé, hors portée** : plusieurs écrans existants (accueil, photo,
journal alimentaire) calculent encore « aujourd'hui » avec
`toISOString().slice(0, 10)`. Entre minuit et 2 h du matin en France, ils
considèrent qu'on est encore la veille. À traiter séparément.

**À retenir** — un test de fuseau horaire doit être raisonné sur le signe du
décalage, pas sur l'intuition « tard le soir = lendemain ».


## Un écran « d'une autre app » : en-tête natif et texte sans police

Signalé par Islam (B01, 2026-09-22) sur Séance et Programmes. Deux causes
distinctes, qui se voient ensemble.

1. **L'en-tête natif de la pile** (`headerShown: true`) affiche le titre en
   Archivo, alors que les écrans principaux dessinent leur propre en-tête
   éditorial en Oswald. Même contenu, deux typographies.
2. **Un `<Text>` sans `fontFamily` retombe sur la police SYSTÈME** d'Android
   (Roboto, SamsungOne sur Samsung), pas sur Archivo : il n'y a pas de police
   par défaut dans l'app. C'était « 4 jours · 28 exercices » dans ProgramCard
   et le nombre d'exercices des jours dans Séance.

**Correctif** : `ScreenHeader` + `headerShown: false` ; `fontFamily` explicite
sur les textes concernés.

**Non corrigé, hors portée** : Communauté et Aliments gardent l'en-tête natif ;
d'autres `<Text>` sans `fontFamily` existent sans doute ailleurs.

**À retenir** — tout style de texte porte une `fontFamily` ; un nouvel écran
principal part de `ScreenHeader`, pas de l'en-tête de la pile.


## La limite gratuite de l'analyse photo se contournait par « Ajouter un repas »

Trouvé en préparant l'abonnement (F01, 2026-09-22), jamais signalé.

La limite de 2 repas par jour n'était vérifiée que par l'écran
`nutrition/photo`, dont le commentaire affirmait qu'il était « le seul point
d'entrée vers l'analyse ». C'était faux : l'écran **Ajouter un repas** a son
propre bouton appareil photo, qui ouvrait `MealPhotoReview` directement. Le
compteur était incrémenté, mais jamais consulté sur ce chemin.

**Cause racine** : un garde placé sur un écran, pas sur la capacité. Une
seconde entrée suffit à le contourner, et un commentaire qui affirme
l'unicité empêche de la chercher.

**Correctif** : un seul calcul (`hooks/useMealPhotoQuota`) utilisé par les deux
entrées, et surtout un verrou **serveur** (`lst-quota`, HTTP 402 sur l'analyse
elle-même) : quelle que soit l'entrée, l'analyse est refusée.

**Test** : `nutrition/__tests__/addPhotoQuota.test.tsx`, vérifié par sabotage.

**À retenir** — une règle d'accès se vérifie là où la ressource est consommée
(ici le serveur), pas sur un écran parmi d'autres. Chercher toutes les
entrées avec `grep` avant d'écrire « seul point d'entrée ».

## La politique de confidentialité en ligne n'était pas celle du dépôt

Constaté le 2026-09-22 : `/privacy` sur le VPS sert un `privacy.html` du
2 août, antérieur à la réécriture du 27 août (Rais&Co, Hetzner Allemagne). Le
dépôt était à jour, la page publiée par Google Play non.

**À retenir** — un document publié hors du dépôt ne suit pas le dépôt. Toute
modification de `docs/play-store/*.md` publié en ligne s'accompagne de sa
régénération sur le VPS (voir `server/lst-quota/README.md` et `connexions.md`).

## 1.30.0 rejetée : Data Safety non mise à jour avant l'envoi

2026-09-23. Google a refusé la version 47 : « Invalid Data safety form —
Device Or Other IDs ». L'app envoie désormais l'ANDROID_ID au serveur de quota
(et comme identifiant client à RevenueCat) ; le formulaire ne le déclarait pas.
Google le détecte automatiquement dans le trafic de l'app.

**Cause racine** : la build a été soumise AVANT la mise à jour du formulaire,
alors que le nouveau flux de données était connu et documenté
(`FICHE_PLAY_STORE.md`). La déclaration était traitée comme une tâche
d'Islam « à faire ensuite ».

**À retenir** — tout nouveau flux de données sortant de l'appareil (identifiant,
SDK tiers, nouvel appel réseau) bloque la soumission tant que le formulaire
Data Safety n'est pas à jour. Point ajouté au portail `docs/tests-avant-prod.md`.

## La politique disait « jamais la photo » alors que l'option d'entraînement l'envoie

Constaté le 2026-09-23 en remplissant la Data Safety. `mealPhotoTrainingLog`
envoie la **photo + les corrections** au serveur quand l'option « améliorer le
modèle » est activée ; la politique (3.5) affirmait l'inverse. Corrigé dans le
texte (3.1 et 3.5). La Data Safety déclare donc les **Photos** comme
collectées, non éphémères, facultatives.

**À retenir** — relire le code qui envoie avant d'écrire une phrase de
politique ; un commentaire ou une intention (« seul le texte ») ne fait pas foi.

## Un appui sur les pas de l'accueil ouvrait le poids

Signalé par Islam le 2026-09-26. La bande « POIDS ACTUEL 93 kg | 116 pas
5 kcal » de l'accueil était **un seul** bouton, qui poussait toujours
`progress?tab=bodyWeight`. Les pas vivaient dans un autre écran (Historique),
atteignable seulement par un lien d'en-tête.

**Cause racine** : quand les pas ont été ajoutés à la bande (A02), on les a mis
dans le bouton existant sans lui donner une seconde destination.

**Correctif** : deux zones appuyables (`home-weight-band` → poids,
`home-steps-band` → pas), et Historique fusionné dans l'écran **Stats**.

**Test** : `__tests__/index.test.tsx`, vérifié par sabotage (un seul bouton →
rouge).

**À retenir** : une valeur affichée qui a sa propre page doit mener à cette
page. Ajouter une valeur dans un bouton existant, c'est lui donner la
destination de ce bouton.

## Le paramètre `tab` n'était lu qu'au premier montage

Trouvé le 2026-09-26 en préparant le lien vers les pas. `progress/index.tsx`
copiait `params.tab` dans `useState(() => …)`. Les onglets restent montés :
une fois l'écran ouvert, `router.push('/(tabs)/progress?tab=steps')` changeait
l'URL, **pas** la vue.

**Correctif** : la vue est dérivée du paramètre à chaque rendu, et un appui
sur un onglet appelle `router.setParams({ tab })`.

**Test** : `progress/__tests__/index.test.tsx`, « RÉGRESSION » : `rerender`
avec un autre `tab` ; rougit avec l'ancien `useState`.

**À retenir** : ne jamais initialiser un état avec un paramètre de navigation
dans un écran d'onglet. Il ne sera relu que si l'écran est détruit, ce qui
n'arrive presque jamais.

## « Chargement du modèle IA… » sans fin : le serveur était éteint

Signalé par Islam le 2026-09-26 (capture de l'analyse photo bloquée). **Ce
n'était pas un bug de l'app** : le VPS Hetzner ne répondait plus (ni ping, ni
SSH, ni HTTPS), alors que le reste d'internet répondait. La sonde `/health`
expire après 5 s, puis l'app affiche une alerte d'erreur.

**Mais l'app le cachait** : la caméra n'apparaissait qu'après une sonde
réussie, sous un texte « Chargement du modèle IA… » hérité du modèle embarqué,
puis l'échec affichait « Le modèle n'a pas pu analyser la photo » alors
qu'aucune photo n'était partie. Pour l'utilisateur : « la caméra ne marche pas ».

**Correctif (1.32)** : caméra ouverte tout de suite, sonde en arrière-plan,
alerte dédiée « Analyse indisponible – le serveur ne répond pas ».
**Test** : `MealPhotoReview.test.tsx`, deux régressions vérifiées par sabotage.

**À retenir** : devant « l'analyse ne marche plus », tester d'abord le serveur
depuis le PC (`curl …/health`, `ssh`) avant de lire le code. Et un message
d'erreur doit nommer la vraie cause : une panne réseau n'est pas un échec
d'analyse.

## La caméra « fantôme » : l'écran photo survivait à « Annuler »

Signalé par Islam le 2026-09-27 (1.31/1.32) : « Analyser un plat » → « Annuler »
→ un appui sur les pas rouvrait la caméra, sans moyen d'en sortir.

**Cause racine** : l'écran hôte était `/(tabs)/nutrition/photo`, dans la pile
de l'ONGLET Nutrition. Poussé depuis l'accueil, `router.back()` changeait
d'onglet sans retirer `photo` de cette pile : l'écran restait monté en
arrière-plan, avec sa `Modal` toujours `visible`, et captait le retour et les
alertes (une « Analyse indisponible » s'affichait sur l'accueil).

**Correctif** : l'écran vit à la racine (`src/app/meal-photo.tsx`) ;
`back()` le dépile et le démonte.

**Test** : `src/app/__tests__/mealPhotoNavigation.test.tsx` (renderRouter,
arborescence réduite) ; rougit avec l'ancienne structure. Sa première version
cherchait un nom de route qui n'existait pas dans l'ancienne structure et
passait au vert sur le bug : vérifié par sabotage avant d'être accepté.

**À retenir** : un écran plein écran (caméra, modale) ne se range pas dans la
pile d'un onglet s'il peut être ouvert depuis un autre onglet.

## Fermer une alerte sans bouton n'appelait jamais `onDismiss` (release)

Trouvé le 2026-09-27 en reproduisant « bloqué sur Lecture de l'assiette… » :
après « Aucun aliment reconnu », fermer l'alerte par le fond, la croix ou le
retour Android laissait l'écran d'analyse sans issue.

**Cause racine** : le **React Compiler** (activé dans `app.json`) suppose que
les variables de module ne changent pas pendant un rendu. Dans `AppDialog`,
`const dismissedDialog = currentDialog; currentDialog = null;` a été compilé
en lecture directe de la variable de module, déjà remise à `null` dans le
`setTimeout`. Bundle minifié :
`b=null,T(),setTimeout(()=>{…t||b?.options?.onDismiss?.()…})`. **Invisible en
Jest** (pas de compilateur ni de minification) : 650 tests verts.

**Correctif** : logique de fermeture sortie du composant, dans une fonction de
module qui capture `onDismiss` avant la remise à zéro ; `onDismiss` ajouté aux
trois alertes de l'analyse photo.

**Preuve** : traces sur l'APK release, puis extrait du bundle minifié
(`npx expo export:embed --dev false --minify true`).

**À retenir** : avec le React Compiler, ne jamais muter un état de module
depuis le corps d'un composant. Un défaut qui dépend de la compilation se
vérifie sur l'APK release ou le bundle minifié, pas en Jest.

## `/health` en 2,2 s sur le ThinkCentre

Trouvé le 2026-09-27 : le routeur sonde le modèle v9 (non migré) avant de
répondre ; sous Windows, un port fermé met ~2 s à refuser la connexion (Linux :
immédiat). Avec un réseau mobile lent, la sonde de l'app (5 s) échouait et
affichait « Analyse indisponible ». Délai de la sonde v9 ramené à 0,5 s
(`server/thinkcentre/README.md`).

**À retenir** : mesurer par le chemin PUBLIC (relais Funnel), pas depuis le
PC, qui passe par le réseau Tailscale privé.

## Abonnement Play : offre « annuelle » facturée chaque mois, prix majorés de la TVA

Trouvé le 2026-10-15 en relisant l'abonnement par l'API Play avant de brancher
RevenueCat (aucun achat possible jusque-là : l'app n'avait pas la clé).

- L'offre de base `annuel` avait une période **P1M** : un abonné aurait payé
  94,99 € **chaque mois**. Google n'autorise pas à changer la période d'une
  offre active : nouvelle offre `annuel-1an` (P1Y), ancienne désactivée.
- Les prix affichés étaient 11,99 € / 94,99 € au lieu de 9,99 € / 79,99 € :
  le prix saisi dans la Play Console est **hors taxe**, Google ajoute la TVA
  locale. Corrigé en fixant 9,99 / 79,99 € TTC dans les pays en euros, les
  autres pays suivant la conversion officielle (`pricing:convertRegionPrices`
  sur une base HT de 8,33 / 66,66 €).
- Piège d'API : `subscriptions.patch` exige le `regionsVersion` renvoyé par
  `convertRegionPrices` (2026/01) ; avec 2022/02, refus « Expected USD but got
  ARS » (requête atomique : rien n'est écrit).

**À retenir** : relire un produit payant par l'API (période, prix par pays)
avant d'activer la vente ; la console n'affiche pas clairement la période
d'une offre déjà créée.

## Analyses photo illimitées tant qu'on n'enregistrait pas le repas

Signalé par Islam le 2026-10-15 (1.34 en test interne) : on pouvait relancer
l'analyse (« Réessayer », « Annuler ») autant de fois que voulu ; seul
« Ajouter à ma journée » décomptait le quota. Chaque analyse est un appel
Gemini payé.

**Cause racine** : la règle choisie en septembre comptait les **repas
enregistrés** (pour ne pas punir une photo ratée). Elle laissait la dépense
réelle (l'analyse) hors du compteur. Et aucune garde ne s'appliquait entre deux
analyses : seuls les écrans d'entrée vérifiaient le quota, à l'ouverture.

**Correctif (1.35)** : chaque analyse **réussie** compte (au moins un aliment
reconnu) ; une analyse ratée ne compte pas. Garde au moment où la photo est
choisie, donc aussi après « Réessayer ». L'écran photo ne remplace plus le
résultat de la dernière analyse autorisée par l'offre : celle-ci apparaît à la
tentative suivante.

**Tests** : `MealPhotoReviewQuotaCount.test.tsx` (5) et
`mealPhotoQuotaSession.test.tsx` (2), vérifiés par 7 sabotages.

**À retenir** : un quota doit compter ce qui coûte (ici l'appel au modèle), pas
une action facultative de l'utilisateur qui vient après.

## Historique des pas vide alors que l'accueil affichait les pas

Signalé par Islam le 2026-10-18 (1.35) ; visible dès la capture du 26/09
(accueil « 116 pas », historique « Aucun pas enregistré »).

**Cause racine** : `react-native-health-connect` 3.5.3 convertit la plage de
temps en heure locale pour le regroupement par période des **pas**, mais pas
pour les **calories** (actives et totales). Health Connect refuse un
regroupement par période sur une plage en instants. Nos trois lectures
partaient dans un `Promise.all` : le refus des calories faisait échouer le
tout, et `safeCall` renvoyait `null`. L'accueil, lui, lit les pas du jour avec
`readRecords`, qui accepte les instants : d'où l'écart.

**Correctif** :
1. `readDailyHealthHistory` : `Promise.allSettled`, une source refusée
   n'efface plus les autres.
2. `patches/react-native-health-connect+3.5.3.patch` (appliqué par
   `patch-package` au `postinstall`) : reprise du correctif amont de la
   **4.1.3** (`getTimeRangeFilterLocal` pour les calories). Montée en 4.x
   écartée pour l'instant : la v4 devient un module Expo (intégration native
   différente), trop de risque pour 2 lignes.

**Test** : `healthConnect.test.ts`, « garde les pas quand la lecture des
calories est refusée », rouge avant le correctif.

**À retenir** : ne jamais regrouper des lectures indépendantes dans un
`Promise.all` qu'un `catch` global transforme en « pas de données » ; et un
écart entre deux écrans qui lisent la même donnée se cherche dans la
différence entre les deux appels.

## Conditions d'abonnement restées sur l'ancienne règle du quota

Constaté le 2026-10-18 en ajoutant l'essai gratuit. La 1.35 compte chaque
analyse réussie, mais les conditions publiées (`/terms`) disaient encore
« une photo relancée ou abandonnée ne compte pas », et la politique de
confidentialité parlait de « repas enregistrés ».

**Cause** : la règle métier a changé dans le code, les tests et `api.md`, mais
les textes juridiques de `docs/play-store/` ne sont reliés à aucun test.

**Correctif** : `CONDITIONS_ABONNEMENT.md` (section 2) et
`POLITIQUE_CONFIDENTIALITE.md` (section 3.6) réécrits, pages à régénérer avec
`scripts/build-legal-pages.mjs` et à republier sur le VPS.

**À retenir** : toute modification d'une règle visible par l'utilisateur
(quota, prix, essai, données envoyées) se relit dans `CONDITIONS_ABONNEMENT.md`,
`POLITIQUE_CONFIDENTIALITE.md` et `FICHE_TEXTES.md` avant le commit.

## Widget Android vide : le React Compiler injecte des hooks dans le composant

**Symptôme** (2026-10-20, 1.39.0 en préparation) : le widget « Objectifs du
jour » se pose sur le launcher mais reste un rectangle vide. Aucun crash,
rien dans `logcat -b crash`. Dans le logcat normal :

```
ReactNativeJS: Widget Error: Invalid Hook Call detected in DailyGoalsWidget.
  2. The React Compiler (React 19) is transforming this component, but this
     library requires raw functions.
```

**Cause racine.** `experiments.reactCompiler: true` (app.json) réécrit chaque
composant avec un cache mémoïsé fondé sur des hooks. `react-native-android-widget`
ne rend pas ces composants dans React : il les **appelle comme des fonctions
brutes** pour construire l'arbre natif (`buildWidgetTree`). Le premier hook
injecté lève. Même famille que le dialogue cassé en release par le compilateur
(voir « React Compiler et état de module » plus haut) : le compilateur change
le contrat d'exécution d'une fonction qui n'est pas une vraie fonction
composant React.

**Correctif.** `"use no memo";` en **première ligne** de
`src/widgets/DailyGoalsWidget.tsx` (avant les imports), qui exclut tout le
fichier du compilateur. Test de régression :
`src/widgets/__tests__/DailyGoalsWidget.directive.test.ts`.

**Deuxième cause, même mécanisme** (vue juste après) : un fragment `<>…</>`
dans l'anneau. Le constructeur fait `jsxTree.type(props)` tant que le type
n'est pas une primitive widget ; `Symbol(react.fragment)` n'est pas une
fonction → `TypeError`, widget vide, sans crash. Remplacé par un `FlexWidget`.

**À retenir** : tout fichier dont les composants sont consommés par une
bibliothèque **hors React** (widgets, rendu vers image, arbre natif) porte
`"use no memo"` et n'utilise **ni fragment ni hook**. Le mock Jest par défaut
(composants qui rendent `null`) ne voit rien de tout cela : le test
`src/widgets/__tests__/DailyGoalsWidget.tree.test.tsx` construit l'arbre avec
le **vrai** `buildWidgetTree` de la bibliothèque (JS pur), ce qui attrape le
fragment ; le compilateur, lui, ne tourne pas sous Jest, d'où le test de
directive.

## Widget illisible sur Samsung : tailles fixes en dp dans une cellule deux fois plus haute

**Symptôme** (2026-10-22, 1.39.1 en test interne, capture d'Islam) : le widget
4×1 occupait presque deux rangs de la grille One UI, avec trois anneaux
minuscules au centre et des chiffres illisibles. Sur l'émulateur Pixel 8, le
même widget paraissait correct.

**Cause racine.** Les anneaux étaient dessinés à **58 dp fixes** et la cellule
d'un launcher n'a pas de hauteur standard : One UI rend un « 4×1 » bien plus
haut que le Pixel Launcher. Et un chiffre placé *à l'intérieur* d'un anneau n'a
jamais que ~15 dp, quelle que soit la cellule.

**Correctif.** Tout se calcule depuis `WidgetInfo.width/height` que la
bibliothèque fournit (`lib/widgets/dailyGoalsLayout`) ; deux dispositions
(bandeau, carte) choisies par la forme de la cellule ; le chiffre sort de
l'anneau. Tests : `lib/__tests__/dailyGoalsLayout.test.ts`,
`widgets/__tests__/DailyGoalsWidget.tree.test.tsx`.

**À retenir** : un widget Android ne se valide pas sur un seul launcher. Avant
de livrer, le poser sur l'émulateur **et** sur le téléphone d'Islam (Samsung),
et ne jamais coder une dimension en dp sans la dériver de la cellule.

## Le bouton « Connecter » Health Connect était introuvable

**Symptôme** (2026-10-26, retour d'Islam sur la 1.39.2) : l'accueil affiche
« Connecter » dans les anneaux pas et dépense, mais l'appui ouvre Stats, qui
n'a aucun bouton de connexion. Le seul bouton vivait sous le bilan de l'écran
Nutrition, et l'état vide de Stats > Pas renvoyait… vers Nutrition.

**Cause racine.** Le parcours de connexion (`handleConnectHealth`) était
enfermé dans l'écran Nutrition avec ses dialogues ; les autres écrans ne
pouvaient que naviguer vers lui. Un libellé qui promet une action doit la
déclencher.

**Correctif.** Parcours extrait dans `hooks/useHealthConnectFlow` (même
dialogues : Play Store, refus, refus instantané, erreur), consommé par
Nutrition, l'accueil et Stats. L'aiguillage d'un appui sur un anneau est une
règle pure (`resolveGoalRingTap` dans `lib/dailyGoals`) : « Connecter » lance
la demande, « Profil » ouvre le profil, une progression ouvre l'historique.
Tests : `lib/__tests__/dailyGoals.test.ts`,
`hooks/__tests__/useHealthConnectFlow.test.tsx`,
`components/history/__tests__/EnergyHistoryList.test.tsx`, accueil et Stats.

**À retenir** : un libellé d'action (« Connecter », « Compléter ») se teste par
ce qu'il déclenche, pas par sa présence. Et une capacité appelée depuis deux
écrans sort de l'écran qui l'a vue naître.

## Widget figé tant qu'on n'ouvre pas l'app : lecture Health Connect refusée en arrière-plan

**Symptôme** (2026-10-27, retour d'Islam sur la 1.39.3) : le widget ne se met
à jour qu'à l'ouverture de l'app.

**Cause racine, prouvée sur l'émulateur** (processus tué par `kill -9`, puis
`APPWIDGET_UPDATE` envoyé en root) : le gestionnaire headless tournait bien,
mais Android 14+ refuse toute lecture Health Connect d'une app hors premier
plan sans `PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND`. L'erreur était avalée
par `safeCall` (journal en `__DEV__` seulement), donc invisible. Et même avec
une lecture réussie, seule la case « pas » était rafraîchie : la dépense et le
compteur de séances restaient figés à l'instantané de l'app.

**Correctif.**
- Permission d'arrière-plan déclarée (`app.json`) et demandée dans une feuille
  SÉPARÉE après la connexion (`requestBackgroundReadPermission`) : son refus
  ne casse jamais la lecture des pas et calories.
- `readStepsTodayInBackground` ne masque plus l'erreur ; chaque
  rafraîchissement laisse une trace (`readWidgetLastRefresh`) affichée dans
  Paramètres.
- L'accueil dépose les ENTRÉES du calcul (cibles, séances de la semaine, kcal
  des séances du jour, profil) ; le widget recalcule les trois anneaux seul
  (`lib/widgets/dailyGoalsWidgetRefresh`), avec la même règle que l'accueil
  (`goalActiveKcalFrom`), en remettant les séances à zéro au changement de
  semaine et les kcal de séance au changement de jour.

**Vérifié** : sans la permission, Paramètres affiche « lecture refusée par
Health Connect » ; après « Autoriser la mise à jour en arrière-plan », le même
test app tuée donne « Widget mis à jour le … ».

**Pièges d'outillage rencontrés** :
- `am force-stop` met l'app à l'état *stopped* : le système ne lui livre plus
  aucune diffusion, widget compris. Pour simuler un vrai arrière-plan :
  `adb root` puis `adb shell kill -9 <pid>`.
- `APPWIDGET_UPDATE` est une diffusion protégée : `am broadcast` la refuse
  depuis le shell normal (« Permission Denial »), elle passe en root.
- `revokeAllPermissions` n'est appliqué par Android 14+ qu'au redémarrage de
  l'app : l'écran le dit à l'utilisateur.

**À retenir** : toute lecture Health Connect faite depuis un widget, une tâche
de fond ou une notification exige la permission d'arrière-plan. Et une erreur
de lecture ne doit jamais être avalée sans trace consultable en release.

## READ_HEALTH_DATA_IN_BACKGROUND : le cercle « déclaration ↔ bundle » de Google Play

**Symptôme** (2026-10-27 et 2026-10-28) : deux envois de la 1.39.4 (vc 60) par
`scripts/play-upload.py` téléversent les 178 Mo puis échouent au commit :

> 403 — You must let us know whether your app includes any health features.

**Cause racine, constatée dans la Play Console.** La fiche *Contenu de
l'application → Applis de santé* ne liste QUE les permissions des bundles déjà
reçus par Google (ici `READ_STEPS`, `READ_ACTIVE_CALORIES_BURNED`,
`READ_TOTAL_CALORIES_BURNED`). Une nouvelle permission de santé ne peut donc
pas y être déclarée avant qu'un bundle la portant soit enregistré, et l'API
refuse d'enregistrer ce bundle tant qu'elle n'est pas déclarée. Un commit
d'édition VIDE passe : le blocage vient du bundle, pas du compte. Le bundle
refusé n'est pas conservé (bibliothèque toujours à 59), d'où 45 min perdues à
chaque essai.

**Ce qui a été fait (1.39.4, vc 61)** : retrait aux TROIS endroits, comme
`READ_WEIGHT` en août — `app.json`, `android/app/src/main/AndroidManifest.xml`
(généré, gitignoré) et le code. Dans le code, un drapeau
`BACKGROUND_READ_DECLARED = false` (`lib/healthConnect`) : la permission n'est
plus jamais demandée (une permission absente du manifeste peut faire rejeter
la feuille Health Connect entière), plus rapportée par les diagnostics, et
Paramètres masque sa ligne, son bouton et l'état du rafraîchissement du widget.
Conséquence assumée : le widget ne se met à jour qu'à l'ouverture de l'app.

**Pour la réactiver** : passer le drapeau à true, remettre la ligne dans
`app.json` et le manifeste, puis **importer l'AAB depuis la Play Console**
(release brouillon ENREGISTRÉE, vérifier que le versionCode apparaît dans
« Tous les app bundles »), compléter l'étape 2 de la fiche santé, et
seulement ensuite publier.

**À retenir** : toute nouvelle permission `android.permission.health.*` passe
d'abord par un import manuel dans la Console. L'API ne sait pas sortir de ce
cercle. Vérifier par l'API (`bundles.list`) qu'un import « réussi » a bien
laissé le versionCode dans la bibliothèque avant de déclarer quoi que ce soit.

## Pas absents sur Samsung alors que Health Connect est « connecté »

Signalé le 2026-11-06 : un collègue sur Galaxy A32 a les permissions Health Connect
accordées (Paramètres « connecté »), mais l'accueil n'affiche aucun pas.

**Cause probable (non reproduite sur l'appareil)** : l'accueil et le widget
lisaient les pas du jour en additionnant les enregistrements bruts
(`readRecords('Steps')`, filtre `between` = enregistrements CONTENUS dans
[minuit, maintenant)). Samsung Health écrit, d'après le forum développeurs
Samsung, un seul enregistrement par jour mis à jour au fil de l'eau : s'il déborde
de la plage, la lecture brute l'ignore. La même somme brute comptait aussi deux
fois les pas vus par une montre ET le téléphone. L'historique, lui, passait déjà
par l'agrégat — troisième fois qu'un écart vient de deux écrans qui lisent la
même donnée par deux appels différents.

**Correctif** : `aggregateStepsToday` (`lib/healthConnect`) — `aggregateRecord`
`COUNT_TOTAL`, partagé par `readStepsToday` et `readStepsTodayInBackground`.
C'est le total qu'affiche Health Connect : sources dédupliquées selon la priorité
choisie par l'utilisateur, part du jour d'un enregistrement débordant comptée.

**Hors de portée de l'app** : si aucune source n'écrit de pas (synchronisation
Samsung Health → Health Connect coupée, « Pas » décoché, optimisation de batterie),
rien ne s'affichera. Vérifier d'abord Health Connect → Données et accès → Activité
→ Pas, puis Samsung Health → Paramètres → Gestion des données → Health Connect.

**À retenir** : un total quotidien se lit par agrégat, jamais par somme des
enregistrements bruts. « Connecté » ne prouve que des permissions, pas qu'une
source écrit.

## Fiche Play anglaise avec la bannière française, et visuels à l'ancien nom

Constaté le 2026-11-07 en relisant par l'API les images en ligne : la langue
`en-US` affichait `premium-v2/fr/playstore-feature-a` (« Muscu. Nutrition. Une
seule app. ») au lieu de la version anglaise — erreur d'import dans la Console,
invisible tant qu'on ne compare pas les empreintes SHA-256. Les quatre bannières
et les cartes d'intro/fin des vidéos promo portaient encore « Life Sport
Tracker » après le renommage de la 1.40.0 : le test de marque ne lit que le
texte, pas les pixels.

**Correctif** : `docs/play-store/assets/feature/remplacer-nom.py` efface le nom
par inpainting et écrit « Platelift » à la même ligne de base ;
`scripts/play-images.py` envoie `<langue>.png` à la bonne langue et affiche
l'empreinte en ligne contre la locale.

**À retenir** : un renommage touche aussi les images ; et la seule preuve de ce
qui est en ligne est l'empreinte renvoyée par l'API, pas la vignette de la Console.

## Carte « 1RM estimé » en forme de pilule (Stats > Niveaux)

Signalé le 2026-11-07 sur la capture Play : la carte héros du 1RM avait les
bords d'un stade, alors que toutes les cartes voisines ont des coins de 16 px.

**Cause** : `performanceHero` (`PerformanceDashboard`) utilisait `radius.pill`
(999). Ce jeton n'est fait que pour des éléments de hauteur fixe et petite
(puces, barres de progression) : sur un bloc de 120 px de haut, il arrondit
chaque côté en demi-cercle.

**Correctif** : `radius.lg`, comme `rankCard`, `goalCard` et `exerciseSelector`.

**À retenir** : `radius.pill` jamais sur une carte ; une carte prend `radius.lg`.

## Changer de police dans Réglages : à vérifier en release

Le 2026-11-07, retour des palettes et polices au choix. La police active est
une variable de module lue par les getters de `fonts`. Deux pièges du React
Compiler (voir « React Compiler » plus haut) : une dépendance de `useMemo` que
le calcul ne lit pas est retirée, et un appel qui mute un état de module
pendant le rendu est déplacé. D'où : `activateFont` appelée par le store
(`setFont` et réhydratation), jamais dans un composant ; et `useColors` recopie
`fontId` dans l'objet qu'il renvoie, pour que la nouvelle référence force les
`makeStyles(c)` à relire les jetons. Jest ne compile pas comme la release :
contrôle à l'écran sur l'APK release.

## Vidéo promo : captures de débogage dans la galerie, téléphone coupé

Signalé le 2026-11-07 : dans la vidéo de la fiche Play, le sélecteur de photos
montrait des captures d'écran de l'app à côté des plats, en anglais, et le
téléphone était coupé en haut et en bas.

**Causes** : des agents avaient fait `adb shell screencap /sdcard/xxx.png` sur
l'émulateur (98 fichiers) ; la médiathèque les indexe et le sélecteur de
photos les affiche. Système de l'émulateur en en-US. En paysage, l'écran
faisait 1 000 px de haut sur 1 080 : un lecteur qui recadre en 2:1 (fiche Play,
YouTube plein écran) en coupait le haut et le bas.

**Correctif** : galerie vidée (sauvegarde hors émulateur), système passé en
fr-FR (`adb root`, `setprop persist.sys.locale fr-FR`, redémarrage de zygote),
clips réenregistrés ; montage paysage avec un écran de 880 px centré
verticalement, vertical avec 80 px de marge basse.

**À retenir** : jamais de `screencap` vers `/sdcard` — `adb exec-out screencap -p
> fichier` écrit sur le PC sans toucher la galerie. Avant un tournage, vérifier
la médiathèque (`content query --uri content://media/external/images/media`).

## Mise en service du quota : l'arriéré des analyses compté le même jour

Constaté le 2026-11-12, à la mise en service de `lst-quota`, sur l'émulateur :
bloqué (« Tes 2 analyses gratuites du jour sont utilisées ») avant toute analyse.

**Cause** : l'app garde ses déclarations d'analyse en file d'attente
(`mealPhotoQuotaStore.pending`, jusqu'à 50) tant que le serveur ne les accepte
pas. Pendant des semaines, `/v1/quota/consume` répondait 404 : au premier
lancement après la mise en service, chaque appareil renvoie tout son arriéré,
et le serveur comptait chaque déclaration le jour de sa réception. 5 analyses
de septembre à novembre → quota du jour épuisé. Tout utilisateur fidèle aurait
été bloqué le jour de sa première ouverture.

**Correctif** : `analysis_day` (`lst_quota.py`) lit l'instant d'analyse encodé
dans l'identifiant (`a-<ms base 36>-<aléa>`, `createAnalysisId`) et compte le
repas ce jour-là. Instant illisible, avant 2026 ou dans le futur : aujourd'hui.
Les 5 lignes déjà comptées ont été redatées sur le serveur. Seul l'émulateur
avait été touché (déploiement corrigé 4 minutes après).

**À retenir** : une file d'attente côté client se vide d'un coup quand le
serveur revient ; tout compteur « par jour » doit dater l'événement, pas sa
réception. Tester une mise en service avec un appareil qui a de l'historique,
pas avec un appareil neuf.

## Écran figé : lire un store ou l'heure dans un `useMemo`

Trouvé le 2026-12-26 par un audit du code. Un repas ajouté n'apparaissait pas
dans Nutrition ni dans le journal, un aliment créé manquait dans la liste, une
fiche modifiée restait ancienne, et l'accueil laissé ouvert gardait la veille.

**Cause** : `useMemo(() => getX(id), [liste, getX, id])`. `getX` est un getter
Zustand dont la référence ne change jamais ; `liste` n'est là que pour forcer le
recalcul. Le React Compiler retire toute dépendance que le calcul ne lit pas :
le calcul ne se refait donc plus. Même chose pour `new Date()` dans un rendu,
mis en cache à vie. Jest ne le voyait pas : il tournait sans le compilateur.

**Correctif** : la donnée observée est passée à une fonction pure
(`selectEntriesByDay`, `mergeFoodSearch`, `findFoodById`) ; `useTodayKey()` donne
le jour. Jest applique maintenant le compilateur (`jest.config.js`).

**À retenir** : dans un rendu, jamais de getter de store ni de `new Date()`
pour connaître le jour.

## « 62,5 » enregistré 62, champ vide enregistré 0

Trouvé le 2026-12-26. `parseFloat("62,5")` vaut 62 et `parseFloat("") || 0` vaut
0 : charges, quantités et objectifs faux, sans message. Dans l'éditeur de
programme, effacer un champ y remettait 0 pendant la frappe.

**Correctif** : `parseDecimalInput` / `parseIntegerInput`
(`src/lib/parseNumberInput.ts`) renvoient `null` si la saisie est illisible, et
l'écran le signale. Les champs gardent la frappe en brouillon.

## Séance en cours perdue, faux records, repos

Trouvé le 2026-12-26.
- **Séance perdue** : elle ne vivait qu'en mémoire. Android tue l'app en
  arrière-plan pendant un repos → tout était perdu. Le store est persisté.
- **Faux records** : remplacer un exercice renommait les séries déjà faites. Le
  nouvel exercice est maintenant ajouté à la suite, l'ancien garde ses séries.
- **Repos à 0 s** : `rest || 90` prenait 0 pour une absence. Et un repos partait
  après une correction ou la dernière série.
- **Journée vide** : la séance démarrait sans rien à faire et sans issue.
- **« 0 kg » proposé** : la charge proposée venait de la dernière séance, séries
  prévues mais jamais faites comprises. Seules les séries validées comptent.

**Limites connues** : la durée d'une séance reprise compte l'interruption, et une
séance oubliée n'expire pas (règle métier à décider).

## Données perdues à la relecture ou à l'import

Trouvé le 2026-12-26.
- `programStore.merge` oubliait le profil d'équipement et la bibliothèque
  d'exercices : perdus à chaque redémarrage.
- Un `null` dans un programme importé, ou une sauvegarde de profil avec une
  séance mal formée, faisait planter l'app au premier affichage. Tout est vérifié
  en profondeur AVANT de remplacer quoi que ce soit.
- **Historique de plus de 2 Mo** (≈ 470 séances) : Android écrit la ligne SQLite
  mais refuse de la relire (CursorWindow). L'historique semblait vide, puis la
  première écriture l'écrasait. `storageAdapter` découpe les grandes valeurs et
  refuse d'écrire sur ce qu'il n'a pas pu lire. La base passe de 6 à 50 Mo
  (`plugins/withAsyncStorageSize.js`).

**À retenir** : un store qui n'a pas pu se relire est vide, pas vierge. Ne jamais
le réécrire.

## Calories et jours faux

Trouvé le 2026-12-26.
- **Calories Health Connect en double** : la somme des enregistrements bruts
  ajoutait la montre et le téléphone. Lecture par agrégat, comme pour les pas.
- **Jour UTC** : `date.slice(0, 10)` donne la veille pour tout ce qui est
  enregistré entre 0 h et 2 h en France (pesée, semaine, progrès, journal).
  `storedDayKey` rend le jour local, et garde les dates sans heure telles quelles.

## Notification de repos figée et vibrante

Trouvé le 2026-12-26. Le compte à rebours était renvoyé chaque seconde sur le
canal vibrant, puis se figeait dès que l'app passait en arrière-plan.

**Correctif** : une seule notification silencieuse « Reprise à 14:32:10 »,
remplacée par « Repos terminé » grâce au même identifiant (`rest-timer`).

**Limite mesurée** (émulateur Android 15, app fermée, repos de 2 min) : « Repos
terminé » est arrivé 90 s en retard. Sans permission d'alarme exacte, Android peut
décaler l'alarme de 75 % du délai. `SCHEDULE_EXACT_ALARM` a été retirée
volontairement (docs/AUDIT_PLAYSTORE.md) : la remettre est une décision d'Islam.
App ouverte, le minuteur reste exact.

## Recherche : écran bloqué, résultats d'une autre frappe

Trouvé le 2026-12-26. Hors ligne, un écran plein remplaçait les aliments
pourtant présents sur le téléphone ; une réponse lente écrasait celle d'une
frappe plus récente ; certaines requêtes n'avaient aucun délai d'expiration.

**Correctif** : résultats locaux toujours affichés avec un bandeau
(`SearchStatus`), réponses dépassées ignorées, `withTimeout` sur chaque `fetch`.

## Test qui sature la mémoire au lieu d'échouer

Constaté le 2026-12-26. `expect(screen.queryAllByText(x)).toEqual([])` affiche
chaque élément trouvé avec tout son arbre React : à l'échec, Jest dépasse 4 Go et
meurt sans message. Écrire `expect(screen.queryAllByText(x).length).toBe(0)`.
