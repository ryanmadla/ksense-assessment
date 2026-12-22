import { describe, expect, it } from 'vitest';
import { generateAlerts } from './alerts.js';
import { patient, rules } from '../__fixtures__/patients.js';

describe('alert generation', () => {
  it('creates overlapping lists and preserves patient order', () => {
    const result = generateAlerts([
      patient(),
      patient({ patient_id: 'P002', blood_pressure: '150/90', age: 41 }),
      patient({ patient_id: 'P003', temperature: 99.6 }),
      patient({ patient_id: 'P004', blood_pressure: 'bad', temperature: 102, age: 70 }),
    ], rules);
    expect(result.alerts).toEqual({
      high_risk_patients: ['P002', 'P004'],
      fever_patients: ['P003', 'P004'],
      data_quality_issues: ['P004'],
    });
    expect(result.patientCount).toBe(4);
    expect(result.diagnostics).toEqual([{ patientId: 'P004', issues: ['Missing or invalid blood_pressure'] }]);
  });
  it('includes exact alert thresholds and excludes values immediately below', () => {
    const result = generateAlerts([
      patient({ patient_id: 'below', blood_pressure: '140/70', temperature: 99.5 }),
      patient({ patient_id: 'equal', blood_pressure: '140/70', temperature: 99.6 }),
    ], rules);
    expect(result.alerts.high_risk_patients).toEqual(['equal']);
    expect(result.alerts.fever_patients).toEqual(['equal']);
  });
  it('adds a patient to the quality list once for multiple invalid fields', () => {
    const result = generateAlerts([{ patient_id: 'P001' }], rules);
    expect(result.alerts.data_quality_issues).toEqual(['P001']);
    expect(result.alerts.high_risk_patients).toEqual([]);
    expect(result.alerts.fever_patients).toEqual([]);
    expect(result.diagnostics[0]?.issues).toHaveLength(3);
  });
  it('uses threshold scores for numeric measurements without creating physiological quality issues', () => {
    const result = generateAlerts([
      patient({ patient_id: ' P001 ', blood_pressure: '80/120', temperature: 0, age: 40.5 }),
      patient({ patient_id: 'P002', blood_pressure: '-1/-2', temperature: '-5', age: '-1' }),
      patient({ patient_id: 'P003', blood_pressure: '0/90', temperature: '99.6', age: '65.5' }),
    ], rules);
    expect(result.alerts).toEqual({
      high_risk_patients: [' P001 ', 'P003'],
      fever_patients: ['P003'],
      data_quality_issues: [],
    });
    expect(result.diagnostics).toEqual([]);
  });
  it('preserves the original ID in every alert list and diagnostic', () => {
    const result = generateAlerts([
      patient({ patient_id: '\tP001 ', blood_pressure: 'malformed', temperature: 102, age: 70.5 }),
    ], rules);
    expect(result.alerts).toEqual({
      high_risk_patients: ['\tP001 '], fever_patients: ['\tP001 '], data_quality_issues: ['\tP001 '],
    });
    expect(result.diagnostics).toEqual([{ patientId: '\tP001 ', issues: ['Missing or invalid blood_pressure'] }]);
  });
  it('treats distinct IDs as distinct without trimming them', () => {
    const result = generateAlerts([
      patient({ patient_id: 'P001', temperature: 102 }),
      patient({ patient_id: ' P001 ', temperature: 102 }),
    ], rules);
    expect(result.alerts.fever_patients).toEqual(['P001', ' P001 ']);
  });
  it.each(['', ' ', '\t\n'])('rejects blank ID %j before generating alerts', patient_id => {
    expect(() => generateAlerts([patient({ patient_id })], rules)).toThrow('patient_id');
  });
  it('rejects missing IDs rather than silently dropping patients', () => {
    expect(() => generateAlerts([{}], rules)).toThrow('patient_id');
  });
  it('rejects duplicate IDs rather than silently hiding inconsistent records', () => {
    expect(() => generateAlerts([patient(), patient()], rules)).toThrow('Duplicate');
  });
});
