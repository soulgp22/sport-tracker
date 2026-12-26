import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { localDayKey } from '../lib/dateKeys';

/**
 * Cle AAAA-MM-JJ du jour local, a jour en permanence.
 *
 * Un `new Date()` lu pendant le rendu ne suffit pas : le React Compiler garde le
 * resultat en cache tant qu'aucune de ses entrees ne change, et l'ecran reste
 * sur la veille. Le jour est donc une source EXTERNE a laquelle on s'abonne :
 * - minuteur jusqu'au prochain minuit, app ouverte ;
 * - retour au premier plan, car les minuteurs sont suspendus en arriere-plan.
 */
export function useTodayKey(): string {
  return useSyncExternalStore(subscribeToDayChange, currentDayKey);
}

function currentDayKey() {
  return localDayKey(new Date());
}

function msUntilNextDay() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  // Une seconde de marge : un minuteur en avance relirait encore l'ancien jour.
  return next.getTime() - now.getTime() + 1000;
}

function subscribeToDayChange(onChange: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    timer = setTimeout(() => {
      onChange();
      schedule();
    }, msUntilNextDay());
  };
  schedule();

  const appState = AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    clearTimeout(timer);
    onChange();
    schedule();
  });

  return () => {
    clearTimeout(timer);
    appState.remove();
  };
}
