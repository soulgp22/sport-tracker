import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { useTodayKey } from '../useTodayKey';

describe('useTodayKey', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('change de jour à minuit, écran resté ouvert', () => {
    jest.useFakeTimers({ now: new Date(2026, 7, 14, 23, 59, 0) });
    const { result } = renderHook(() => useTodayKey());
    expect(result.current).toBe('2026-08-14');

    act(() => {
      jest.advanceTimersByTime(62_000);
    });
    expect(result.current).toBe('2026-08-15');

    act(() => {
      jest.advanceTimersByTime(24 * 3_600_000);
    });
    expect(result.current).toBe('2026-08-16');
  });

  it('relit le jour au retour au premier plan', () => {
    jest.useFakeTimers({ now: new Date(2026, 7, 14, 12, 0) });
    let onAppState: (state: 'active') => void = () => undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      onAppState = listener as typeof onAppState;
      return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
    });
    const { result } = renderHook(() => useTodayKey());

    // Android suspend les minuteurs en arrière-plan : seule l'horloge a avancé.
    jest.setSystemTime(new Date(2026, 7, 16, 8, 0));
    act(() => onAppState('active'));
    expect(result.current).toBe('2026-08-16');
  });
});
