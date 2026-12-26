import { useEffect } from 'react';

/** Pause de frappe avant d'interroger le serveur. */
const SEARCH_DELAY_MS = 300;

/**
 * Lance `search` quand la saisie se stabilise, au lieu d'une requete par lettre.
 * Une saisie vide part tout de suite : c'est l'ouverture de l'ecran, ou le
 * champ qu'on vient d'effacer.
 *
 * L'ordre des reponses n'est pas gere ici : une requete deja partie peut encore
 * repondre apres la suivante. C'est le store qui ignore les reponses perimees.
 */
export function useDebouncedSearch(query: string, search: (query: string) => Promise<void>) {
  useEffect(() => {
    if (!query.trim()) {
      void search(query);
      return;
    }
    const timer = setTimeout(() => void search(query), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, search]);
}
