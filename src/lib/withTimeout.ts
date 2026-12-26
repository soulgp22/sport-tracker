/**
 * Execute une requete en l'abandonnant apres `timeoutMs`.
 *
 * `fetch` n'a pas de delai d'expiration : sur un reseau qui accepte la connexion
 * sans repondre (portail captif, tunnel), l'ecran restait en chargement sans
 * fin. Le delai couvre tout `run`, lecture du corps comprise, et pas seulement
 * l'arrivee des en-tetes.
 */
export async function withTimeout<T>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
