/**
 * Nombre positif ou nul saisi au clavier, virgule ou point accepte.
 *
 * Renvoie `null` quand la saisie n'est pas un nombre, et surtout pas 0 : un
 * champ vide n'est pas « 0 kg », et `parseFloat('62,5')` donne 62 sans rien
 * signaler.
 */
export function parseDecimalInput(value: string): number | null {
  const text = value.trim().replace(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  return Number(text);
}

/** Entier positif ou nul saisi au clavier (repetitions, secondes) ; `null` si invalide. */
export function parseIntegerInput(value: string): number | null {
  const text = value.trim();
  return /^\d+$/.test(text) ? Number(text) : null;
}
