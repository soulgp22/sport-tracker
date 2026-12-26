import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { asyncStorageAdapter } from '../storage/storageAdapter';
import type { ActiveSession, Program, ProgramDay, Session, SessionExercise } from '../types';
import { getCatalogExerciseName } from './exerciseCatalogStore';
import { useSessionStore } from './sessionStore';

const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

const buildSessionFromActive = (active: ActiveSession): Session => ({
  id: active.id,
  programId: active.programId,
  programDayId: active.programDayId,
  programName: active.programName,
  dayName: active.dayName,
  date: active.startedAt,
  durationSeconds: Math.round((Date.now() - new Date(active.startedAt).getTime()) / 1000),
  exercises: active.exercises,
});

export const getLastLoggedWeight = (exerciseId: string, setIndex: number): number | null => {
  // Series FAITES seulement : une seance ecourtee garde aussi ses series prevues,
  // et leur charge jamais soulevee (souvent 0) etait reproposee a chaque fois.
  for (const session of useSessionStore.getState().getSessionsForExercise(exerciseId)) {
    const sets = session.exercises
      .filter((exercise) => exercise.exerciseId === exerciseId)
      .flatMap((exercise) => exercise.sets);
    const sameSet = sets[setIndex];
    const proposedSet = sameSet?.completed ? sameSet : sets.filter((set) => set.completed).at(-1);
    if (typeof proposedSet?.actualWeight === 'number') return proposedSet.actualWeight;
  }
  return null;
};

export const getRemainingRestSeconds = (active: ActiveSession | null): number => {
  if (!active?.restTimerActive || !active.restEndsAt) {
    return 0;
  }

  return Math.max(0, Math.round((new Date(active.restEndsAt).getTime() - Date.now()) / 1000));
};

/** Repos applique quand le programme n'en precise pas de valide. */
const DEFAULT_REST_SECONDS = 90;

/** Une journee se demarre si au moins un de ses exercices contient une serie. */
export const hasStartableExercise = (day: { exercises: { sets: unknown[] }[] }): boolean =>
  day.exercises.some((exercise) => exercise.sets.length > 0);

/**
 * Prochaine serie a faire apres celle-ci. L'ordre de la seance est libre : on
 * finit d'abord l'exercice en cours (series suivantes, puis sautees), puis les
 * exercices suivants, puis ceux restes en arriere. `null` : tout est fait.
 */
function findNextPendingSet(
  exercises: SessionExercise[],
  exerciseIndex: number,
  setIndex: number
): { exerciseIndex: number; setIndex: number } | null {
  const firstPending = (index: number, from = 0) =>
    exercises[index].sets.findIndex((set, position) => position >= from && !set.completed);

  const later = firstPending(exerciseIndex, setIndex + 1);
  if (later >= 0) return { exerciseIndex, setIndex: later };

  for (let offset = 0; offset < exercises.length; offset += 1) {
    const index = (exerciseIndex + offset) % exercises.length;
    const pending = firstPending(index);
    if (pending >= 0) return { exerciseIndex: index, setIndex: pending };
  }
  return null;
}

/**
 * Repos a lancer apres avoir valide cette serie, en secondes. 0 = aucun :
 * - la serie etait deja faite : c'est une correction, pas un nouvel effort ;
 * - c'etait la derniere de la seance ;
 * - le programme demande 0 s (superset), valeur que `|| 90` ignorait.
 */
export function getRestAfterSet(
  active: ActiveSession,
  exerciseIndex: number,
  setIndex: number
): number {
  const current = active.exercises[exerciseIndex]?.sets[setIndex];
  if (!current || current.completed) return 0;

  const othersPending = active.exercises.some((exercise, ei) =>
    exercise.sets.some((set, si) => !set.completed && !(ei === exerciseIndex && si === setIndex))
  );
  if (!othersPending) return 0;

  const rest = current.targetRestSeconds;
  return Number.isFinite(rest) && rest >= 0 ? rest : DEFAULT_REST_SECONDS;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Seance relue du stockage, ou `null` si elle n'a pas la forme attendue. Ne leve
 * jamais : une exception dans `merge` laisserait le store non hydrate.
 */
function readPersistedSession(value: unknown): ActiveSession | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.startedAt !== 'string' ||
    typeof value.currentExerciseIndex !== 'number' ||
    typeof value.currentSetIndex !== 'number' ||
    !Array.isArray(value.exercises) ||
    !value.exercises.every((exercise) => isRecord(exercise) && Array.isArray(exercise.sets))
  ) {
    return null;
  }
  return value as unknown as ActiveSession;
}

interface ActiveSessionState {
  active: ActiveSession | null;

  /** Renvoie false, sans rien creer, si la journee ne contient aucune serie. */
  startSession: (program: Program, day: ProgramDay) => boolean;
  setActivePointer: (exerciseIndex: number, setIndex: number) => void;
  logSet: (exerciseIndex: number, setIndex: number, actualReps: number, actualWeight: number) => void;
  swapExercise: (exerciseIndex: number, newExerciseId: string) => void;
  setRestTimer: (seconds: number) => void;
  addRestSeconds: (delta: number) => void;
  skipRest: () => void;
  clearRestTimer: () => void;
  syncRestTimer: () => void;
  minimizeRestTimer: () => void;
  restoreRestTimer: () => void;
  /** Renvoie null, sans rien enregistrer, si aucune serie n'a ete validee. */
  finishSession: () => Session | null;
  cancelSession: () => void;
}

/**
 * Seance en cours. ENREGISTREE sur le telephone : Android tue les apps en
 * arriere-plan pendant un repos, et la seance disparaissait avec son plan, ne
 * laissant que les series deja validees dans l'historique.
 */
export const useActiveSessionStore = create<ActiveSessionState>()(
  persist(
    (set, get) => ({
      active: null,

      startSession: (program, day) => {
        if (!hasStartableExercise(day)) return false;

        // Un exercice sans serie n'a rien a valider : la seance le passe.
        const startable = day.exercises.filter((ex) => ex.sets.length > 0);
        const exercises: SessionExercise[] = startable.map((ex) => ({
          exerciseId: ex.exerciseId,
          exerciseName: getCatalogExerciseName(ex.exerciseId, ex.exerciseName),
          alternativeExerciseIds: ex.alternativeExerciseIds ? [...ex.alternativeExerciseIds] : undefined,
          sets: ex.sets.map((s, setIndex) => {
            const proposedWeight = getLastLoggedWeight(ex.exerciseId, setIndex) ?? s.weight;

            return {
              targetReps: s.reps,
              targetWeight: proposedWeight,
              targetRestSeconds: s.restSeconds,
              actualReps: s.reps,
              actualWeight: proposedWeight,
              completed: false,
            };
          }),
        }));

        set({
          active: {
            id: uid(),
            programId: program.id,
            programDayId: day.id,
            programName: program.name,
            dayName: day.name,
            equipmentProfileId: program.equipmentProfileId,
            startedAt: new Date().toISOString(),
            currentExerciseIndex: 0,
            currentSetIndex: 0,
            exercises,
            restTimerActive: false,
            restEndsAt: null,
            restTimerMinimized: false,
          },
        });
        return true;
      },

      setActivePointer: (exerciseIndex, setIndex) => {
        set((s) => {
          if (!s.active) return s;
          const ex = s.active.exercises[exerciseIndex];
          if (!ex) return s;
          const si = Math.max(0, Math.min(setIndex, ex.sets.length - 1));
          return { active: { ...s.active, currentExerciseIndex: exerciseIndex, currentSetIndex: si } };
        });
      },

      logSet: (exerciseIndex, setIndex, actualReps, actualWeight) => {
        const { active } = get();
        if (!active) return;

        const exercises = active.exercises.map((ex, ei) =>
          ei !== exerciseIndex
            ? ex
            : {
                ...ex,
                sets: ex.sets.map((s, si) =>
                  si !== setIndex
                    ? s
                    : {
                        ...s,
                        actualReps,
                        actualWeight,
                        completed: true,
                        // Corriger une serie ne change pas l'heure ou elle a ete faite.
                        completedAt: (s.completed && s.completedAt) || new Date().toISOString(),
                      }
                ),
              }
        );

        // Tout est fait : le pointeur reste sur la serie qui vient d'etre validee.
        const next = findNextPendingSet(exercises, exerciseIndex, setIndex) ?? {
          exerciseIndex,
          setIndex,
        };

        set({
          active: {
            ...active,
            exercises,
            currentExerciseIndex: next.exerciseIndex,
            currentSetIndex: next.setIndex,
          },
        });

        const updatedActive = get().active;
        if (updatedActive) {
          useSessionStore.getState().upsertSession(buildSessionFromActive(updatedActive));
        }
      },

      swapExercise: (exerciseIndex, newExerciseId) => {
        set((s) => {
          if (!s.active) return s;
          const current = s.active.exercises[exerciseIndex];
          if (!current) return s;

          const done = current.sets.filter((loggedSet) => loggedSet.completed);
          const pending = current.sets.filter((loggedSet) => !loggedSet.completed);
          // Rien a remplacer : toutes les series ont ete faites sur cet exercice.
          if (pending.length === 0) return s;

          const replacement: SessionExercise = {
            ...current,
            exerciseId: newExerciseId,
            exerciseName: getCatalogExerciseName(newExerciseId, current.exerciseName),
            alternativeExerciseIds: current.alternativeExerciseIds
              ? [...current.alternativeExerciseIds]
              : undefined,
            sets: pending.map((loggedSet, setIndex) => {
              const proposedWeight = getLastLoggedWeight(newExerciseId, setIndex) ?? loggedSet.actualWeight;
              return { ...loggedSet, targetWeight: proposedWeight, actualWeight: proposedWeight };
            }),
          };

          // Des series ont deja ete faites sur l'ancien exercice : elles y RESTENT,
          // et le nouveau devient une entree a part. Tout renommer attribuait au
          // nouvel exercice des charges qu'il n'a jamais portees, donc de faux
          // records.
          const split = done.length > 0;
          const exercises = s.active.exercises.flatMap((exercise, index) => {
            if (index !== exerciseIndex) return [exercise];
            return split ? [{ ...current, sets: done }, replacement] : [replacement];
          });

          const { currentExerciseIndex, currentSetIndex } = s.active;
          let pointer = { currentExerciseIndex, currentSetIndex };
          if (split && currentExerciseIndex === exerciseIndex) {
            pointer = { currentExerciseIndex: exerciseIndex + 1, currentSetIndex: 0 };
          } else if (split && currentExerciseIndex > exerciseIndex) {
            pointer = { currentExerciseIndex: currentExerciseIndex + 1, currentSetIndex };
          }

          return { active: { ...s.active, ...pointer, exercises } };
        });
      },

      setRestTimer: (seconds) => {
        set((s) =>
          s.active
            ? {
                active: {
                  ...s.active,
                  restTimerActive: true,
                  restEndsAt: new Date(Date.now() + seconds * 1000).toISOString(),
                },
              }
            : s
        );
      },

      addRestSeconds: (delta) => {
        set((s) => {
          if (!s.active?.restTimerActive || !s.active.restEndsAt) return s;

          const adjustedEndTime = new Date(s.active.restEndsAt).getTime() + delta * 1000;
          if (!Number.isFinite(adjustedEndTime) || adjustedEndTime <= Date.now()) {
            return {
              active: {
                ...s.active,
                restTimerActive: false,
                restEndsAt: null,
              },
            };
          }

          return {
            active: {
              ...s.active,
              restEndsAt: new Date(adjustedEndTime).toISOString(),
            },
          };
        });
      },

      skipRest: () => {
        get().clearRestTimer();
      },

      clearRestTimer: () => {
        set((s) =>
          s.active ? { active: { ...s.active, restTimerActive: false, restEndsAt: null, restTimerMinimized: false } } : s
        );
      },

      minimizeRestTimer: () => {
        set((s) =>
          s.active ? { active: { ...s.active, restTimerMinimized: true } } : s
        );
      },

      restoreRestTimer: () => {
        set((s) =>
          s.active ? { active: { ...s.active, restTimerMinimized: false } } : s
        );
      },

      syncRestTimer: () => {
        set((s) => {
          if (!s.active?.restTimerActive || !s.active.restEndsAt) return s;

          if (Date.now() < new Date(s.active.restEndsAt).getTime()) {
            return s;
          }

          return {
            active: {
              ...s.active,
              restTimerActive: false,
              restEndsAt: null,
            },
          };
        });
      },

      finishSession: () => {
        const { active } = get();
        if (!active) return null;

        const hasCompletedSet = active.exercises.some((exercise) =>
          exercise.sets.some((s) => s.completed)
        );
        if (!hasCompletedSet) {
          // Seance ouverte puis fermee : la compter gonflerait l'objectif de la
          // semaine et l'historique avec un entrainement qui n'a pas eu lieu.
          set({ active: null });
          return null;
        }

        const session = buildSessionFromActive(active);

        useSessionStore.getState().upsertSession(session);
        set({ active: null });
        return session;
      },

      cancelSession: () => {
        const { active } = get();
        if (active) {
          useSessionStore.getState().deleteSession(active.id);
        }

        set({ active: null });
      },
    }),
    {
      name: 'active-session-store-v1',
      storage: createJSONStorage(() => asyncStorageAdapter),
      partialize: (state) => ({ active: state.active }),
      merge: (persisted, current) => ({
        ...current,
        active: readPersistedSession(isRecord(persisted) ? persisted.active : null),
      }),
    }
  )
);
