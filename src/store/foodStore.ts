import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import foodsDefaultJson from '../data/foods.default.json';
import { searchFoods as searchFoodsApi } from '../lib/catalogApi';
import type { CatalogSearchResult } from '../lib/catalogApi';
import { parseFoodsCsv } from '../lib/foodCsv';
import { validateFoodsJson } from '../lib/foodValidation';
import { asyncStorageAdapter } from '../storage/storageAdapter';
import type { Food } from '../types';

export interface ImportFoodsResult {
  added: number;
  errors: string[];
  duplicateIds: string[];
}

export type FoodSearchError = 'none' | 'unavailable' | 'server-not-configured';

interface FoodState {
  customFoods: Food[];
  /** Résultats de la dernière recherche réseau (aliments serveur uniquement). */
  networkFoodResults: Food[];
  /** Chargement en cours d'une recherche réseau. */
  searchLoading: boolean;
  /** Erreur de la dernière recherche réseau. */
  searchError: FoodSearchError;
  getAllFoods: () => Food[];
  getDefaultFoods: () => Food[];
  getCustomFoods: () => Food[];
  /** Retourne les aliments serveur fusionnés avec les aliments personnels locaux. */
  searchFoods: (query: string) => Food[];
  /** Recherche via la passerelle serveur. Met à jour networkFoodResults / searchLoading / searchError. */
  searchFoodsAsync: (query: string) => Promise<void>;
  filterFoodsByCategory: (category: string) => Food[];
  getFoodById: (id: string) => Food | undefined;
  getCategories: () => string[];
  addCustomFood: (food: Food) => void;
  updateCustomFood: (id: string, patch: Partial<Food>) => void;
  deleteCustomFood: (id: string) => void;
  deleteCustomFoods: (ids: string[]) => number;
  importFoods: (text: string) => ImportFoodsResult;
  importFoodsFromCsv: (text: string) => ImportFoodsResult;
}

const defaultFoods = foodsDefaultJson as Food[];

function normalize(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function asCustomFood(food: Food): Food {
  return { ...food, isCustom: true };
}

function sortCategories(categories: string[]) {
  return [...categories].sort((a, b) => a.localeCompare(b, 'fr'));
}

/** Tous les aliments locaux : embarqués puis personnels. */
export function listFoods(customFoods: Food[]): Food[] {
  return [...defaultFoods, ...customFoods];
}

export function listFoodCategories(customFoods: Food[]): string[] {
  return sortCategories([...new Set(listFoods(customFoods).map((food) => food.category))]);
}

/**
 * Un aliment par son identifiant. `networkFoods` (dernière recherche serveur)
 * passe en dernier : sans lui, toucher un résultat du serveur ouvrait une fiche
 * « Aliment introuvable ».
 */
export function findFoodById(
  id: string,
  customFoods: Food[],
  networkFoods: Food[] = []
): Food | undefined {
  return (
    listFoods(customFoods).find((food) => food.id === id) ??
    networkFoods.find((food) => food.id === id)
  );
}

/**
 * Recherche locale fusionnée avec les résultats du serveur.
 *
 * Ces quatre fonctions sont PURES : un écran leur passe les listes qu'il
 * observe. Appeler `getState`/`get()` depuis un `useMemo` figeait les écrans
 * Aliments, car le React Compiler retire une dépendance que le calcul ne lit pas.
 */
export function mergeFoodSearch(
  query: string,
  customFoods: Food[],
  networkFoodResults: Food[]
): Food[] {
  const term = normalize(query);
  const merged = new Map<string, Food>();
  // Ordre des sources : serveur, puis aliments personnels (qui l'emportent à
  // identifiant égal), puis aliments embarqués quand rien d'autre ne les fournit.
  for (const food of networkFoodResults) merged.set(food.id, food);
  for (const food of customFoods) merged.set(food.id, food);
  for (const food of defaultFoods) {
    if (!merged.has(food.id)) merged.set(food.id, food);
  }

  const allFoods = [...merged.values()];
  if (!term) return allFoods;
  return allFoods.filter((food) => normalize(food.name).includes(term));
}

/** Numéro de la dernière recherche lancée : seule sa réponse compte. */
let latestSearch = 0;

function resultToSearchError(r: CatalogSearchResult<Food>): FoodSearchError {
  if (r.kind === 'unavailable') return 'unavailable';
  if (r.kind === 'server-not-configured') return 'server-not-configured';
  return 'none';
}

export const useFoodStore = create<FoodState>()(
  persist(
    (set, get) => ({
      customFoods: [],
      networkFoodResults: [],
      searchLoading: false,
      searchError: 'none' as FoodSearchError,

      getAllFoods: () => listFoods(get().customFoods),

      getDefaultFoods: () => defaultFoods,

      getCustomFoods: () => get().customFoods,

      searchFoods: (query) => mergeFoodSearch(query, get().customFoods, get().networkFoodResults),

      searchFoodsAsync: async (query) => {
        latestSearch += 1;
        const search = latestSearch;
        set({ searchLoading: true, searchError: 'none' });
        try {
          const result = await searchFoodsApi(query, 200, 0);
          // Une réponse lente à « po » arrivait après celle de « poulet » et la
          // remplaçait à l'écran.
          if (search !== latestSearch) return;
          set({
            searchLoading: false,
            searchError: resultToSearchError(result),
            networkFoodResults: result.kind === 'found' ? result.items : [],
          });
        } catch {
          if (search !== latestSearch) return;
          set({ searchLoading: false, searchError: 'unavailable', networkFoodResults: [] });
        }
      },

      filterFoodsByCategory: (category) => {
        if (!category) return get().getAllFoods();
        return get().getAllFoods().filter((food) => food.category === category);
      },

      getFoodById: (id) => findFoodById(id, get().customFoods),

      getCategories: () => listFoodCategories(get().customFoods),

      addCustomFood: (food) => {
        const customFood = asCustomFood(food);
        if (get().getFoodById(customFood.id)) return;

        set((state) => ({ customFoods: [customFood, ...state.customFoods] }));
      },

      updateCustomFood: (id, patch) => {
        set((state) => ({
          customFoods: state.customFoods.map((food) =>
            food.id === id ? { ...food, ...patch, id: food.id, isCustom: true } : food
          ),
        }));
      },

      deleteCustomFood: (id) => {
        set((state) => ({ customFoods: state.customFoods.filter((food) => food.id !== id) }));
      },

      deleteCustomFoods: (ids) => {
        const selectedIds = new Set(ids);
        if (selectedIds.size === 0) return 0;

        const previousCount = get().customFoods.length;
        set((state) => ({
          customFoods: state.customFoods.filter((food) => !selectedIds.has(food.id)),
        }));
        return previousCount - get().customFoods.length;
      },

      importFoods: (text) => {
        const allFoods = get().getAllFoods();
        const existingIds = allFoods.map((food) => food.id);
        const existingBarcodes = allFoods
          .filter((food) => food.barcode && food.barcode.trim().length > 0)
          .map((food) => food.barcode!.trim());
        const result = validateFoodsJson(text, existingIds, existingBarcodes);

        if (result.foods.length > 0) {
          set((state) => ({ customFoods: [...result.foods, ...state.customFoods] }));
        }

        return {
          added: result.foods.length,
          errors: result.errors,
          duplicateIds: result.duplicateIds,
        };
      },

      importFoodsFromCsv: (text) => {
        const { foods, errors: csvErrors } = parseFoodsCsv(text);
        const allFoods = get().getAllFoods();
        const existingIds = allFoods.map((food) => food.id);
        const existingBarcodes = allFoods
          .filter((food) => food.barcode && food.barcode.trim().length > 0)
          .map((food) => food.barcode!.trim());
        const result = validateFoodsJson(JSON.stringify({ foods }), existingIds, existingBarcodes);

        if (result.foods.length > 0) {
          set((state) => ({ customFoods: [...result.foods, ...state.customFoods] }));
        }

        return {
          added: result.foods.length,
          errors: [...csvErrors, ...result.errors],
          duplicateIds: result.duplicateIds,
        };
      },
    }),
    {
      name: 'food-store',
      storage: createJSONStorage(() => asyncStorageAdapter),
      partialize: (state) => ({ customFoods: state.customFoods }),
    }
  )
);

export function normalizeFoodName(name: string) {
  return normalize(name);
}
