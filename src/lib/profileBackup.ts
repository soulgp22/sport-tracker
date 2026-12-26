import type {
  Exercise,
  Food,
  FoodEntry,
  NutritionGoals,
  Program,
  Session,
  WeightEntry,
} from '../types';
import { useBodyWeightStore } from '../store/bodyWeightStore';
import { useDailyGoalsStore } from '../store/dailyGoalsStore';
import { useFoodDiaryStore } from '../store/foodDiaryStore';
import { useFoodStore } from '../store/foodStore';
import { useNutritionGoalsStore } from '../store/nutritionGoalsStore';
import { useProgramStore } from '../store/programStore';
import { useSessionStore } from '../store/sessionStore';
import { normalizeName, usePerformanceStore } from '../store/performanceStore';
import {
  ACTIVE_KCAL_GOAL_LIMITS,
  STEPS_GOAL_LIMITS,
  clampGoal,
} from './dailyGoals';
import { translateNow } from '../i18n/translateNow';
import { assertImportTextSize } from './importLimits';
import type { PerformanceProfile, UnlockedBadge } from '../types/performance';

export const PROFILE_BACKUP_VERSION = 1;

export interface ProfileBackupData {
  programs: Program[];
  exercises: Exercise[];
  sessions: Session[];
  customFoods: Food[];
  foodDiaryEntries: FoodEntry[];
  nutritionGoals: NutritionGoals;
  bodyWeightEntries: WeightEntry[];
  performanceProfile: PerformanceProfile & { unlockedBadges: UnlockedBadge[] };
  /**
   * Objectifs du jour (pas, depense active). Absent des sauvegardes
   * anterieures a 1.39 : la restauration garde alors les valeurs courantes,
   * comme pour les objectifs de seances.
   */
  dailyGoals: { stepsGoal: number; activeKcalGoal: number };
}

export interface ProfileBackup {
  version: typeof PROFILE_BACKUP_VERSION;
  exportedAt: string;
  data: ProfileBackupData;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function invalidItem(labelKey: string, index: number): string {
  return translateNow('backup.invalidItem', { label: translateNow(labelKey), index: index + 1 });
}

function validateNamedItems(items: unknown[], labelKey: string): string | null {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.name)) {
      return invalidItem(labelKey, i);
    }
  }

  return null;
}

function validateDatedItems(items: unknown[], labelKey: string): string | null {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.date)) {
      return invalidItem(labelKey, i);
    }
  }

  return null;
}

function isValidSessionExercise(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.exerciseId) &&
    Array.isArray(value.sets) &&
    value.sets.every(
      (set) =>
        isRecord(set) &&
        isNumber(set.actualReps) &&
        isNumber(set.actualWeight) &&
        typeof set.completed === 'boolean'
    )
  );
}

function isValidProgramExercise(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.exerciseId) &&
    Array.isArray(value.sets) &&
    value.sets.every(
      (set) =>
        isRecord(set) && isNumber(set.reps) && isNumber(set.weight) && isNumber(set.restSeconds)
    )
  );
}

function isValidProgramDay(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    typeof value.name === 'string' &&
    Array.isArray(value.exercises) &&
    value.exercises.every(isValidProgramExercise)
  );
}

/*
 * Le contenu est verifie EN PROFONDEUR : la restauration remplace tout, et une
 * seance sans series ou un programme sans jours faisait planter les ecrans a
 * chaque ouverture, donnees d'origine deja ecrasees. Une journee vide reste
 * valide, et les champs facultatifs ne sont pas exiges.
 */
function validateSessions(items: unknown[]): string | null {
  const index = items.findIndex(
    (item) =>
      !isRecord(item) ||
      !isNonEmptyString(item.id) ||
      !isNonEmptyString(item.date) ||
      !Array.isArray(item.exercises) ||
      !item.exercises.every(isValidSessionExercise)
  );
  return index < 0 ? null : invalidItem('backup.item.session', index);
}

function validatePrograms(items: unknown[]): string | null {
  const index = items.findIndex(
    (item) =>
      !isRecord(item) ||
      !isNonEmptyString(item.id) ||
      !isNonEmptyString(item.name) ||
      !Array.isArray(item.days) ||
      !item.days.every(isValidProgramDay)
  );
  return index < 0 ? null : invalidItem('backup.item.program', index);
}

function validateNutritionGoals(value: unknown): value is NutritionGoals {
  if (!isRecord(value)) return false;

  return (
    isNumber(value.dailyCalories) &&
    isNumber(value.protein) &&
    isNumber(value.carbs) &&
    isNumber(value.fat) &&
    (value.goalType === 'loss' || value.goalType === 'maintenance' || value.goalType === 'gain')
  );
}

function readArray(data: Record<string, unknown>, key: keyof ProfileBackupData): unknown[] | string {
  const value = data[key];
  return Array.isArray(value) ? value : translateNow('backup.missingData', { key });
}

export function buildProfileBackup(): string {
  const programState = useProgramStore.getState();

  const backup: ProfileBackup = {
    version: PROFILE_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      programs: programState.programs,
      exercises: programState.exercises,
      sessions: useSessionStore.getState().sessions,
      customFoods: useFoodStore.getState().customFoods,
      foodDiaryEntries: useFoodDiaryStore.getState().entries,
      nutritionGoals: useNutritionGoalsStore.getState().goals,
      bodyWeightEntries: useBodyWeightStore.getState().entries,
      performanceProfile: {
        sex: usePerformanceStore.getState().sex,
        age: usePerformanceStore.getState().age,
        heightCm: usePerformanceStore.getState().heightCm,
        activityLevel: usePerformanceStore.getState().activityLevel,
        experience: usePerformanceStore.getState().experience,
        weeklySessionGoal: usePerformanceStore.getState().weeklySessionGoal,
        monthlySessionGoal: usePerformanceStore.getState().monthlySessionGoal,
        notificationsEnabled: usePerformanceStore.getState().notificationsEnabled,
        programDescription: usePerformanceStore.getState().programDescription,
        firstName: usePerformanceStore.getState().firstName,
        lastName: usePerformanceStore.getState().lastName,
        unlockedBadges: usePerformanceStore.getState().unlockedBadges,
      },
      dailyGoals: {
        stepsGoal: useDailyGoalsStore.getState().stepsGoal,
        activeKcalGoal: useDailyGoalsStore.getState().activeKcalGoal,
      },
    },
  };

  return JSON.stringify(backup, null, 2);
}

export function parseProfileBackup(text: string): ProfileBackup | string {
  let parsed: unknown;
  try {
    assertImportTextSize(text);
    parsed = JSON.parse(text);
  } catch {
    return translateNow('backup.invalidJson');
  }

  if (!isRecord(parsed)) {
    return translateNow('backup.invalidFormat');
  }

  if (parsed.version !== PROFILE_BACKUP_VERSION) {
    return translateNow('backup.unsupportedVersion', { version: String(parsed.version) });
  }

  if (!isNonEmptyString(parsed.exportedAt) || !isRecord(parsed.data)) {
    return translateNow('backup.invalidFormat');
  }

  const data = parsed.data;
  const programs = readArray(data, 'programs');
  const exercises = readArray(data, 'exercises');
  const sessions = readArray(data, 'sessions');
  const customFoods = readArray(data, 'customFoods');
  const foodDiaryEntries = readArray(data, 'foodDiaryEntries');
  const bodyWeightEntries = readArray(data, 'bodyWeightEntries');

  if (typeof programs === 'string') return programs;
  if (typeof exercises === 'string') return exercises;
  if (typeof sessions === 'string') return sessions;
  if (typeof customFoods === 'string') return customFoods;
  if (typeof foodDiaryEntries === 'string') return foodDiaryEntries;
  if (typeof bodyWeightEntries === 'string') return bodyWeightEntries;

  const validators = [
    validatePrograms(programs),
    validateNamedItems(exercises, 'backup.item.exercise'),
    validateSessions(sessions),
    validateNamedItems(customFoods, 'backup.item.food'),
    validateDatedItems(foodDiaryEntries, 'backup.item.meal'),
    validateDatedItems(bodyWeightEntries, 'backup.item.weight'),
  ];
  const itemError = validators.find((value): value is string => typeof value === 'string');
  if (itemError) return itemError;

  if (!validateNutritionGoals(data.nutritionGoals)) {
    return translateNow('backup.invalidGoals');
  }

  const currentPerformance = usePerformanceStore.getState();
  const performanceProfile: ProfileBackupData['performanceProfile'] = isRecord(data.performanceProfile)
    ? {
        sex: data.performanceProfile.sex === 'male' || data.performanceProfile.sex === 'female'
          ? data.performanceProfile.sex
          : 'unspecified' as const,
        age: isNumber(data.performanceProfile.age) ? data.performanceProfile.age : undefined,
        heightCm: isNumber(data.performanceProfile.heightCm)
          ? data.performanceProfile.heightCm
          : undefined,
        activityLevel:
          data.performanceProfile.activityLevel === 'light' ||
          data.performanceProfile.activityLevel === 'moderate' ||
          data.performanceProfile.activityLevel === 'active'
            ? data.performanceProfile.activityLevel
            : 'sedentary' as const,
        experience:
          data.performanceProfile.experience === 'intermediate' ||
          data.performanceProfile.experience === 'advanced' ||
          data.performanceProfile.experience === 'expert'
            ? data.performanceProfile.experience
            : 'beginner' as const,
        weeklySessionGoal: isNumber(data.performanceProfile.weeklySessionGoal)
          ? data.performanceProfile.weeklySessionGoal
          : currentPerformance.weeklySessionGoal,
        monthlySessionGoal: isNumber(data.performanceProfile.monthlySessionGoal)
          ? data.performanceProfile.monthlySessionGoal
          : currentPerformance.monthlySessionGoal,
        notificationsEnabled: data.performanceProfile.notificationsEnabled === true,
        programDescription: typeof data.performanceProfile.programDescription === 'string'
          ? data.performanceProfile.programDescription
          : '',
        firstName:
          typeof data.performanceProfile.firstName === 'string'
            ? normalizeName(data.performanceProfile.firstName as string)
            : undefined,
        lastName:
          typeof data.performanceProfile.lastName === 'string'
            ? normalizeName(data.performanceProfile.lastName as string)
            : undefined,
        unlockedBadges: Array.isArray(data.performanceProfile.unlockedBadges)
          ? data.performanceProfile.unlockedBadges.filter(
              (badge): badge is UnlockedBadge =>
                isRecord(badge) && isNonEmptyString(badge.id) && isNonEmptyString(badge.unlockedAt)
            )
          : [],
      }
    : {
        sex: 'unspecified' as const,
        age: undefined,
        heightCm: undefined,
        activityLevel: 'sedentary' as const,
        experience: 'beginner' as const,
        weeklySessionGoal: currentPerformance.weeklySessionGoal,
        monthlySessionGoal: currentPerformance.monthlySessionGoal,
        notificationsEnabled: false,
        programDescription: '',
        firstName: undefined,
        lastName: undefined,
        unlockedBadges: [],
      };

  // Valeur hors bornes ou absente -> valeur courante, jamais un chiffre invente.
  const currentDailyGoals = useDailyGoalsStore.getState();
  const savedDailyGoals = isRecord(data.dailyGoals) ? data.dailyGoals : {};
  const dailyGoals = {
    stepsGoal: clampGoal(savedDailyGoals.stepsGoal, STEPS_GOAL_LIMITS, currentDailyGoals.stepsGoal),
    activeKcalGoal: clampGoal(
      savedDailyGoals.activeKcalGoal,
      ACTIVE_KCAL_GOAL_LIMITS,
      currentDailyGoals.activeKcalGoal
    ),
  };

  return {
    version: PROFILE_BACKUP_VERSION,
    exportedAt: parsed.exportedAt,
    data: {
      programs: programs as Program[],
      exercises: exercises as Exercise[],
      sessions: sessions as Session[],
      customFoods: customFoods as Food[],
      foodDiaryEntries: foodDiaryEntries as FoodEntry[],
      nutritionGoals: data.nutritionGoals,
      bodyWeightEntries: bodyWeightEntries as WeightEntry[],
      performanceProfile,
      dailyGoals,
    },
  };
}

export function restoreProfileBackup(backup: ProfileBackup): void {
  useProgramStore.setState({
    programs: backup.data.programs,
    exercises: backup.data.exercises,
  });
  useSessionStore.setState({ sessions: backup.data.sessions });
  useFoodStore.setState({ customFoods: backup.data.customFoods });
  useFoodDiaryStore.setState({ entries: backup.data.foodDiaryEntries });
  useNutritionGoalsStore.setState({ goals: backup.data.nutritionGoals });
  useBodyWeightStore.setState({ entries: backup.data.bodyWeightEntries });
  usePerformanceStore.setState(backup.data.performanceProfile);
  useDailyGoalsStore.setState(backup.data.dailyGoals);
}
