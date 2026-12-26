import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StateStorage } from 'zustand/middleware';

import { error as logError } from '../lib/logger';

/**
 * Stockage des stores Zustand.
 *
 * Chaque store tient dans UNE valeur, réécrite en entier. Or Android refuse de
 * relire une ligne SQLite de plus de 2 Mo (CursorWindow) alors qu'il accepte de
 * l'écrire : passé ~470 séances, l'historique devenait illisible au démarrage
 * suivant, puis la première écriture l'écrasait avec un store vide.
 *
 * - Une grande valeur est donc découpée en morceaux, chacun dans sa ligne. La clé
 *   d'origine ne contient plus que le nombre de morceaux ; une petite valeur est
 *   écrite telle quelle, et les données déjà enregistrées se relisent sans
 *   migration.
 * - Une valeur qu'on n'a pas pu LIRE n'est plus jamais écrasée.
 *
 * Écarté : une vraie base (expo-sqlite), plus adaptée à terme mais qui impose de
 * migrer les données de tous les utilisateurs pour un cas encore rare.
 */

/** En unités UTF-16 ; 3 octets au pire chacune, soit 1,5 Mo, sous la limite. */
const MAX_PART_LENGTH = 500_000;
/** Une valeur Zustand est du JSON : elle ne peut pas commencer ainsi. */
const PARTS_PATTERN = /^#parts:(\d+)$/;

const partKey = (name: string, index: number) => `${name}#${index}`;

/** Morceaux existants par clé, pour vider ceux qui ne servent plus. */
const storedParts = new Map<string, number>();
const unreadable = new Set<string>();

function splitValue(value: string): string[] {
  const parts: string[] = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + MAX_PART_LENGTH, value.length);
    // Ne jamais couper un emoji en deux : une moitié seule est illisible en UTF-8.
    const lastUnit = value.charCodeAt(end - 1);
    if (end < value.length && lastUnit >= 0xd800 && lastUnit <= 0xdbff) end -= 1;
    parts.push(value.slice(start, end));
    start = end;
  }
  return parts;
}

async function readValue(name: string): Promise<string | null> {
  const value = await AsyncStorage.getItem(name);
  const count = Number(value?.match(PARTS_PATTERN)?.[1] ?? 0);
  storedParts.set(name, count);
  if (count === 0) return value ?? null;

  const keys = Array.from({ length: count }, (_, index) => partKey(name, index));
  const parts = new Map(await AsyncStorage.multiGet(keys));
  return keys
    .map((key) => {
      const part = parts.get(key);
      if (typeof part !== 'string') throw new Error(`Morceau manquant : ${key}`);
      return part;
    })
    .join('');
}

export const asyncStorageAdapter: StateStorage = {
  getItem: async (name) => {
    try {
      const value = await readValue(name);
      unreadable.delete(name);
      return value;
    } catch (cause) {
      unreadable.add(name);
      logError('storage', `lecture impossible : ${name}`, cause);
      throw cause;
    }
  },

  setItem: async (name, value) => {
    if (unreadable.has(name)) {
      logError('storage', `écriture refusée, données illisibles conservées : ${name}`);
      return;
    }
    const previousCount = storedParts.get(name) ?? 0;
    const parts = value.length > MAX_PART_LENGTH ? splitValue(value) : [];
    storedParts.set(name, Math.max(previousCount, parts.length));

    // Un seul multiSet : c'est UNE transaction SQLite, jamais de valeur à moitié
    // écrite. Les morceaux devenus inutiles y sont vidés, pas supprimés : une
    // suppression à part effacerait ceux d'une écriture lancée entre-temps.
    const rows: [string, string][] = [
      [name, parts.length > 0 ? `#parts:${parts.length}` : value],
      ...parts.map((part, index): [string, string] => [partKey(name, index), part]),
    ];
    for (let index = parts.length; index < previousCount; index += 1) {
      rows.push([partKey(name, index), '']);
    }
    try {
      await AsyncStorage.multiSet(rows);
    } catch (cause) {
      // Disque plein : l'app garde ses données en mémoire et réessaiera.
      logError('storage', `écriture impossible : ${name}`, cause);
    }
  },

  removeItem: async (name) => {
    const count = storedParts.get(name) ?? 0;
    storedParts.delete(name);
    unreadable.delete(name);
    await AsyncStorage.multiRemove([
      name,
      ...Array.from({ length: count }, (_, index) => partKey(name, index)),
    ]);
  },
};
