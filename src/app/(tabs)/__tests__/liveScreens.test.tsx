import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import HomeScreen from '../index';
import DiaryScreen from '../nutrition/diary';
import NutritionScreen from '../nutrition/index';
import AddFoodScreen from '../nutrition/add';
import FoodDetailScreen from '../foods/[id]';
import FoodsScreen from '../foods/index';
import { useActiveSessionStore } from '../../../store/activeSessionStore';
import { useFoodDiaryStore } from '../../../store/foodDiaryStore';
import { useFoodStore } from '../../../store/foodStore';
import { useLanguageStore } from '../../../store/languageStore';
import { useSessionStore } from '../../../store/sessionStore';
import type { Food, FoodEntry } from '../../../types';

/**
 * Écrans FIGÉS : le React Compiler retire d'un `useMemo` les dépendances que le
 * calcul ne lit pas et met en cache les appels sans dépendance (`getState()`,
 * `new Date()`). Un repas ajouté n'apparaissait qu'après avoir quitté l'écran.
 * Ces tests ne prouvent quelque chose que parce que la suite compile les écrans
 * comme l'app livrée (jest.config.js).
 */

let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useFocusEffect: () => undefined,
  useLocalSearchParams: () => ({ ...mockParams }),
  useNavigation: () => ({
    getParent: () => ({ setOptions: () => undefined }),
    addListener: () => () => undefined,
    setOptions: () => undefined,
  }),
}));

jest.mock('@expo/vector-icons', () => ({
  Feather: () => null,
  Ionicons: () => null,
  MaterialCommunityIcons: () => null,
}));

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual<any>('react-native');
  return {
    SafeAreaView: View,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('../../../lib/catalogApi', () => ({
  searchFoods: jest.fn(() => Promise.reject(new Error('hors ligne'))),
  searchExercises: jest.fn(() => Promise.reject(new Error('hors ligne'))),
}));

const NOON = new Date(2026, 7, 14, 12, 0);

function makeEntry(calories: number, date = '2026-08-14'): Omit<FoodEntry, 'id'> {
  return {
    date,
    mealType: 'lunch',
    foodId: 'x',
    foodName: 'Riz test',
    quantity: 100,
    unit: 'g',
    calculatedNutrition: { calories, protein: 1, carbs: 1, fat: 1 },
  } as Omit<FoodEntry, 'id'>;
}

function makeFood(name: string): Food {
  return {
    id: 'perso',
    name,
    category: 'Test',
    unit: 'g',
    isCustom: true,
    nutritionPer100g: { calories: 111, protein: 1, carbs: 1, fat: 1 },
  };
}

const addMeal = (calories: number) =>
  act(() => {
    useFoodDiaryStore.getState().addFoodEntry(makeEntry(calories));
  });

/** Avance les animations de compteur, dont la valeur finale est ce qu'on lit. */
const settle = () =>
  act(() => {
    jest.advanceTimersByTime(3000);
  });

beforeEach(() => {
  jest.useFakeTimers({ now: NOON });
  mockParams = {};
  useLanguageStore.setState({ language: 'fr' });
  useActiveSessionStore.setState({ active: null });
  useSessionStore.setState({ sessions: [] });
  useFoodDiaryStore.setState({ entries: [] });
  useFoodStore.setState({ customFoods: [], networkFoodResults: [], searchLoading: false, searchError: 'none' });
});

afterEach(() => jest.useRealTimers());

describe('écrans ouverts pendant une modification', () => {
  it('Nutrition : un repas ajouté apparaît', () => {
    render(<NutritionScreen />);
    addMeal(432);
    settle();
    expect(screen.queryAllByText('432').length).toBeGreaterThan(0);
  });

  it('Journal : un repas ajouté apparaît', () => {
    render(<DiaryScreen />);
    addMeal(432);
    expect(screen.queryAllByText(/Riz test/).length).toBeGreaterThan(0);
  });

  it('Aliments : un aliment créé apparaît', () => {
    render(<FoodsScreen />);
    act(() => useFoodStore.getState().addCustomFood(makeFood('Zzz perso')));
    expect(screen.queryAllByText('Zzz perso').length).toBeGreaterThan(0);
  });

  it('Fiche aliment : une modification apparaît, libellés compris', () => {
    mockParams = { id: 'perso' };
    useFoodStore.setState({ customFoods: [makeFood('Avant')] });
    render(<FoodDetailScreen />);
    act(() => useFoodStore.getState().updateCustomFood('perso', { name: 'Après' }));
    expect(screen.queryAllByText('Après').length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/^t\(/).length).toBe(0);
  });
});

describe('passage à minuit, écran resté ouvert', () => {
  const sleepUntilTomorrow = () =>
    act(() => {
      jest.advanceTimersByTime(12 * 3_600_000 + 5000);
    });

  it.each([
    ['Nutrition', NutritionScreen],
    ['Accueil', HomeScreen],
  ])('%s : les calories de la veille disparaissent', (_, Screen) => {
    useFoodDiaryStore.setState({ entries: [{ ...makeEntry(777), id: 'a' }] });
    render(<Screen />);
    settle();
    expect(screen.queryAllByText('777').length).toBeGreaterThan(0);

    sleepUntilTomorrow();
    settle();
    expect(screen.queryAllByText('777').length).toBe(0);
  });
});

describe('recherche hors ligne', () => {
  it('garde les aliments du téléphone et propose de réessayer', async () => {
    useFoodStore.setState({ customFoods: [makeFood('Zzz perso')] });
    render(<AddFoodScreen />);
    fireEvent.changeText(screen.getByPlaceholderText(/./), 'zzz');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(screen.queryAllByText('Zzz perso').length).toBeGreaterThan(0);
    expect(screen.getByText('Réessayer')).toBeTruthy();
  });
});
