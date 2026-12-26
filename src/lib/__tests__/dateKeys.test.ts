import { storedDayKey } from '../dateKeys';

describe('storedDayKey', () => {
  it('le fuseau de la suite est en avance sur UTC, sinon ces tests ne prouvent rien', () => {
    expect(new Date(2026, 7, 15).getTimezoneOffset()).toBeLessThan(0);
  });

  it('rend le jour LOCAL d’un horodatage UTC', () => {
    expect(storedDayKey(new Date(2026, 7, 15, 0, 30).toISOString())).toBe('2026-08-15');
  });

  it('garde une clé de jour telle quelle et ne lève pas sur une date illisible', () => {
    expect(storedDayKey('2026-08-15')).toBe('2026-08-15');
    expect(storedDayKey('pas une date')).toBe('pas une da');
  });
});
