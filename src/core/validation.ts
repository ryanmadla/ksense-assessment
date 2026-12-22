import type { BloodPressure, Patient, ValidatedPatient } from './types.js';

// Numeric-string grammar is an explicit parsing assumption; see README.
const DECIMAL = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

export function parseNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !DECIMAL.test(value.trim())) return null;
  const number = Number(value.trim());
  return Number.isFinite(number) ? number : null;
}

export function parseBloodPressure(value: unknown): BloodPressure | null {
  if (typeof value !== 'string') return null;
  const components = value.split('/');
  if (components.length !== 2) return null;
  const systolic = parseNumber(components[0]);
  const diastolic = parseNumber(components[1]);
  // The assessment specifies numeric components, not physiological ranges or ordering.
  if (systolic === null || diastolic === null) return null;
  return { systolic, diastolic };
}

export function validatePatient(patient: Patient): ValidatedPatient {
  const issues: string[] = [];
  const id = typeof patient.patient_id === 'string' && patient.patient_id.trim()
    ? patient.patient_id : null;
  if (!id) issues.push('Missing or invalid patient_id');
  const bloodPressure = parseBloodPressure(patient.blood_pressure);
  if (!bloodPressure) issues.push('Missing or invalid blood_pressure');
  const temperature = parseNumber(patient.temperature);
  if (temperature === null) issues.push('Missing or invalid temperature');
  const age = parseNumber(patient.age);
  if (age === null) issues.push('Missing or invalid age');
  return { id, bloodPressure, temperature, age, issues };
}
