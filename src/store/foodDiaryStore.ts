import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { storedDayKey } from '../lib/dateKeys';
import { asyncStorageAdapter } from '../storage/storageAdapter';
import type { FoodEntry } from '../types';

export type NewFoodEntry = Omit<FoodEntry, 'id'>;
export type FoodEntryPatch = Partial<Omit<FoodEntry, 'id'>>;

interface FoodDiaryState {
  entries: FoodEntry[];
  addFoodEntry: (entry: NewFoodEntry) => FoodEntry;
  updateFoodEntry: (id: string, patch: FoodEntryPatch) => void;
  deleteFoodEntry: (id: string) => void;
  getEntriesByDate: (date: string) => FoodEntry[];
}

function createFoodEntryId() {
  return `food_entry_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Repas d'un jour. Fonction PURE sur la liste fournie : les ecrans la calculent
 * depuis `entries` qu'ils observent. Passer par `getEntriesByDate` dans un
 * `useMemo` figeait l'ecran (le React Compiler retire une dependance que le
 * calcul ne lit pas).
 */
export function selectEntriesByDay(entries: FoodEntry[], date: string): FoodEntry[] {
  const targetDay = storedDayKey(date);
  return entries.filter((entry) => storedDayKey(entry.date) === targetDay);
}

export const useFoodDiaryStore = create<FoodDiaryState>()(
  persist(
    (set, get) => ({
      entries: [],

      addFoodEntry: (entry) => {
        const foodEntry = { ...entry, id: createFoodEntryId() };
        set((state) => ({ entries: [foodEntry, ...state.entries] }));
        return foodEntry;
      },

      updateFoodEntry: (id, patch) => {
        set((state) => ({
          entries: state.entries.map((entry) => (entry.id === id ? { ...entry, ...patch, id: entry.id } : entry)),
        }));
      },

      deleteFoodEntry: (id) => {
        set((state) => ({ entries: state.entries.filter((entry) => entry.id !== id) }));
      },

      getEntriesByDate: (date) => selectEntriesByDay(get().entries, date),
    }),
    {
      name: 'food-diary-store',
      storage: createJSONStorage(() => asyncStorageAdapter),
    }
  )
);
