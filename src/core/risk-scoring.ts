import type { Boundary, PatientScore, ScoringRules, ValidatedPatient } from './types.js';

/** Rules transcribed from the assessment instructions; temperature is Fahrenheit. */
export const SCORING_RULES: ScoringRules = {
  systolic: [
    { value: 120, inclusive: false },
    { value: 130, inclusive: false },
    { value: 140, inclusive: false },
  ],
  diastolic: [
    { value: 80, inclusive: false },
    { value: 80, inclusive: false },
    { value: 90, inclusive: false },
  ],
  temperature: [{ value: 99.5, inclusive: true }, { value: 101, inclusive: false }],
  age: [{ value: 40, inclusive: false }, { value: 65, inclusive: true }],
  invalidFieldScore: 0,
  highRiskMinimum: 4,
  feverMinimum: 99.6,
};

export function scoreBand(value: number, boundaries: readonly Boundary[]): number {
  const index = boundaries.findIndex(boundary => boundary.inclusive
    ? value <= boundary.value : value < boundary.value);
  return index === -1 ? boundaries.length : index;
}

export function scorePatient(patient: ValidatedPatient, rules: ScoringRules): PatientScore {
  const bloodPressure = patient.bloodPressure === null ? rules.invalidFieldScore : Math.max(
    scoreBand(patient.bloodPressure.systolic, rules.systolic),
    scoreBand(patient.bloodPressure.diastolic, rules.diastolic),
  );
  const temperature = patient.temperature === null ? rules.invalidFieldScore
    : scoreBand(patient.temperature, rules.temperature);
  const age = patient.age === null ? rules.invalidFieldScore : scoreBand(patient.age, rules.age);
  return { bloodPressure, temperature, age, total: bloodPressure + temperature + age };
}
