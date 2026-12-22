import { describe, expect, it } from 'vitest';
import { scoreBand, scorePatient } from './risk-scoring.js';
import { validatePatient } from './validation.js';
import { patient, rules } from '../__fixtures__/patients.js';

describe('official scoring boundaries', () => {
  it.each([
    ['119/79', 0], ['120/79', 1], ['129/79', 1], ['130/79', 2],
    ['139/79', 2], ['140/79', 3], ['110/80', 2], ['110/89', 2],
    ['110/90', 3], ['150/70', 3], ['125/95', 3],
    ['80/120', 3], ['80/80', 2], ['0/90', 3], ['120/0', 1],
    ['-120/90', 3], ['0/0', 0], ['-1/-2', 0], ['120.5/80', 2],
    ['130.5/70', 2], ['9007199254740992/80', 3],
  ])('scores BP %s as %i using the higher component', (blood_pressure, expected) => {
    const validated = validatePatient(patient({ blood_pressure }));
    expect(validated.issues).toEqual([]);
    expect(scorePatient(validated, rules).bloodPressure).toBe(expected);
  });
  it.each([[-1, 0], [0, 0], [99.49, 0], [99.5, 0], [99.5001, 1], [100.9999, 1], [101, 2], [102, 2]])(
    'scores temperature %f as %i', (temperature, expected) => {
      const validated = validatePatient(patient({ temperature }));
      expect(validated.issues).toEqual([]);
      expect(scorePatient(validated, rules).temperature).toBe(expected);
    },
  );
  it.each([[-1, 0], [0, 0], [2.5, 0], [39, 0], [40, 1], [40.5, 1], [41, 1], [64, 1], [65, 1], [65.5, 2], [66, 2], [70.5, 2], [9007199254740992, 2], [Number.MAX_VALUE, 2]])(
    'scores age %s as %i', (age, expected) => {
      const validated = validatePatient(patient({ age }));
      expect(validated.issues).toEqual([]);
      expect(scorePatient(validated, rules).age).toBe(expected);
    },
  );
  it('gives invalid components zero while preserving valid component scores', () => {
    const validated = validatePatient(patient({ blood_pressure: 'bad', temperature: 102, age: null }));
    expect(scorePatient(validated, rules)).toEqual({ bloodPressure: 0, temperature: 2, age: 0, total: 2 });
    expect(validated.issues).toHaveLength(2);
  });
  it.each(['150/', '/95', '150/N/A', 'NaN/95', '150/Infinity', '150/95/80'])(
    'gives malformed or incomplete BP %s zero instead of scoring only its valid component', blood_pressure => {
      const validated = validatePatient(patient({ blood_pressure, temperature: 102, age: 40 }));
      expect(scorePatient(validated, rules)).toEqual({ bloodPressure: 0, temperature: 2, age: 1, total: 3 });
      expect(validated.issues).toEqual(['Missing or invalid blood_pressure']);
    },
  );
  it('has a maximum combined score of seven', () => {
    expect(scorePatient(validatePatient(patient({ blood_pressure: '180/110', temperature: 104, age: 80 })), rules).total).toBe(7);
  });
  it('uses supplied boundaries instead of hardcoding clinical rules', () => {
    expect(scoreBand(10, [{ value: 10, inclusive: true }])).toBe(0);
    expect(scoreBand(10, [{ value: 10, inclusive: false }])).toBe(1);
  });
});
