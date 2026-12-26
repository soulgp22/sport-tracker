import { colors } from '../constants/colors';
import { localDayKey, startOfLocalDay, storedDayKey } from './dateKeys';
import type { CalculatedNutrition, Food, FoodEntry, FoodUnit, NutritionGoals } from '../types';

export type TrendBucket = 'day' | 'week' | 'month';

export interface CalorieTrendPoint {
  label: string;
  calories: number;
}

export interface CalorieTrend {
  points: CalorieTrendPoint[];
  averagePerDay: number;
}

function roundCalories(value: number) {
  return Math.round(value);
}

function roundMacro(value: number) {
  return Math.round(value * 10) / 10;
}

function roundNutrition(nutrition: CalculatedNutrition): CalculatedNutrition {
  return {
    calories: roundCalories(nutrition.calories),
    protein: roundMacro(nutrition.protein),
    carbs: roundMacro(nutrition.carbs),
    fat: roundMacro(nutrition.fat),
  };
}

function emptyNutrition(): CalculatedNutrition {
  return { calories: 0, protein: 0, carbs: 0, fat: 0 };
}

function sumNutrition(items: CalculatedNutrition[]): CalculatedNutrition {
  return roundNutrition(
    items.reduce(
      (total, item) => ({
        calories: total.calories + item.calories,
        protein: total.protein + item.protein,
        carbs: total.carbs + item.carbs,
        fat: total.fat + item.fat,
      }),
      emptyNutrition()
    )
  );
}

function getRecentDateKeys(period: number, now: Date) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  return Array.from({ length: period }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (period - 1 - index));
    return localDayKey(date);
  });
}

function getEntryDateKey(entry: FoodEntry) {
  return storedDayKey(entry.date);
}

function formatDayMonthLabel(dateKey: string) {
  const [, month, day] = dateKey.split('-');
  return `${day}/${month}`;
}

function formatMonthLabel(dateKey: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { month: 'short' }).format(startOfLocalDay(dateKey));
}

function referenceAmount(unit: FoodUnit): number {
  return unit === 'g' || unit === 'ml' ? 100 : 1;
}

export function calculateNutritionForQuantity(food: Food, quantity: number): CalculatedNutrition {
  const factor = quantity / referenceAmount(food.unit);

  return roundNutrition({
    calories: food.nutritionPer100g.calories * factor,
    protein: food.nutritionPer100g.protein * factor,
    carbs: food.nutritionPer100g.carbs * factor,
    fat: food.nutritionPer100g.fat * factor,
  });
}

/**
 * Nutrition d'une entrée ramenée à une autre quantité, sans l'aliment d'origine.
 * `null` si l'ancienne quantité ne permet pas de proportion.
 */
export function scaleNutrition(
  nutrition: CalculatedNutrition,
  fromQuantity: number,
  toQuantity: number
): CalculatedNutrition | null {
  if (!(fromQuantity > 0)) return null;
  const factor = toQuantity / fromQuantity;
  return roundNutrition({
    calories: nutrition.calories * factor,
    protein: nutrition.protein * factor,
    carbs: nutrition.carbs * factor,
    fat: nutrition.fat * factor,
  });
}

/** Un aliment en g/ml peut être loggé à la pièce si le poids d'une unité est connu. */
export function canLogByUnit(food: Food): boolean {
  return (
    (food.unit === 'g' || food.unit === 'ml') &&
    typeof food.unitWeightGrams === 'number' &&
    food.unitWeightGrams > 0
  );
}

/** Convertit une quantité saisie en unités en grammes ; renvoie la quantité telle quelle sinon. */
export function resolveQuantityInGrams(food: Food, quantity: number, byUnit: boolean): number {
  if (!byUnit || !canLogByUnit(food)) return quantity;
  return quantity * (food.unitWeightGrams as number);
}

export function calculateDailyTotals(entries: FoodEntry[]): CalculatedNutrition {
  return sumNutrition(entries.map((entry) => entry.calculatedNutrition));
}

export function calculateRemainingGoals(
  totals: CalculatedNutrition,
  goals: NutritionGoals
): CalculatedNutrition {
  return roundNutrition({
    calories: goals.dailyCalories - totals.calories,
    protein: goals.protein - totals.protein,
    carbs: goals.carbs - totals.carbs,
    fat: goals.fat - totals.fat,
  });
}

export function calculateGoalProgress(
  totals: CalculatedNutrition,
  goals: NutritionGoals
): CalculatedNutrition {
  const percent = (value: number, goal: number) => (goal > 0 ? Math.round((value / goal) * 100) : 0);

  return {
    calories: percent(totals.calories, goals.dailyCalories),
    protein: percent(totals.protein, goals.protein),
    carbs: percent(totals.carbs, goals.carbs),
    fat: percent(totals.fat, goals.fat),
  };
}

export function getCalorieTrend(
  entries: FoodEntry[],
  days: number,
  bucket: TrendBucket,
  { locale = 'fr-FR', now = new Date() }: { locale?: string; now?: Date } = {}
): CalorieTrend {
  const dateKeys = getRecentDateKeys(days, now);
  const daySet = new Set(dateKeys);
  const caloriesByDate = new Map<string, number>();

  for (const dateKey of dateKeys) {
    caloriesByDate.set(dateKey, 0);
  }

  for (const entry of entries) {
    const dateKey = getEntryDateKey(entry);
    if (!daySet.has(dateKey)) continue;
    caloriesByDate.set(
      dateKey,
      (caloriesByDate.get(dateKey) ?? 0) + entry.calculatedNutrition.calories
    );
  }

  const dailyCalories = dateKeys.map((date) => ({
    date,
    calories: caloriesByDate.get(date) ?? 0,
  }));
  const totalCalories = dailyCalories.reduce((total, day) => total + day.calories, 0);

  if (bucket === 'day') {
    return {
      points: dailyCalories.map((day) => ({
        label: formatDayMonthLabel(day.date),
        calories: roundCalories(day.calories),
      })),
      averagePerDay: roundCalories(totalCalories / days),
    };
  }

  if (bucket === 'week') {
    const points: CalorieTrendPoint[] = [];

    for (let index = 0; index < dailyCalories.length; index += 7) {
      const chunk = dailyCalories.slice(index, index + 7);
      const calories = chunk.reduce((total, day) => total + day.calories, 0);
      points.push({
        label: formatDayMonthLabel(chunk[0].date),
        calories: roundCalories(calories),
      });
    }

    return {
      points,
      averagePerDay: roundCalories(totalCalories / days),
    };
  }

  const monthlyPoints = new Map<string, CalorieTrendPoint>();

  for (const day of dailyCalories) {
    const monthKey = day.date.slice(0, 7);
    const point = monthlyPoints.get(monthKey);

    if (point) {
      point.calories += day.calories;
    } else {
      monthlyPoints.set(monthKey, {
        label: formatMonthLabel(day.date, locale),
        calories: day.calories,
      });
    }
  }

  return {
    points: Array.from(monthlyPoints.values()).map((point) => ({
      label: point.label,
      calories: roundCalories(point.calories),
    })),
    averagePerDay: roundCalories(totalCalories / days),
  };
}

export function macroStatusColor(percent: number): string {
  if (percent <= 90) return colors.success;
  if (percent <= 100) return colors.secondary;
  return colors.danger;
}
