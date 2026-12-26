import { useLanguageStore } from '../store/languageStore';
import { translate } from './translations';

/**
 * Traduction dans la langue courante, HORS composant (stores, notifications,
 * validation de fichiers). Lit la langue au moment de l'appel.
 *
 * Dans un composant, utiliser `useTranslation` : cette fonction n'abonne a rien,
 * l'ecran resterait dans l'ancienne langue.
 */
export function translateNow(key: string, variables?: Record<string, string | number>) {
  return translate(useLanguageStore.getState().language, key, variables);
}
