export interface Patient {
  patient_id?: unknown;
  blood_pressure?: unknown;
  temperature?: unknown;
  age?: unknown;
  [key: string]: unknown;
}

export interface BloodPressure {
  systolic: number;
  diastolic: number;
}

export interface ValidatedPatient {
  id: string | null;
  bloodPressure: BloodPressure | null;
  temperature: number | null;
  age: number | null;
  issues: string[];
}

/** Each boundary is the upper end of a score band, starting with score zero. */
export interface Boundary {
  value: number;
  inclusive: boolean;
}

export interface ScoringRules {
  systolic: [Boundary, Boundary, Boundary];
  diastolic: [Boundary, Boundary, Boundary];
  temperature: [Boundary, Boundary];
  age: [Boundary, Boundary];
  invalidFieldScore: 0;
  highRiskMinimum: number;
  feverMinimum: number;
}

export interface PatientScore {
  bloodPressure: number;
  temperature: number;
  age: number;
  total: number;
}

export interface Alerts {
  high_risk_patients: string[];
  fever_patients: string[];
  data_quality_issues: string[];
}
