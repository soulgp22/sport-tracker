import { useMemo } from 'react';
import { storedDayKey } from '../lib/dateKeys';
import { useSessionStore } from '../store/sessionStore';
import { getCatalogExerciseName } from '../store/exerciseCatalogStore';
import { useLanguageStore } from '../store/languageStore';

export interface DataPoint {
  date: string;    // ISO date string (YYYY-MM-DD)
  label: string;   // display label (DD/MM)
  value: number;
}

export interface ProgressData {
  maxWeightPoints: DataPoint[];
  volumePoints: DataPoint[];
}

function toLabel(isoDate: string) {
  const d = new Date(isoDate);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function useProgressData(exerciseId: string): ProgressData {
  const allSessions = useSessionStore((s) => s.sessions);

  return useMemo(() => {
    const sessions = allSessions.filter((session) =>
      session.exercises.some((exercise) => exercise.exerciseId === exerciseId)
    );

    // Sort chronologically
    const sorted = [...sessions].sort((a, b) => a.date.localeCompare(b.date));

    const maxWeightPoints: DataPoint[] = [];
    const volumePoints: DataPoint[] = [];

    for (const session of sorted) {
      // Un meme exercice peut figurer deux fois (remplacement en cours de seance).
      const completedSets = session.exercises
        .filter((exercise) => exercise.exerciseId === exerciseId)
        .flatMap((exercise) => exercise.sets)
        .filter((set) => set.completed);
      if (completedSets.length === 0) continue;

      const dayKey = storedDayKey(session.date);
      const label = toLabel(session.date);

      const maxWeight = Math.max(...completedSets.map((s) => s.actualWeight));
      const volume = completedSets.reduce((sum, s) => sum + s.actualReps * s.actualWeight, 0);

      maxWeightPoints.push({ date: dayKey, label, value: maxWeight });
      volumePoints.push({ date: dayKey, label, value: volume });
    }

    return { maxWeightPoints, volumePoints };
  }, [allSessions, exerciseId]);
}

export function useExercisesWithHistory() {
  const sessions = useSessionStore((s) => s.sessions);
  const language = useLanguageStore((s) => s.language);

  return useMemo(() => {
    const map = new Map<string, { id: string; name: string; sessionCount: number }>();
    for (const session of sessions) {
      const counted = new Set<string>();
      for (const ex of session.exercises) {
        // Prevu mais jamais fait : le proposer ouvrirait un graphique vide.
        if (counted.has(ex.exerciseId) || !ex.sets.some((set) => set.completed)) continue;
        counted.add(ex.exerciseId);
        const existing = map.get(ex.exerciseId);
        if (existing) {
          existing.sessionCount += 1;
        } else {
          map.set(ex.exerciseId, {
            id: ex.exerciseId,
            name: getCatalogExerciseName(ex.exerciseId, ex.exerciseName, language),
            sessionCount: 1,
          });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.sessionCount - a.sessionCount);
  }, [language, sessions]);
}
