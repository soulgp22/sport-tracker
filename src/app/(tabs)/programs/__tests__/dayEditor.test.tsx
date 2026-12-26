import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import DayEditScreen from '../[id]/day/[dayId]';
import { useLanguageStore } from '../../../../store/languageStore';
import { useProgramStore } from '../../../../store/programStore';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({ id: 'p', dayId: 'd' }),
}));

jest.mock('@expo/vector-icons', () => ({ Feather: () => null, Ionicons: () => null }));

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual<any>('react-native');
  return {
    SafeAreaView: View,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('../../../../components/exercises/ExerciseDetailView', () => ({
  ExerciseDetailView: () => null,
}));

const savedSet = () => useProgramStore.getState().programs[0].days[0].exercises[0].sets[0];

describe('éditeur de journée : saisie des séries', () => {
  beforeEach(() => {
    useLanguageStore.setState({ language: 'fr' });
    useProgramStore.setState({
      programs: [
        {
          id: 'p',
          name: 'PPL',
          createdAt: '',
          updatedAt: '',
          days: [
            {
              id: 'd',
              name: 'Push',
              order: 0,
              exercises: [
                {
                  id: 'e',
                  exerciseId: 'inconnu',
                  exerciseName: 'Développé',
                  order: 0,
                  sets: [{ reps: 10, weight: 60, restSeconds: 90 }],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it('laisse taper une décimale, touche par touche', () => {
    render(<DayEditScreen />);
    for (const [shown, typed] of [['60', '62'], ['62', '62,'], ['62,', '62,5']]) {
      fireEvent.changeText(screen.getByDisplayValue(shown), typed);
    }
    expect(screen.getByDisplayValue('62,5')).toBeTruthy();
    expect(savedSet().weight).toBe(62.5);
  });

  it('un champ vidé garde la dernière valeur valide', () => {
    render(<DayEditScreen />);
    const reps = screen.getByDisplayValue('10');
    fireEvent.changeText(reps, '');
    expect(savedSet().reps).toBe(10);
    fireEvent(reps, 'blur');
    expect(screen.getByDisplayValue('10')).toBeTruthy();
  });
});
