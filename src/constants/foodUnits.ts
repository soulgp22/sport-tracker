import type { FoodUnit } from '../types';

/**
 * Libellé d'une unité d'aliment. `portion` et `unité` sont des valeurs
 * ENREGISTRÉES (et des mots français) : on traduit l'affichage, jamais la donnée.
 */
export function foodUnitLabel(unit: FoodUnit, t: (key: string) => string): string {
  if (unit === 'unité') return t('foodUnit.piece');
  if (unit === 'portion') return t('foodUnit.serving');
  return unit;
}
