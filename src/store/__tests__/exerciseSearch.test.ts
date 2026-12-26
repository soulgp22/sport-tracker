import { searchExercises } from '../../lib/catalogApi';
import type { CatalogExercise } from '../../types';
import { mergeExerciseSearch, useExerciseCatalogStore } from '../exerciseCatalogStore';

jest.mock('../../lib/catalogApi', () => ({
  searchFoods: jest.fn(),
  searchExercises: jest.fn(),
}));

const item = (id: string) => ({ id, name: id }) as CatalogExercise;

describe('recherche d’exercices', () => {
  const local = useExerciseCatalogStore.getState().all();

  it('trouve hors ligne dans le catalogue embarqué, quel que soit l’ordre des mots', () => {
    const [first] = mergeExerciseSearch('squat', local, []);
    expect(first).toBeDefined();
    const words = local[0].name.split(' ').reverse().join(' ');
    expect(mergeExerciseSearch(words, local, []).map((found) => found.id)).toContain(local[0].id);
  });

  it('ajoute les résultats du serveur sans doublon', () => {
    const results = mergeExerciseSearch(local[0].name, local, [local[0], item('serveur')]);
    expect(results.filter((found) => found.id === local[0].id)).toHaveLength(1);
    expect(results.at(-1)?.id).toBe('serveur');
  });

  it('ignore la réponse d’une recherche déjà remplacée par une autre', async () => {
    const answers: ((items: CatalogExercise[]) => void)[] = [];
    (searchExercises as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) =>
          answers.push((items) => resolve({ kind: 'found', items, total: items.length }))
        )
    );
    const older = useExerciseCatalogStore.getState().searchAsync('sq');
    const newer = useExerciseCatalogStore.getState().searchAsync('squat');
    answers[1]([item('squat')]);
    await newer;
    answers[0]([item('sq')]);
    await older;

    expect(useExerciseCatalogStore.getState().searchResults.map((found) => found.id)).toEqual(['squat']);
  });
});
