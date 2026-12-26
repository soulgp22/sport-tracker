import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { asyncStorageAdapter } from '../storage/storageAdapter';
import { translateNow } from '../i18n/translateNow';
import { assertImportTextSize } from '../lib/importLimits';
import { parseDecimalInput } from '../lib/parseNumberInput';
import type {
  Program,
  Exercise,
  ProgramDay,
  ProgramExercise,
  ProgramSet,
  ImportResult,
} from '../types';
import {
  findCatalogExerciseByName,
  getCatalogExercise,
  getCatalogExerciseName,
} from './exerciseCatalogStore';
import {
  getEquipmentProfile,
  migrateGymProfileId,
} from '../constants/equipmentProfiles';
import {
  analyzeProgramCompatibility,
  getRelatedExerciseIds,
} from '../lib/exerciseRelations';
import type { EquipmentProfileId } from '../types/equipment';

const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

/*
 * Le fichier importe peut venir d'une IA ou d'un autre utilisateur : RIEN n'y est
 * suppose. Il est lu comme `unknown`, champ par champ. Le typer d'avance laissait
 * passer un `null` (l'import plantait) ou « dix » repetitions (enregistre tel
 * quel dans le programme).
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function readTexts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

const DEFAULT_IMPORTED_SET: ProgramSet = { reps: 10, weight: 0, restSeconds: 90 };

/** Series du fichier. `invalid` : une valeur presente etait illisible, remplacee par le defaut. */
function readImportedSets(value: unknown): { sets: ProgramSet[]; invalid: boolean } {
  let invalid = false;
  const readNumber = (raw: unknown, fallback: number) => {
    if (raw === undefined || raw === null) return fallback;
    const parsed = typeof raw === 'string' ? parseDecimalInput(raw) : raw;
    if (typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0) return parsed;
    invalid = true;
    return fallback;
  };
  const sets = readRecords(value).map((raw) => ({
    reps: Math.round(readNumber(raw.reps, DEFAULT_IMPORTED_SET.reps)),
    weight: readNumber(raw.weight, DEFAULT_IMPORTED_SET.weight),
    restSeconds: Math.round(readNumber(raw.restSeconds, DEFAULT_IMPORTED_SET.restSeconds)),
  }));
  return { sets, invalid };
}

function parseAndValidateImport(jsonString: string): unknown[] | string {
  let parsed: unknown;
  try {
    assertImportTextSize(jsonString);
    parsed = JSON.parse(jsonString);
  } catch {
    return translateNow('import.invalidJson');
  }

  if (!parsed || typeof parsed !== 'object') {
    return translateNow('import.invalidFormat');
  }

  if (Array.isArray(parsed)) {
    return parsed;
  }

  const root = parsed as Record<string, unknown>;
  if (!root.version || typeof root.version !== 'number') {
    return translateNow('import.missingVersion');
  }
  if (root.version > 1) {
    return translateNow('import.unsupportedVersion', { version: root.version });
  }

  const programs = root.programs;
  if (!Array.isArray(programs) || programs.length === 0) {
    return translateNow('import.noPrograms');
  }

  return programs;
}

function emptyImportResult(errors: string[] = []): ImportResult {
  return {
    importedPrograms: 0,
    importedExercises: 0,
    unknownExercises: [],
    skipped: 0,
    errors,
  };
}

interface ProgramState {
  programs: Program[];
  exercises: Exercise[];

  addProgram: (name: string) => Program;
  updateProgram: (
    id: string,
    patch: Partial<Pick<Program, 'name' | 'days' | 'equipmentProfileId'>>
  ) => void;
  duplicateProgramForEquipment: (id: string, equipmentProfileId: EquipmentProfileId) => Program | null;
  deleteProgram: (id: string) => void;

  addDay: (programId: string, name: string) => ProgramDay;
  updateDay: (programId: string, dayId: string, patch: Partial<Pick<ProgramDay, 'name' | 'exercises'>>) => void;
  deleteDay: (programId: string, dayId: string) => void;

  addExerciseToDay: (programId: string, dayId: string, exercise: Omit<ProgramExercise, 'id' | 'order'>) => void;
  updateExerciseInDay: (programId: string, dayId: string, exerciseId: string, patch: Partial<ProgramExercise>) => void;
  deleteExerciseFromDay: (programId: string, dayId: string, exerciseId: string) => void;

  addExercise: (name: string, muscleGroup?: string) => Exercise;
  updateExercise: (id: string, patch: Partial<Omit<Exercise, 'id'>>) => void;

  importPrograms: (jsonString: string, options?: { commit?: boolean; equipmentProfileId?: EquipmentProfileId }) => ImportResult;
}

export const useProgramStore = create<ProgramState>()(
  persist(
    (set, get) => ({
      programs: [],
      exercises: [],

      addProgram: (name) => {
        const now = new Date().toISOString();
        const program: Program = { id: uid(), name, days: [], createdAt: now, updatedAt: now };
        set((s) => ({ programs: [...s.programs, program] }));
        return program;
      },

      updateProgram: (id, patch) => {
        set((s) => ({
          programs: s.programs.map((p) =>
            p.id === id ? { ...p, ...patch, updatedAt: new Date().toISOString() } : p
          ),
        }));
      },

      duplicateProgramForEquipment: (id, equipmentProfileId) => {
        const source = get().programs.find((program) => program.id === id);
        if (!source) return null;

        const compatibility = analyzeProgramCompatibility(source, equipmentProfileId);
        const replacements = new Map(
          compatibility.issues
            .filter((issue) => issue.replacementId)
            .map((issue) => [issue.programExerciseId, issue.replacementId!])
        );
        const now = new Date().toISOString();
        const profile = getEquipmentProfile(equipmentProfileId);
        const copy: Program = {
          id: uid(),
          name: `${source.name} · ${translateNow(profile.i18nKey)}`,
          equipmentProfileId,
          days: source.days.map((day, dayIndex) => ({
            ...day,
            id: uid(),
            order: dayIndex,
            exercises: day.exercises.map((exercise, exerciseIndex) => {
              const replacementId = replacements.get(exercise.id);
              const nextExerciseId = replacementId ?? exercise.exerciseId;
              const linkedAlternatives = [
                exercise.exerciseId,
                ...(exercise.alternativeExerciseIds ?? []),
                ...getRelatedExerciseIds(nextExerciseId, equipmentProfileId, 5),
              ].filter(
                (alternativeId, index, values) =>
                  alternativeId !== nextExerciseId && values.indexOf(alternativeId) === index
              );

              return {
                ...exercise,
                id: uid(),
                exerciseId: nextExerciseId,
                exerciseName: getCatalogExerciseName(nextExerciseId, exercise.exerciseName),
                alternativeExerciseIds:
                  linkedAlternatives.length > 0 ? linkedAlternatives : undefined,
                order: exerciseIndex,
                sets: exercise.sets.map((setValue) => ({ ...setValue })),
              };
            }),
          })),
          createdAt: now,
          updatedAt: now,
        };

        set((state) => ({ programs: [...state.programs, copy] }));
        return copy;
      },

      deleteProgram: (id) => {
        set((s) => ({ programs: s.programs.filter((p) => p.id !== id) }));
      },

      addDay: (programId, name) => {
        const day: ProgramDay = {
          id: uid(),
          name,
          exercises: [],
          order: get().programs.find((p) => p.id === programId)?.days.length ?? 0,
        };
        set((s) => ({
          programs: s.programs.map((p) =>
            p.id === programId
              ? { ...p, days: [...p.days, day], updatedAt: new Date().toISOString() }
              : p
          ),
        }));
        return day;
      },

      updateDay: (programId, dayId, patch) => {
        set((s) => ({
          programs: s.programs.map((p) =>
            p.id === programId
              ? {
                  ...p,
                  days: p.days.map((d) => (d.id === dayId ? { ...d, ...patch } : d)),
                  updatedAt: new Date().toISOString(),
                }
              : p
          ),
        }));
      },

      deleteDay: (programId, dayId) => {
        set((s) => ({
          programs: s.programs.map((p) =>
            p.id === programId
              ? {
                  ...p,
                  days: p.days.filter((d) => d.id !== dayId),
                  updatedAt: new Date().toISOString(),
                }
              : p
          ),
        }));
      },

      addExerciseToDay: (programId, dayId, exercise) => {
        const program = get().programs.find((p) => p.id === programId);
        const day = program?.days.find((d) => d.id === dayId);
        const newEx: ProgramExercise = { ...exercise, id: uid(), order: day?.exercises.length ?? 0 };
        set((s) => ({
          programs: s.programs.map((p) =>
            p.id === programId
              ? {
                  ...p,
                  days: p.days.map((d) =>
                    d.id === dayId ? { ...d, exercises: [...d.exercises, newEx] } : d
                  ),
                  updatedAt: new Date().toISOString(),
                }
              : p
          ),
        }));
      },

      updateExerciseInDay: (programId, dayId, exerciseId, patch) => {
        set((s) => ({
          programs: s.programs.map((p) =>
            p.id === programId
              ? {
                  ...p,
                  days: p.days.map((d) =>
                    d.id === dayId
                      ? {
                          ...d,
                          exercises: d.exercises.map((e) =>
                            e.id === exerciseId ? { ...e, ...patch } : e
                          ),
                        }
                      : d
                  ),
                  updatedAt: new Date().toISOString(),
                }
              : p
          ),
        }));
      },

      deleteExerciseFromDay: (programId, dayId, exerciseId) => {
        set((s) => ({
          programs: s.programs.map((p) =>
            p.id === programId
              ? {
                  ...p,
                  days: p.days.map((d) =>
                    d.id === dayId
                      ? { ...d, exercises: d.exercises.filter((e) => e.id !== exerciseId) }
                      : d
                  ),
                  updatedAt: new Date().toISOString(),
                }
              : p
          ),
        }));
      },

      addExercise: (name, muscleGroup) => {
        const ex: Exercise = { id: uid(), name, muscleGroup };
        set((s) => ({ exercises: [...s.exercises, ex] }));
        return ex;
      },

      updateExercise: (id, patch) => {
        set((s) => ({
          exercises: s.exercises.map((e) => (e.id === id ? { ...e, ...patch } : e)),
        }));
      },

      importPrograms: (jsonString, options) => {
        const commit = options?.commit ?? true;
        const result = parseAndValidateImport(jsonString);
        if (typeof result === 'string') {
          return emptyImportResult([result]);
        }

        const imported: Program[] = [];
        const errors: string[] = [];
        const unknownExercises = new Set<string>();
        let importedExercises = 0;
        let skipped = 0;

        for (let i = 0; i < result.length; i++) {
          const p = result[i];
          if (!isRecord(p)) {
            errors.push(translateNow('import.programUnreadable', { index: i + 1 }));
            skipped += 1;
            continue;
          }
          const programName = readText(p.name);
          if (!programName) {
            errors.push(translateNow('import.programNameMissing', { index: i + 1 }));
            skipped += 1;
            continue;
          }

          const days: ProgramDay[] = readRecords(p.days).map((d, di) => {
            const exercises: ProgramExercise[] = [];

            for (const ex of readRecords(d.exercises)) {
              const exerciseId = readText(ex.exerciseId);
              const exerciseName = readText(ex.exerciseName);
              const catalogExercise =
                (exerciseId ? getCatalogExercise(exerciseId) : undefined) ??
                (exerciseName ? findCatalogExerciseByName(exerciseName) : undefined);

              if (!catalogExercise) {
                unknownExercises.add(
                  exerciseName ??
                    exerciseId ??
                    translateNow('import.unknownExercise', { index: exercises.length + 1 })
                );
                skipped += 1;
                continue;
              }

              const alternativeExerciseIds = new Set<string>();

              for (const alternativeId of readTexts(ex.alternativeExerciseIds)) {
                const alternative = getCatalogExercise(alternativeId);
                if (alternative && alternative.id !== catalogExercise.id) {
                  alternativeExerciseIds.add(alternative.id);
                }
              }

              for (const alternativeName of readTexts(ex.alternativeExerciseNames)) {
                const alternative = findCatalogExerciseByName(alternativeName);
                if (alternative && alternative.id !== catalogExercise.id) {
                  alternativeExerciseIds.add(alternative.id);
                }
              }

              const catalogName = getCatalogExerciseName(catalogExercise.id, catalogExercise.name);
              const { sets, invalid } = readImportedSets(ex.sets);
              if (invalid) {
                errors.push(translateNow('import.invalidSetValues', { name: catalogName }));
              }

              exercises.push({
                id: uid(),
                exerciseId: catalogExercise.id,
                exerciseName: catalogName,
                ...(alternativeExerciseIds.size > 0
                  ? { alternativeExerciseIds: [...alternativeExerciseIds] }
                  : {}),
                sets,
                order: exercises.length,
              });
              importedExercises += 1;
            }

            return {
              id: uid(),
              name: readText(d.name) ?? translateNow('import.dayName', { index: di + 1 }),
              exercises,
              order: di,
            };
          });

          imported.push({
            id: uid(),
            name: programName,
            days,
            // Tag d'équipement fourni par le téléchargement communautaire
            // (le manifeste connaît le profil, pas le JSON du programme).
            ...(options?.equipmentProfileId
              ? { equipmentProfileId: options.equipmentProfileId }
              : {}),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }

        if (commit && imported.length > 0) {
          set((s) => ({ programs: [...s.programs, ...imported] }));
        }

        return {
          importedPrograms: imported.length,
          importedExercises,
          unknownExercises: [...unknownExercises],
          skipped,
          errors,
        };
      },
    }),
    {
      name: 'programs-store',
      storage: createJSONStorage(() => asyncStorageAdapter),
      merge: (persisted, current) => {
        // Appele a CHAQUE demarrage. Ne doit ni lever (le store resterait vide, et
        // la premiere ecriture effacerait les programmes), ni oublier un champ :
        // `equipmentProfileId` etait recalcule depuis l'ancien champ, donc perdu
        // au redemarrage, et `exercises` n'etait jamais restitue.
        const saved = isRecord(persisted) ? persisted : {};
        const programs = readRecords(saved.programs).map((program) => {
          const { gymProfileId: legacy, ...rest } = program;
          const kept = rest as unknown as Program;
          return {
            ...kept,
            equipmentProfileId:
              kept.equipmentProfileId ??
              migrateGymProfileId(typeof legacy === 'string' ? legacy : undefined),
          };
        });
        const exercises = Array.isArray(saved.exercises)
          ? (saved.exercises as Exercise[])
          : current.exercises;
        return { ...current, programs, exercises };
      },
    }
  )
);
