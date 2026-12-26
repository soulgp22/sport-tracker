import { translateNow } from '../i18n/translateNow';

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

/** Identifie l'erreur dans le code. Le texte montre est traduit a l'affichage. */
export const IMPORT_FILE_TOO_LARGE_MESSAGE = 'import-file-too-large';

export function assertImportFileSize(size?: number | null): void {
  if (typeof size === 'number' && size > MAX_IMPORT_FILE_BYTES) {
    throw new Error(IMPORT_FILE_TOO_LARGE_MESSAGE);
  }
}

export function assertImportTextSize(text: string): void {
  if (text.length > MAX_IMPORT_FILE_BYTES) {
    throw new Error(IMPORT_FILE_TOO_LARGE_MESSAGE);
  }
}

export function getImportErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message === IMPORT_FILE_TOO_LARGE_MESSAGE
    ? translateNow('import.fileTooLarge')
    : fallback;
}
