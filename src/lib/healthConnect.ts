/**
 * Wrapper défensif autour de react-native-health-connect (Android uniquement).
 *
 * Le module natif est absent sous Jest et Expo Go : la librairie expose alors
 * un proxy qui lève une erreur à chaque appel. Toutes les fonctions de ce
 * module interceptent ces erreurs et dégradent proprement (null / false),
 * sans jamais faire planter l'import.
 */

import type { HealthWeightSample } from './healthWeightMerge';
import type { DailyHealthData } from './energyHistory';
import { Linking, Platform } from 'react-native';

import { endOfLocalDay, localDayKey, startOfLocalDay } from './dateKeys';

export type { HealthWeightSample };

type HealthConnectModule = typeof import('react-native-health-connect');
type HealthPermission =
  | import('react-native-health-connect').Permission
  | import('react-native-health-connect').BackgroundAccessPermission;

const REQUIRED_PERMISSIONS: HealthPermission[] = [
  { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
  { accessType: 'read', recordType: 'TotalCaloriesBurned' },
  { accessType: 'read', recordType: 'Steps' },
];

/**
 * Permissions demandees EN PLUS des requises, mais dont l'absence ne doit
 * JAMAIS degrader l'app.
 *
 * Le poids est arrive apres les pas et les calories. L'ajouter a
 * `REQUIRED_PERMISSIONS` aurait fait basculer tous les utilisateurs deja
 * autorises en « permission requise » — `hasAllReadPermissions` exige TOUTES
 * les permissions du groupe — et leur aurait fait perdre l'affichage des pas
 * jusqu'a une nouvelle autorisation. Un ajout de fonctionnalite ne casse pas
 * ce qui marchait : deux groupes, deux verifications.
 *
 * ---
 *
 * VIDE POUR L'INSTANT. `android.permission.health.READ_WEIGHT` fait basculer
 * l'application dans la categorie « applications de sante » cote Google Play,
 * qui refuse alors TOUT televersement — meme sur le track interne — tant que
 * la « Declaration relative aux applications de sante » n'est pas remplie
 * (« You must let us know whether your app includes any health features. »,
 * 2026-08-27).
 *
 * On ne demande PAS une permission absente du manifeste : Health Connect peut
 * rejeter la feuille entiere, ce qui ferait perdre les pas et les calories qui
 * fonctionnent aujourd'hui. Le retrait est donc fait aux trois endroits a la
 * fois.
 *
 * POUR REACTIVER LE POIDS, apres validation de la declaration :
 *   1. remettre `{ accessType: 'read', recordType: 'Weight' }` ci-dessous ;
 *   2. remettre `android.permission.health.READ_WEIGHT` dans `app.json` ;
 *   3. remettre la meme ligne dans `android/app/src/main/AndroidManifest.xml`
 *      (genere et gitignore : `app.json` seul ne suffit pas).
 * Tout le reste de la chaine de lecture est deja en place et testee.
 */
const OPTIONAL_PERMISSIONS: HealthPermission[] = [];

/**
 * Lecture en arriere-plan (Android 14+ : PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND).
 *
 * Sans elle, Health Connect refuse toute lecture quand l'app n'est pas au
 * premier plan : le widget, rafraichi par le launcher toutes les 30 min dans
 * une tache JS headless, ne voyait jamais les nouveaux pas (retour d'Islam,
 * 2026-10-27 : « il ne se met a jour que si j'ouvre l'appli »).
 *
 * Demandee dans une feuille SEPAREE, apres les permissions requises : si
 * l'appareil ne la propose pas, la connexion des pas et des calories ne doit
 * pas en souffrir. Son absence ne fait jamais basculer en « non connecte ».
 *
 * RETIREE du manifeste le 2026-10-28 (1.39.4, versionCode 61) : Google Play a
 * refuse deux fois le bundle 60 (« You must let us know whether your app
 * includes any health features ») et la declaration « Applis de sante » ne
 * peut pas couvrir une permission qu'aucun bundle recu ne porte encore. Meme
 * piege que READ_WEIGHT en aout (voir known_bugs.md).
 *
 * Tant que `BACKGROUND_READ_DECLARED` vaut false, elle n'est JAMAIS demandee :
 * demander une permission absente du manifeste peut faire rejeter la feuille
 * Health Connect entiere. Pour la reactiver, dans le meme commit :
 *   1. passer `BACKGROUND_READ_DECLARED` a true ;
 *   2. remettre `android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND`
 *      dans `app.json` ;
 *   3. remettre la meme ligne dans `android/app/src/main/AndroidManifest.xml`
 *      (genere et gitignore) ;
 * puis importer le bundle DEPUIS la Play Console et completer la declaration
 * « Applis de sante » avant tout envoi par l'API.
 */
export const BACKGROUND_READ_DECLARED = false;

const BACKGROUND_PERMISSION: HealthPermission = {
  accessType: 'read',
  recordType: 'BackgroundAccessPermission',
};

function hasPermission(granted: HealthPermission[] | null, wanted: HealthPermission): boolean {
  return (granted ?? []).some(
    (permission) =>
      permission.accessType === wanted.accessType && permission.recordType === wanted.recordType
  );
}

/**
 * Fenetre de recherche du dernier poids connu, en jours.
 *
 * Les pas et les calories se lisent « aujourd'hui » ; le poids non — on ne se
 * pese pas tous les jours. On remonte donc sur 90 jours et on garde le releve
 * le plus recent. Au-dela, une valeur serait trop vieille pour representer le
 * poids actuel.
 */
const WEIGHT_LOOKBACK_DAYS = 90;

export interface CaloriesBurnedToday {
  /** Calories actives (Activité) brûlées aujourd'hui, en kcal. */
  active: number;
  /** Calories totales (métabolisme + activité) brûlées aujourd'hui, en kcal. */
  total: number;
}

function loadModule(): HealthConnectModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-health-connect') as HealthConnectModule;
  } catch {
    return null;
  }
}

let initializationPromise: Promise<boolean> | null = null;

function ensureInitialized(hc: HealthConnectModule): Promise<boolean> {
  if (!initializationPromise) {
    initializationPromise = hc.initialize().catch((error: unknown) => {
      initializationPromise = null;
      throw error;
    });
  }
  return initializationPromise;
}

function warnInDev(context: string, error: unknown): void {
  if (__DEV__) {
    console.warn(`[healthConnect] ${context}`, error);
  }
}

async function safeCall<T>(
  context: string,
  fn: (hc: HealthConnectModule) => Promise<T>
): Promise<T | null> {
  const hc = loadModule();
  if (!hc) return null;
  try {
    return await fn(hc);
  } catch (error) {
    warnInDev(context, error);
    return null;
  }
}

/**
 * Statut détaillé de Health Connect sur l'appareil :
 * - 'available' : installé et utilisable ;
 * - 'not-installed' : SDK absent — l'app Health Connect n'est pas installée
 *   (ou l'appareil ne la supporte pas) ;
 * - 'needs-update' : installée mais obsolète, mise à jour requise ;
 * - 'unavailable' : module natif absent (Jest, Expo Go, iOS) ou erreur.
 */
export type HealthConnectStatus = 'available' | 'not-installed' | 'needs-update' | 'unavailable';

/** Statut détaillé de Health Connect (appel frais, utile juste après une installation). */
export async function getHealthConnectStatus(): Promise<HealthConnectStatus> {
  const hc = loadModule();
  if (!hc) return 'unavailable';
  const status = await safeCall('getSdkStatus', (module) => module.getSdkStatus());
  if (status === null) return 'unavailable';
  if (status === hc.SdkAvailabilityStatus.SDK_AVAILABLE) return 'available';
  if (status === hc.SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
    return 'needs-update';
  }
  return 'not-installed';
}

/** true si Health Connect est installé et utilisable sur l'appareil. */
export async function isHealthConnectAvailable(): Promise<boolean> {
  return (await getHealthConnectStatus()) === 'available';
}

function hasAllReadPermissions(granted: HealthPermission[] | null): boolean {
  if (!granted) return false;
  return REQUIRED_PERMISSIONS.every((required) =>
    granted.some(
      (permission) =>
        permission.accessType === required.accessType &&
        permission.recordType === required.recordType
    )
  );
}

/** true si les permissions de lecture calories/pas sont déjà accordées. */
export async function hasHealthPermissions(): Promise<boolean> {
  const granted = await safeCall(
    'getGrantedPermissions',
    async (hc) => {
      await ensureInitialized(hc);
      return hc.getGrantedPermissions() as Promise<HealthPermission[]>;
    }
  );
  return hasAllReadPermissions(granted);
}

/** Résultat détaillé du flow de permission Health Connect. */
export interface HealthPermissionResult {
  /** Statut Health Connect mesuré juste avant la demande (post-installation). */
  status: HealthConnectStatus;
  /** true si toutes les permissions requises ont été accordées. */
  granted: boolean;
  /** Refus instantané sans feuille affichée = appli hors Play Store bloquée par HC. */
  instantDenial?: boolean;
  /** Message d'erreur natif si requestPermission a levé une exception. */
  error?: string;
}

/**
 * Lance le flow de permission Health Connect avec un résultat détaillé.
 * Vérifie d'abord le statut SDK (un utilisateur peut venir d'installer
 * l'app Health Connect) : si le SDK n'est pas disponible, la demande n'est
 * pas tentée et le statut explique pourquoi.
 */
export async function requestHealthPermissionsWithStatus(): Promise<HealthPermissionResult> {
  const hc = loadModule();
  if (!hc) return { status: 'unavailable', granted: false };
  const status = await getHealthConnectStatus();
  if (status !== 'available') return { status, granted: false };
  try {
    // Obligatoire avant requestPermission : sinon « client is not initialized ».
    await ensureInitialized(hc);
    const startedAt = Date.now();
    // Les deux groupes sont demandes ensemble : une seule feuille pour
    // l'utilisateur. Seules les requises conditionnent `granted`.
    const granted = (await hc.requestPermission([
      ...REQUIRED_PERMISSIONS,
      ...OPTIONAL_PERMISSIONS,
    ])) as HealthPermission[];
    // Refus résolu quasi instantanément = la feuille de permission ne s'est
    // JAMAIS affichée : signature du blocage des applis installées hors Play
    // Store (Health Connect les ignore, elles n'apparaissent pas dans sa liste).
    const instantDenial = granted.length === 0 && Date.now() - startedAt < 400;
    return { status, granted: hasAllReadPermissions(granted), instantDenial };
  } catch (error) {
    return {
      status,
      granted: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Ouvre les réglages Health Connect (réactivation des permissions). No-op si indisponible. */
export function openHealthConnectSettingsSafe(): boolean {
  const hc = loadModule();
  if (!hc) return false;
  try {
    hc.openHealthConnectSettings();
    return true;
  } catch {
    return false;
  }
}

/**
 * Ouvre DIRECTEMENT la page de permissions Health Connect de NOTRE app.
 * Nécessaire car l'app n'apparaît pas toujours dans la liste HC (notamment
 * installée hors Play Store) : l'intent MANAGE_HEALTH_PERMISSIONS avec le
 * package en extra ouvre la bonne page même si l'app est absente de la liste.
 * Retourne true si un écran a été ouvert (deep-link ou réglages HC).
 */
export async function openHealthConnectPermissionsForApp(): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const IntentLauncher = require('expo-intent-launcher') as typeof import('expo-intent-launcher');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { applicationId } = require('expo-application') as typeof import('expo-application');
    await IntentLauncher.startActivityAsync(
      'android.health.connect.action.MANAGE_HEALTH_PERMISSIONS',
      {
        extra: applicationId
          ? { 'android.intent.extra.PACKAGE_NAME': applicationId }
          : undefined,
      }
    );
    return true;
  } catch {
    // Repli : la page d'accueil des réglages Health Connect.
    return openHealthConnectSettingsSafe();
  }
}

function todayTimeRange() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return {
    timeRangeFilter: {
      operator: 'between' as const,
      startTime: start.toISOString(),
      endTime: new Date().toISOString(),
    },
  };
}

/**
 * Calories brûlées aujourd'hui (actives + totales), en kcal. null si indisponible.
 *
 * Par AGREGAT, pour la meme raison que les pas (voir aggregateStepsToday) :
 * additionner les enregistrements bruts comptait deux fois la depense vue par
 * la montre ET par le telephone.
 */
export async function readCaloriesBurnedToday(): Promise<CaloriesBurnedToday | null> {
  return safeCall('readCaloriesBurnedToday', async (hc) => {
    await ensureInitialized(hc);
    const range = todayTimeRange();
    // Deux lectures INDEPENDANTES, comme l'historique : le refus de l'une ne doit
    // pas effacer l'autre.
    const [activeResult, totalResult] = await Promise.allSettled([
      hc.aggregateRecord({ recordType: 'ActiveCaloriesBurned', ...range }),
      hc.aggregateRecord({ recordType: 'TotalCaloriesBurned', ...range }),
    ]);
    if (activeResult.status === 'rejected' && totalResult.status === 'rejected') {
      throw activeResult.reason;
    }
    const active =
      activeResult.status === 'fulfilled'
        ? activeResult.value.ACTIVE_CALORIES_TOTAL?.inKilocalories ?? 0
        : 0;
    // `dataOrigins` vide : aucune app n'a ecrit de depense totale aujourd'hui.
    // Une valeur presente viendrait alors du metabolisme estime par Health
    // Connect, et passerait a tort pour une activite mesuree.
    const total =
      totalResult.status === 'fulfilled' && totalResult.value.dataOrigins?.length
        ? totalResult.value.ENERGY_TOTAL?.inKilocalories ?? 0
        : 0;
    return { active: Math.round(active), total: Math.round(total) };
  });
}

/**
 * Pas du jour par AGREGAT, et non par somme des enregistrements bruts.
 *
 * L'agregat est ce que Health Connect affiche lui-meme : il deduplique les
 * sources selon la priorite choisie par l'utilisateur (montre + telephone ne
 * comptent pas double) et compte la part du jour d'un enregistrement qui
 * deborde de la plage. Samsung Health ecrit un seul enregistrement par jour,
 * mis a jour au fil de l'eau : la lecture brute « between », qui ne garde que
 * les enregistrements contenus dans [minuit, maintenant), pouvait l'ignorer
 * (Galaxy A32, 2026-11-06 : connecte, mais aucun pas). L'historique utilisait
 * deja l'agregat ; l'accueil et le widget lisent maintenant la meme chose.
 */
async function aggregateStepsToday(hc: HealthConnectModule): Promise<number> {
  const result = await hc.aggregateRecord({ recordType: 'Steps', ...todayTimeRange() });
  // COUNT_TOTAL est absent quand aucune source n'a ecrit de pas aujourd'hui.
  return result.COUNT_TOTAL ?? 0;
}

/** Nombre de pas effectues aujourd'hui. null si indisponible. */
export async function readStepsToday(): Promise<number | null> {
  return safeCall('readStepsToday', async (hc) => {
    await ensureInitialized(hc);
    return aggregateStepsToday(hc);
  });
}

/** true si la lecture du poids est autorisee (permission optionnelle). */
export async function hasWeightPermission(): Promise<boolean> {
  // Sans ce garde, `[].every(...)` vaut true : la fonction repondrait « oui,
  // autorise » alors que la permission n'est meme pas declaree, et l'app
  // tenterait une lecture vouee a l'echec a chaque affichage.
  if (OPTIONAL_PERMISSIONS.length === 0) return false;

  const granted = await safeCall('getGrantedPermissions', async (hc) => {
    await ensureInitialized(hc);
    return hc.getGrantedPermissions() as Promise<HealthPermission[]>;
  });
  if (!granted) return false;
  return OPTIONAL_PERMISSIONS.every((required) =>
    granted.some(
      (permission) =>
        permission.accessType === required.accessType &&
        permission.recordType === required.recordType
    )
  );
}

/**
 * Dernier poids enregistre dans Health Connect sur les 90 derniers jours.
 * null si indisponible, non autorise, ou si aucun releve n'existe.
 */
export async function readLatestWeight(): Promise<HealthWeightSample | null> {
  return safeCall('readLatestWeight', async (hc) => {
    await ensureInitialized(hc);
    const start = new Date();
    start.setDate(start.getDate() - WEIGHT_LOOKBACK_DAYS);
    const result = await hc.readRecords('Weight', {
      timeRangeFilter: {
        operator: 'between',
        startTime: start.toISOString(),
        endTime: new Date().toISOString(),
      },
    });
    if (result.records.length === 0) return null;
    // Health Connect ne garantit pas l'ordre : on prend le plus recent.
    const latest = result.records.reduce((newest, record) =>
      record.time > newest.time ? record : newest
    );
    const weightKg = Math.round(latest.weight.inKilograms * 10) / 10;
    if (!Number.isFinite(weightKg) || weightKg <= 0) return null;
    return { weightKg, time: latest.time };
  });
}

/**
 * Cle de jour d'un compartiment agrege par periode.
 *
 * Le module natif renvoie `LocalDateTime.toString()` (« 2026-09-20T00:00 »,
 * sans fuseau) : les 10 premiers caracteres SONT le jour local. Si un jour la
 * bibliotheque renvoyait un instant avec fuseau, on le reconvertit en heure
 * locale plutot que de tronquer une date UTC.
 */
function dayKeyFromBucketTime(time: string): string {
  return /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(time) ? localDayKey(new Date(time)) : time.slice(0, 10);
}

/** Zero -> null : Health Connect renvoie 0 pour un jour sans aucune donnee. */
const positiveOrNull = (value: number | undefined | null) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

/**
 * Pas et calories par jour LOCAL, de `fromDay` a `toDay` inclus.
 *
 * Utilise `aggregateGroupByPeriod` : Health Connect somme lui-meme par jour et
 * deduplique les sources (montre + telephone), la ou une somme manuelle des
 * enregistrements bruts compterait deux fois les pas vus par deux appareils.
 *
 * Profondeur : Health Connect ne renvoie que les donnees posterieures a
 * ~30 jours avant la PREMIERE autorisation de l'app, sauf permission
 * READ_HEALTH_DATA_HISTORY — ecartee le 2026-09-22 pour ne pas rouvrir la
 * declaration sante. Les jours plus anciens sont simplement absents.
 *
 * Retourne null si Health Connect est indisponible ou non autorise.
 */
export async function readDailyHealthHistory(
  fromDay: string,
  toDay: string
): Promise<Map<string, DailyHealthData> | null> {
  return safeCall('readDailyHealthHistory', async (hc) => {
    await ensureInitialized(hc);
    const timeRangeFilter = {
      operator: 'between' as const,
      startTime: startOfLocalDay(fromDay).toISOString(),
      endTime: endOfLocalDay(toDay).toISOString(),
    };
    const timeRangeSlicer = { period: 'DAYS' as const, length: 1 };

    // Trois lectures INDEPENDANTES : le refus d'une source ne doit pas effacer
    // les autres. La bibliotheque 3.5.3 envoyait les calories avec une plage en
    // instants, que Health Connect refuse pour un regroupement par periode :
    // avec Promise.all, ce refus vidait aussi l'historique des pas (corrige
    // en amont en 4.1.3, repris par patches/ ; voir known_bugs.md).
    const settled = await Promise.allSettled([
      hc.aggregateGroupByPeriod({ recordType: 'Steps', timeRangeFilter, timeRangeSlicer }),
      hc.aggregateGroupByPeriod({ recordType: 'ActiveCaloriesBurned', timeRangeFilter, timeRangeSlicer }),
      hc.aggregateGroupByPeriod({ recordType: 'TotalCaloriesBurned', timeRangeFilter, timeRangeSlicer }),
    ]);
    if (settled.every((result) => result.status === 'rejected')) {
      throw (settled[0] as PromiseRejectedResult).reason;
    }
    const orEmpty = <T,>(result: PromiseSettledResult<T[]>, recordType: string): T[] => {
      if (result.status === 'fulfilled') return result.value;
      warnInDev(`readDailyHealthHistory ${recordType}`, result.reason);
      return [];
    };
    const steps = orEmpty(settled[0], 'Steps');
    const active = orEmpty(settled[1], 'ActiveCaloriesBurned');
    const total = orEmpty(settled[2], 'TotalCaloriesBurned');

    const byDay = new Map<string, DailyHealthData>();
    const entry = (day: string): DailyHealthData => {
      const existing = byDay.get(day);
      if (existing) return existing;
      const created: DailyHealthData = { steps: null, activeKcal: null, totalKcal: null };
      byDay.set(day, created);
      return created;
    };

    for (const group of steps) {
      const value = positiveOrNull(group.result.COUNT_TOTAL);
      if (value !== null) entry(dayKeyFromBucketTime(group.startTime)).steps = value;
    }
    for (const group of active) {
      const value = positiveOrNull(group.result.ACTIVE_CALORIES_TOTAL?.inKilocalories);
      if (value !== null) entry(dayKeyFromBucketTime(group.startTime)).activeKcal = Math.round(value);
    }
    for (const group of total) {
      const value = positiveOrNull(group.result.ENERGY_TOTAL?.inKilocalories);
      if (value !== null) entry(dayKeyFromBucketTime(group.startTime)).totalKcal = Math.round(value);
    }

    return byDay;
  });
}

const HC_PACKAGE = 'com.google.android.apps.healthdata';

/** Ouvre la fiche Play Store de Health Connect (intent market://, repli navigateur). */
export async function openHealthConnectPlayStore(): Promise<void> {
  try {
    await Linking.openURL(`market://details?id=${HC_PACKAGE}`);
  } catch {
    try {
      await Linking.openURL(`https://play.google.com/store/apps/details?id=${HC_PACKAGE}`);
    } catch {
      // Aucun store ni navigateur disponible : rien de plus a faire.
    }
  }
}

/** Etat de la connexion, tel que l'ecran Parametres l'affiche. */
export interface HealthConnectDiagnostics {
  status: HealthConnectStatus;
  /** Toutes les permissions requises (pas + calories) sont accordees. */
  connected: boolean;
  steps: boolean;
  activeCalories: boolean;
  totalCalories: boolean;
  /** Lecture en arriere-plan : necessaire au rafraichissement du widget. */
  background: boolean;
  /** La permission d'arriere-plan est declaree dans ce build (sinon : ni affichee ni demandee). */
  backgroundSupported: boolean;
}

const NO_PERMISSION = {
  connected: false,
  steps: false,
  activeCalories: false,
  totalCalories: false,
  background: false,
} as const;

export async function getHealthConnectDiagnostics(): Promise<HealthConnectDiagnostics> {
  const status = await getHealthConnectStatus();
  if (status !== 'available') return { status, ...NO_PERMISSION, backgroundSupported: BACKGROUND_READ_DECLARED };
  const granted = await safeCall('getGrantedPermissions', async (hc) => {
    await ensureInitialized(hc);
    return hc.getGrantedPermissions() as Promise<HealthPermission[]>;
  });
  return {
    status,
    connected: hasAllReadPermissions(granted),
    steps: hasPermission(granted, { accessType: 'read', recordType: 'Steps' }),
    activeCalories: hasPermission(granted, { accessType: 'read', recordType: 'ActiveCaloriesBurned' }),
    totalCalories: hasPermission(granted, { accessType: 'read', recordType: 'TotalCaloriesBurned' }),
    background: BACKGROUND_READ_DECLARED && hasPermission(granted, BACKGROUND_PERMISSION),
    backgroundSupported: BACKGROUND_READ_DECLARED,
  };
}

/**
 * Demande la lecture en arriere-plan (feuille separee). Ne leve jamais :
 * renvoie true si elle est accordee a l'issue de la demande, false sans rien
 * demander tant que la permission n'est pas declaree (`BACKGROUND_READ_DECLARED`).
 */
export async function requestBackgroundReadPermission(): Promise<boolean> {
  // Permission absente du manifeste : la demander pourrait faire rejeter la
  // feuille Health Connect. On ne touche pas au module natif.
  if (!BACKGROUND_READ_DECLARED) return false;
  const granted = await safeCall('requestBackgroundReadPermission', async (hc) => {
    await ensureInitialized(hc);
    return hc.requestPermission([BACKGROUND_PERMISSION]) as Promise<HealthPermission[]>;
  });
  return hasPermission(granted, BACKGROUND_PERMISSION);
}

export type RevokeHealthResult =
  | { ok: true; requiresRestart: boolean }
  | { ok: false; error: string };

/**
 * Retire toutes les permissions accordees a l'app (bouton « Reinitialiser »).
 * Sur Android 14+, Health Connect n'applique le retrait qu'au prochain
 * redemarrage de l'app : `requiresRestart` le signale a l'ecran.
 */
export async function revokeHealthPermissions(): Promise<RevokeHealthResult> {
  const hc = loadModule();
  if (!hc) return { ok: false, error: 'Health Connect indisponible' };
  try {
    await ensureInitialized(hc);
    await hc.revokeAllPermissions();
    // Le client sera reinitialise a la prochaine demande.
    initializationPromise = null;
    return { ok: true, requiresRestart: Platform.OS === 'android' && Number(Platform.Version) >= 34 };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export type BackgroundStepsRead = { ok: true; steps: number } | { ok: false; reason: string };

/**
 * Pas du jour lus depuis la tache headless du widget. Contrairement a
 * `readStepsToday`, l'erreur n'est PAS avalee : c'est elle qui dit pourquoi le
 * widget ne se met pas a jour (permission d'arriere-plan absente, HC absent).
 */
export async function readStepsTodayInBackground(): Promise<BackgroundStepsRead> {
  const hc = loadModule();
  if (!hc) return { ok: false, reason: 'module' };
  try {
    if ((await getHealthConnectStatus()) !== 'available') return { ok: false, reason: 'unavailable' };
    await ensureInitialized(hc);
    return { ok: true, steps: await aggregateStepsToday(hc) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
