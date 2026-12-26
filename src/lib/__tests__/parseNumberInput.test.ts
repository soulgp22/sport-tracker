import { parseDecimalInput, parseIntegerInput } from '../parseNumberInput';

describe('parseDecimalInput', () => {
  it.each([
    ['62,5', 62.5],
    ['62.5', 62.5],
    [' 80 ', 80],
    ['62,', 62],
    [',5', 0.5],
    ['0', 0],
  ])('lit %p', (text, expected) => {
    expect(parseDecimalInput(text)).toBe(expected);
  });

  it.each(['', '  ', ',', '-5', '1,2,3', '12kg', 'dix', '1e3', 'Infinity'])('refuse %p', (text) => {
    expect(parseDecimalInput(text)).toBeNull();
  });
});

describe('parseIntegerInput', () => {
  it('n’accepte que des chiffres', () => {
    expect(['12', ' 8 ', '0'].map(parseIntegerInput)).toEqual([12, 8, 0]);
    expect(['', '8,5', '-1', 'x'].map(parseIntegerInput)).toEqual([null, null, null, null]);
  });
});
