import { act, renderHook } from '@testing-library/react-native';
import { useProgressData, useExercisesWithHistory } from '../useProgressData';
import { useSessionStore } from '../../store/sessionStore';
import type { LoggedSet, Session } from '../../types';

function makeSet(weight: number, completed = true): LoggedSet {
  return {
    targetReps: 10,
    targetWeight: weight,
    targetRestSeconds: 90,
    actualReps: 10,
    actualWeight: weight,
    completed,
  };
}

function addSession(session: Session) {
  useSessionStore.getState().addSession(session);
}

beforeEach(() => {
  useSessionStore.setState({ sessions: [] });
});

describe('useProgressData', () => {
  it('returns empty arrays when no sessions exist', async () => {
    const { result } = renderHook(() => useProgressData('ex1'));
    expect(result.current.maxWeightPoints).toEqual([]);
    expect(result.current.volumePoints).toEqual([]);
  });

  it('computes max weight and volume from completed sets', async () => {
    addSession({
      id: 's1', date: '2026-06-10T10:00:00.000Z', durationSeconds: 1800,
      exercises: [{
        exerciseId: 'ex1', exerciseName: 'Bench Press',
        sets: [
          { targetReps: 10, targetWeight: 60, targetRestSeconds: 90, actualReps: 10, actualWeight: 60, completed: true, completedAt: '2026-06-10T10:00:00.000Z' },
          { targetReps: 8, targetWeight: 65, targetRestSeconds: 90, actualReps: 8, actualWeight: 65, completed: true, completedAt: '2026-06-10T10:00:00.000Z' },
        ],
      }],
    });

    const { result } = renderHook(() => useProgressData('ex1'));
    expect(result.current.maxWeightPoints).toHaveLength(1);
    expect(result.current.maxWeightPoints[0].value).toBe(65);
    expect(result.current.volumePoints[0].value).toBe(10 * 60 + 8 * 65);
  });

  it('ignores uncompleted sets', async () => {
    addSession({
      id: 's1', date: '2026-06-10T10:00:00.000Z', durationSeconds: 1800,
      exercises: [{
        exerciseId: 'ex1', exerciseName: 'Bench Press',
        sets: [
          { targetReps: 10, targetWeight: 60, targetRestSeconds: 90, actualReps: 10, actualWeight: 60, completed: false },
        ],
      }],
    });

    const { result } = renderHook(() => useProgressData('ex1'));
    expect(result.current.maxWeightPoints).toEqual([]);
    expect(result.current.volumePoints).toEqual([]);
  });

  it('sorts chronologically', async () => {
    addSession({
      id: 's2', date: '2026-06-20T10:00:00.000Z', durationSeconds: 1800,
      exercises: [{
        exerciseId: 'ex1', exerciseName: 'Bench Press',
        sets: [{ targetReps: 5, targetWeight: 80, targetRestSeconds: 90, actualReps: 5, actualWeight: 80, completed: true, completedAt: '2026-06-20T10:00:00.000Z' }],
      }],
    });
    addSession({
      id: 's1', date: '2026-06-10T10:00:00.000Z', durationSeconds: 1800,
      exercises: [{
        exerciseId: 'ex1', exerciseName: 'Bench Press',
        sets: [{ targetReps: 10, targetWeight: 60, targetRestSeconds: 90, actualReps: 10, actualWeight: 60, completed: true, completedAt: '2026-06-10T10:00:00.000Z' }],
      }],
    });

    const { result } = renderHook(() => useProgressData('ex1'));
    expect(result.current.maxWeightPoints[0].value).toBe(60);
    expect(result.current.maxWeightPoints[1].value).toBe(80);
  });
});

describe('useProgressData, donnees vivantes', () => {
  it('affiche une seance ajoutee pendant que l’ecran est ouvert', () => {
    const { result } = renderHook(() => useProgressData('ex1'));
    expect(result.current.maxWeightPoints).toEqual([]);

    act(() => {
      addSession({
        id: 's1', date: '2026-06-10T10:00:00.000Z', durationSeconds: 1800,
        exercises: [{ exerciseId: 'ex1', exerciseName: 'Bench Press', sets: [makeSet(60)] }],
      });
    });

    expect(result.current.maxWeightPoints.map((point) => point.value)).toEqual([60]);
  });

  it('date une seance de 0 h 30 au jour local, pas a la veille', () => {
    addSession({
      id: 's1', date: new Date(2026, 5, 10, 0, 30).toISOString(), durationSeconds: 1800,
      exercises: [{ exerciseId: 'ex1', exerciseName: 'Bench Press', sets: [makeSet(60)] }],
    });

    const { result } = renderHook(() => useProgressData('ex1'));
    expect(result.current.maxWeightPoints[0].date).toBe('2026-06-10');
  });
});

describe('useExercisesWithHistory', () => {
  it('returns empty when no sessions', async () => {
    const { result } = renderHook(() => useExercisesWithHistory());
    expect(result.current).toEqual([]);
  });

  it('aggregates exercises across sessions', async () => {
    addSession({
      id: 's1', date: '2026-06-10T10:00:00.000Z', durationSeconds: 1800,
      exercises: [
        { exerciseId: 'ex1', exerciseName: 'Bench Press', sets: [makeSet(60)] },
        { exerciseId: 'ex2', exerciseName: 'OHP', sets: [makeSet(40)] },
      ],
    });
    addSession({
      id: 's2', date: '2026-06-12T10:00:00.000Z', durationSeconds: 1800,
      exercises: [
        { exerciseId: 'ex1', exerciseName: 'Bench Press', sets: [makeSet(62.5)] },
      ],
    });

    const { result } = renderHook(() => useExercisesWithHistory());
    expect(result.current).toHaveLength(2);
    expect(result.current[0].name).toBe('Bench Press');
    expect(result.current[0].sessionCount).toBe(2);
    expect(result.current[1].sessionCount).toBe(1);
  });

  it('ne propose pas un exercice prevu mais jamais fait', () => {
    addSession({
      id: 's1', date: '2026-06-10T10:00:00.000Z', durationSeconds: 1800,
      exercises: [
        { exerciseId: 'ex1', exerciseName: 'Bench Press', sets: [makeSet(60)] },
        { exerciseId: 'ex2', exerciseName: 'OHP', sets: [makeSet(40, false)] },
      ],
    });

    const { result } = renderHook(() => useExercisesWithHistory());
    expect(result.current.map((exercise) => exercise.id)).toEqual(['ex1']);
  });

  it('compte une seule seance quand l’exercice y figure deux fois', () => {
    addSession({
      id: 's1', date: '2026-06-10T10:00:00.000Z', durationSeconds: 1800,
      exercises: [
        { exerciseId: 'ex1', exerciseName: 'Bench Press', sets: [makeSet(60)] },
        { exerciseId: 'ex1', exerciseName: 'Bench Press', sets: [makeSet(70)] },
      ],
    });

    const { result } = renderHook(() => useExercisesWithHistory());
    expect(result.current[0].sessionCount).toBe(1);
    const points = renderHook(() => useProgressData('ex1')).result.current;
    expect(points.maxWeightPoints.map((point) => point.value)).toEqual([70]);
    expect(points.volumePoints.map((point) => point.value)).toEqual([1300]);
  });
});
