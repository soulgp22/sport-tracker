import AsyncStorage from '@react-native-async-storage/async-storage';

import { asyncStorageAdapter } from '../storageAdapter';

/** Au-delà, Android sait écrire une ligne mais ne sait plus la relire. */
const ANDROID_ROW_LIMIT = 2 * 1024 * 1024;

const byteLength = (text: string) => new TextEncoder().encode(text).length;
const storedRows = async () => {
  const keys = await AsyncStorage.getAllKeys();
  return AsyncStorage.multiGet(keys);
};

describe('asyncStorageAdapter', () => {
  beforeEach(async () => {
    await asyncStorageAdapter.removeItem('store');
    await AsyncStorage.clear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('écrit une petite valeur telle quelle, et relit les données déjà enregistrées', async () => {
    await asyncStorageAdapter.setItem('store', '{"state":1}');
    expect(await storedRows()).toEqual([['store', '{"state":1}']]);
    expect(await asyncStorageAdapter.getItem('store')).toBe('{"state":1}');
    expect(await asyncStorageAdapter.getItem('absent')).toBeNull();
  });

  it('garde chaque ligne sous la limite d’Android et rend une grande valeur intacte', async () => {
    // « € » : 3 octets. L'emoji : deux unités UTF-16, à ne jamais séparer ; le
    // caractère de tête décale les paires pour tomber sur une coupure.
    const value = `x${'€'.repeat(700_000)}${'💪'.repeat(900_000)}`;
    expect(byteLength(value)).toBeGreaterThan(ANDROID_ROW_LIMIT);

    await asyncStorageAdapter.setItem('store', value);
    for (const [, row] of await storedRows()) {
      expect(byteLength(row ?? '')).toBeLessThan(ANDROID_ROW_LIMIT);
      expect(new TextDecoder().decode(new TextEncoder().encode(row ?? '')) === row).toBe(true);
    }
    expect((await asyncStorageAdapter.getItem('store')) === value).toBe(true);
  });

  it('vide les morceaux inutiles quand la valeur rétrécit', async () => {
    await asyncStorageAdapter.setItem('store', 'a'.repeat(1_200_000));
    await asyncStorageAdapter.setItem('store', '{"state":2}');
    expect(await asyncStorageAdapter.getItem('store')).toBe('{"state":2}');
    const total = (await storedRows()).reduce((sum, [, row]) => sum + (row?.length ?? 0), 0);
    expect(total).toBe('{"state":2}'.length);
  });

  it('n’écrase jamais une valeur qu’elle n’a pas pu lire', async () => {
    await asyncStorageAdapter.setItem('store', '{"state":"historique"}');
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('Row too big'));
    await expect(asyncStorageAdapter.getItem('store')).rejects.toThrow('Row too big');

    await asyncStorageAdapter.setItem('store', '{"state":"vide"}');
    expect(await asyncStorageAdapter.getItem('store')).toBe('{"state":"historique"}');
  });
});
