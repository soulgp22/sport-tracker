import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { translateNow } from '../i18n/translateNow';

/**
 * Channel versioning strategy:
 * Android notification channels cannot be updated after creation.
 * To apply a new vibration pattern or importance level, we bump the
 * channel identifier so the OS creates a fresh channel.
 */
const REST_TIMER_CHANNEL_ID = 'rest-timer-v3';
const REST_TIMER_NOTIFICATION_KIND = 'rest-timer-end';

/** Canal silencieux : l'heure de reprise informe, elle ne doit ni sonner ni vibrer. */
const REST_ONGOING_CHANNEL_ID = 'rest-timer-ongoing-v1';
const REST_ONGOING_NOTIFICATION_KIND = 'rest-timer-ongoing';

/**
 * UN SEUL identifiant pour « Repos, reprise a 14:32:10 » et « Repos termine ».
 *
 * Android remplace une notification affichee par une autre de meme identifiant :
 * l'alarme de fin efface donc l'heure de reprise d'elle-meme, meme si l'app a ete
 * tuee entre-temps.
 */
const REST_TIMER_ID = 'rest-timer';

/**
 * Stronger vibration pattern (ms): 0 initial pause, 600ms vibrate,
 * 300ms pause, 600ms vibrate. The longer duration provides a more
 * noticeable haptic effect than the default system vibration.
 */
const STRONG_VIBRATION_PATTERN = [0, 600, 300, 600];

let scheduledRestEndNotificationId: string | null = null;
let notificationOperation: Promise<void> = Promise.resolve();
let handlerConfigured = false;

/** Construit a l'envoi, pour suivre la langue choisie. */
function buildRestEndContent(): Notifications.NotificationContentInput {
  return {
    title: translateNow('restNotification.endTitle'),
    body: translateNow('restNotification.endBody'),
    sound: 'default',
    priority: 'max',
    interruptionLevel: 'timeSensitive',
    vibrate: STRONG_VIBRATION_PATTERN,
    data: { kind: REST_TIMER_NOTIFICATION_KIND },
  };
}

export async function configureNotifications(): Promise<void> {
  if (!handlerConfigured) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    handlerConfigured = true;
  }

  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync(REST_TIMER_CHANNEL_ID, {
        name: translateNow('restNotification.endChannel'),
        description: translateNow('restNotification.endChannelHint'),
        importance: Notifications.AndroidImportance.MAX,
        // Pas de clé `sound` : le canal utilise le son système par défaut.
        // Passer 'default' déclenchait "Custom sound 'default' not found"
        // (expo-notifications cherche alors res/raw/default, inexistant).
        enableVibrate: true,
        vibrationPattern: STRONG_VIBRATION_PATTERN,
        enableLights: true,
        lightColor: '#1677FF',
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        showBadge: false,
      });
      await Notifications.setNotificationChannelAsync(REST_ONGOING_CHANNEL_ID, {
        name: translateNow('restNotification.ongoingChannel'),
        importance: Notifications.AndroidImportance.LOW,
        enableVibrate: false,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        showBadge: false,
      });
    } catch {
      // Notification setup should never block the rest timer itself.
    }
  }
}

export async function requestNotificationPermission(): Promise<boolean> {
  try {
    await configureNotifications();
    const existingPermissions = await Notifications.getPermissionsAsync();
    const existingPermissionGranted =
      existingPermissions.granted ||
      existingPermissions.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

    if (existingPermissionGranted) {
      return true;
    }

    const requestedPermissions = await Notifications.requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowSound: true,
        allowBadge: false,
      },
    });

    return (
      requestedPermissions.granted ||
      requestedPermissions.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
    );
  } catch {
    return false;
  }
}

function runNotificationOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = notificationOperation.then(operation, operation);
  notificationOperation = result.then(() => undefined, () => undefined);
  return result;
}

async function cancelRestEndNotificationInternal(notificationId?: string | null): Promise<void> {
  const notificationIds = new Set<string>();
  if (notificationId) {
    notificationIds.add(notificationId);
    if (scheduledRestEndNotificationId === notificationId) {
      scheduledRestEndNotificationId = null;
    }
  } else {
    if (scheduledRestEndNotificationId) notificationIds.add(scheduledRestEndNotificationId);

    try {
      const scheduledNotifications = await Notifications.getAllScheduledNotificationsAsync();
      for (const request of scheduledNotifications) {
        if (request.content.data?.kind === REST_TIMER_NOTIFICATION_KIND) {
          notificationIds.add(request.identifier);
        }
      }
    } catch {
      // The known in-memory identifier is still cancelled below when available.
    }

    scheduledRestEndNotificationId = null;
  }

  await Promise.all(
    [...notificationIds].map(async (id) => {
      try {
        await Notifications.cancelScheduledNotificationAsync(id);
      } catch {
        // The notification may already have fired or been removed by the OS.
      }
    })
  );
}

export function scheduleRestEndNotification(fireDate: Date): Promise<string | null> {
  return runNotificationOperation(async () => {
    await configureNotifications();
    await cancelRestEndNotificationInternal();

    if (!Number.isFinite(fireDate.getTime()) || fireDate.getTime() <= Date.now()) {
      return null;
    }

    const dateTrigger: Notifications.DateTriggerInput = {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: fireDate,
      channelId: REST_TIMER_CHANNEL_ID,
    };

    try {
      const nextTriggerDate = await Notifications.getNextTriggerDateAsync(dateTrigger);
      if (nextTriggerDate === null) throw new Error('Invalid notification trigger');

      scheduledRestEndNotificationId = await Notifications.scheduleNotificationAsync({
        identifier: REST_TIMER_ID,
        content: buildRestEndContent(),
        trigger: dateTrigger,
      });
      return scheduledRestEndNotificationId;
    } catch {
      const remainingSeconds = Math.max(1, Math.ceil((fireDate.getTime() - Date.now()) / 1000));

      try {
        scheduledRestEndNotificationId = await Notifications.scheduleNotificationAsync({
          identifier: REST_TIMER_ID,
          content: buildRestEndContent(),
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
            seconds: remainingSeconds,
            repeats: false,
            channelId: REST_TIMER_CHANNEL_ID,
          },
        });
        return scheduledRestEndNotificationId;
      } catch {
        scheduledRestEndNotificationId = null;
        return null;
      }
    }
  });
}

export function cancelRestEndNotification(notificationId?: string | null): Promise<void> {
  return runNotificationOperation(() => cancelRestEndNotificationInternal(notificationId));
}

/** « 14:32:10 » : l'heure de reprise, dans le format 24 h commun aux 4 langues. */
function formatClock(date: Date): string {
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

/**
 * Affiche l'heure de reprise dans la barre de notifications, UNE seule fois.
 *
 * Avant, un compte a rebours etait reprogramme chaque seconde : app ouverte,
 * l'alarme a 1 s etait toujours annulee avant de partir ; app en arriere-plan,
 * les minuteurs JavaScript sont suspendus et le dernier chiffre restait fige,
 * avec la vibration du canal prioritaire. Une heure fixe reste juste quoi qu'il
 * arrive a l'app. Ecarte : un compte a rebours natif (Chronometer), qui demande
 * un module Android maison.
 */
export function presentRestOngoingNotification(endDate: Date): Promise<void> {
  return runNotificationOperation(async () => {
    if (!Number.isFinite(endDate.getTime()) || endDate.getTime() <= Date.now()) return;
    await configureNotifications();
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: REST_TIMER_ID,
        content: {
          title: translateNow('restNotification.ongoingTitle'),
          body: translateNow('restNotification.ongoingBody', { time: formatClock(endDate) }),
          sound: false,
          sticky: true,
          data: { kind: REST_ONGOING_NOTIFICATION_KIND },
        },
        // Sans horaire : affichage immediat, sur le canal silencieux.
        trigger: { channelId: REST_ONGOING_CHANNEL_ID },
      });
    } catch {
      // Une notification absente ne doit jamais bloquer le minuteur.
    }
  });
}

/**
 * Retire l'heure de reprise. Laisse en place « Repos termine », qui porte le meme
 * identifiant et que l'utilisateur n'a peut-etre pas encore vu.
 */
export function dismissRestOngoingNotification(): Promise<void> {
  return runNotificationOperation(async () => {
    try {
      const presented = await Notifications.getPresentedNotificationsAsync();
      const isOngoing = presented.some(
        ({ request }) =>
          request.identifier === REST_TIMER_ID &&
          request.content.data?.kind === REST_ONGOING_NOTIFICATION_KIND
      );
      if (isOngoing) await Notifications.dismissNotificationAsync(REST_TIMER_ID);
    } catch {
      // Rien a retirer, ou lecture refusee : sans consequence.
    }
  });
}
