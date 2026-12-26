import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { useLanguageStore } from '../../store/languageStore';
import {
  configureNotifications,
  dismissRestOngoingNotification,
  presentRestOngoingNotification,
  scheduleRestEndNotification,
} from '../restTimerNotifications';

const now = new Date('2026-03-01T12:00:00.000Z');

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('restTimerNotifications – notification replacement', () => {
  it('uses a stable identifier so new notifications replace old ones', async () => {
    await configureNotifications();

    const futureDate = new Date(now.getTime() + 90_000);
    await scheduleRestEndNotification(futureDate);

    // Verify the first call used the stable identifier
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'rest-timer',
      })
    );

    // Schedule a second notification at a different time
    const laterDate = new Date(now.getTime() + 180_000);
    await scheduleRestEndNotification(laterDate);

    // Both calls use the same identifier → notification replacement
    const calls = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls;
    const identifiers = calls.map((call: unknown[]) => (call[0] as { identifier: string }).identifier);
    expect(identifiers).toEqual(['rest-timer', 'rest-timer']);
  });

  it('affiche l’heure de reprise une fois, tout de suite, sur un canal silencieux', async () => {
    const end = new Date(2026, 2, 1, 14, 32, 10);
    jest.setSystemTime(new Date(2026, 2, 1, 14, 31, 10));
    await presentRestOngoingNotification(end);

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    const [request] = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls[0];
    expect(request.content.title).toBe('Repos');
    expect(request.content.body).toBe('Reprise à 14:32:10');
    expect(request.content.sticky).toBe(true);
    // Pas de `type` ni de délai : une alarme à 1 s n'avait jamais le temps de partir.
    expect(request.trigger).toEqual({ channelId: 'rest-timer-ongoing-v1' });
  });

  it('porte le même identifiant que « Repos terminé », qui la remplace app tuée', async () => {
    const end = new Date(now.getTime() + 90_000);
    await presentRestOngoingNotification(end);
    await scheduleRestEndNotification(end);

    const calls = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls;
    expect(calls.map(([request]) => request.identifier)).toEqual(['rest-timer', 'rest-timer']);
  });

  it('retire l’heure de reprise mais laisse « Repos terminé »', async () => {
    const presented = (kind: string) => [
      { request: { identifier: 'rest-timer', content: { data: { kind } } } },
    ];
    const getPresented = Notifications.getPresentedNotificationsAsync as jest.Mock;

    getPresented.mockResolvedValueOnce(presented('rest-timer-end'));
    await dismissRestOngoingNotification();
    expect(Notifications.dismissNotificationAsync).not.toHaveBeenCalled();

    getPresented.mockResolvedValueOnce(presented('rest-timer-ongoing'));
    await dismissRestOngoingNotification();
    expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith('rest-timer');
  });

  it('suit la langue choisie', async () => {
    useLanguageStore.setState({ language: 'de' });
    await scheduleRestEndNotification(new Date(now.getTime() + 90_000));
    useLanguageStore.setState({ language: 'fr' });
    const [request] = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls[0];
    expect(request.content.title).toBe('Pause vorbei');
  });
});
