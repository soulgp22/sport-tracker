import { withTimeout } from '../withTimeout';

describe('withTimeout', () => {
  afterEach(() => jest.useRealTimers());

  it('abandonne une requête qui ne répond jamais', async () => {
    jest.useFakeTimers();
    const pending = withTimeout(
      1000,
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('abandon')));
        })
    );
    const outcome = expect(pending).rejects.toThrow('abandon');
    jest.advanceTimersByTime(1000);
    await outcome;
  });

  it('rend le résultat et n’abandonne plus rien ensuite', async () => {
    jest.useFakeTimers();
    let signal: AbortSignal | undefined;
    const result = await withTimeout(1000, async (current) => {
      signal = current;
      return 'ok';
    });
    jest.advanceTimersByTime(5000);
    expect([result, signal?.aborted]).toEqual(['ok', false]);
  });
});
