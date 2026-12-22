import { describe, expect, it } from 'vitest';
import { parseBloodPressure, parseNumber, validatePatient } from './validation.js';
import { patient } from '../__fixtures__/patients.js';

describe('numeric validation', () => {
  it.each([undefined, null, '', ' ', 'N/A', '98.6F', '40years', true, [], {}, NaN, Infinity, -Infinity, 'NaN', 'Infinity', '9'.repeat(400)])(
    'rejects missing or malformed value %j', value => expect(parseNumber(value)).toBeNull(),
  );
  it.each([[0, 0], [-1, -1], [70.5, 70.5], [Number.MAX_VALUE, Number.MAX_VALUE], [' 40 ', 40], ['98.6', 98.6], ['.5', 0.5], ['-1.5', -1.5], ['+120', 120]])(
    'normalizes %j', (input, expected) => expect(parseNumber(input)).toBe(expected),
  );
  it.each(['0x40', '1e2', '100.', '1,000', '1 00'])('rejects strings outside the documented decimal parsing assumption: %s', value => {
    expect(parseNumber(value)).toBeNull();
  });
});

describe('blood pressure validation', () => {
  it('accepts whitespace around slash-separated numeric components', () => {
    expect(parseBloodPressure(' 120 / 80 ')).toEqual({ systolic: 120, diastolic: 80 });
  });
  it.each([undefined, null, '', 120, '120', '/', '/80', '120/', '120/ ', '120/80/70', '120/abc', 'NaN/80', '120/Infinity', `${'9'.repeat(400)}/80`, '120/80mmHg', '120//80']) (
    'rejects %j', value => expect(parseBloodPressure(value)).toBeNull(),
  );
  it.each([
    ['120.5/80', 120.5, 80], ['-120/80', -120, 80], ['0/80', 0, 80],
    ['80/120', 80, 120], ['80/80', 80, 80], ['120/0', 120, 0],
    [' -1.5 / +.5 ', -1.5, 0.5], ['9007199254740992/80', 9007199254740992, 80],
  ])('accepts numeric BP %s without undocumented range or ordering restrictions', (value, systolic, diastolic) => {
    expect(parseBloodPressure(value)).toEqual({ systolic, diastolic });
  });
});

describe('patient validation', () => {
  it('accepts zero age and numeric strings', () => {
    expect(validatePatient(patient({ age: '0', temperature: ' 98.6 ' })).issues).toEqual([]);
  });
  it.each(['unknown', null, undefined, '', ' ', '40years', NaN, Infinity, -Infinity])('rejects invalid age %j', age => {
    expect(validatePatient(patient({ age })).issues).toContain('Missing or invalid age');
  });
  it.each(['hot', null, undefined, '', ' ', '98.6F', NaN, Infinity, -Infinity])('rejects invalid temperature %j', temperature => {
    expect(validatePatient(patient({ temperature })).issues).toContain('Missing or invalid temperature');
  });
  it.each([-1, 0, 2.5, 40.5, 65.5, 9007199254740992, Number.MAX_VALUE, '-1', '70.5'])('accepts finite numeric age %j', age => {
    const validated = validatePatient(patient({ age }));
    expect(validated.age).toBe(Number(age));
    expect(validated.issues).toEqual([]);
  });
  it.each([-1, 0, '-1', '0'])('accepts finite numeric temperature %j', temperature => {
    const validated = validatePatient(patient({ temperature }));
    expect(validated.temperature).toBe(Number(temperature));
    expect(validated.issues).toEqual([]);
  });
  it.each([undefined, null, '', ' ', '\t\n', 123])('explicitly rejects missing, blank, or non-string ID %j', patient_id => {
    const validated = validatePatient(patient({ patient_id }));
    expect(validated.id).toBeNull();
    expect(validated.issues).toEqual(['Missing or invalid patient_id']);
  });
  it.each(['P001', ' P001 ', '\tP001\n'])('preserves nonblank ID %j exactly', patient_id => {
    const validated = validatePatient(patient({ patient_id }));
    expect(validated.id).toBe(patient_id);
    expect(validated.issues).toEqual([]);
  });
  it('reports every missing field', () => {
    expect(validatePatient({}).issues).toHaveLength(4);
  });
  it('does not mutate the original patient', () => {
    const raw = Object.freeze(patient({ age: '30', patient_id: ' P001 ' }));
    expect(validatePatient(raw).id).toBe(' P001 ');
    expect(raw.age).toBe('30');
  });
});
