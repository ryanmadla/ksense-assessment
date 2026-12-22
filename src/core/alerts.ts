import { scorePatient } from './risk-scoring.js';
import { validatePatient } from './validation.js';
import type { Alerts, Patient, ScoringRules } from './types.js';

export interface Evaluation {
  alerts: Alerts;
  diagnostics: { patientId: string | null; issues: string[] }[];
  patientCount: number;
}

export function generateAlerts(patients: Patient[], rules: ScoringRules): Evaluation {
  const alerts: Alerts = { high_risk_patients: [], fever_patients: [], data_quality_issues: [] };
  const diagnostics: Evaluation['diagnostics'] = [];
  const seen = new Set<string>();
  for (const raw of patients) {
    const patient = validatePatient(raw);
    if (patient.id === null) {
      // An unidentified record cannot be represented in the required alert arrays.
      throw new Error('A patient has no usable patient_id; evaluation cannot be submitted.');
    }
    if (seen.has(patient.id)) throw new Error(`Duplicate patient_id: ${patient.id}`);
    seen.add(patient.id);
    const score = scorePatient(patient, rules);
    if (score.total >= rules.highRiskMinimum) alerts.high_risk_patients.push(patient.id);
    if (patient.temperature !== null && patient.temperature >= rules.feverMinimum) {
      alerts.fever_patients.push(patient.id);
    }
    if (patient.issues.length) {
      alerts.data_quality_issues.push(patient.id);
      diagnostics.push({ patientId: patient.id, issues: patient.issues });
    }
  }
  return { alerts, diagnostics, patientCount: patients.length };
}
