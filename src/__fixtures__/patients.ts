import type { Patient } from '../core/types.js';
export { SCORING_RULES as rules } from '../core/risk-scoring.js';

export function patient(overrides: Partial<Patient> = {}): Patient {
  return { patient_id: 'P001', blood_pressure: '110/70', temperature: 98.6, age: 30, ...overrides };
}
