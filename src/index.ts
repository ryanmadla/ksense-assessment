import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { HealthcareApi } from './services/api.js';
import { generateAlerts } from './core/alerts.js';
import { SCORING_RULES } from './core/risk-scoring.js';
import { loadConfig } from './config/environment.js';

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command !== 'evaluate' && command !== 'submit') throw new Error('Usage: index.js evaluate|submit');
  const api = new HealthcareApi(loadConfig());

  if (command === 'evaluate') {
    const patients = await api.fetchAllPatients();
    if (patients.length === 0) throw new Error('No patients returned; no results were generated');
    const evaluation = generateAlerts(patients, SCORING_RULES);
    await mkdir('.local', { recursive: true, mode: 0o700 });
    await writeFile('.local/evaluation.json', JSON.stringify({
      generatedAt: new Date().toISOString(), rules: SCORING_RULES, patients, ...evaluation,
    }, null, 2) + '\n', { mode: 0o600 });
    console.log(`Evaluated ${evaluation.patientCount} patients.`);
    console.log(`High risk: ${evaluation.alerts.high_risk_patients.length}; fever: ${evaluation.alerts.fever_patients.length}; data quality: ${evaluation.alerts.data_quality_issues.length}.`);
    console.log('Review .local/evaluation.json. No submission was made.');
    return;
  }

  // Recompute from the reviewed snapshot; never POST a hand-edited alerts object.
  const snapshot: unknown = JSON.parse(await readFile('.local/evaluation.json', 'utf8'));
  if (!snapshot || typeof snapshot !== 'object' || !('rules' in snapshot) || !('patients' in snapshot)
    || !Array.isArray(snapshot.patients) || !snapshot.patients.length
    || !snapshot.patients.every(patient => patient && typeof patient === 'object' && !Array.isArray(patient))) {
    throw new Error('Invalid evaluation snapshot; run evaluate first');
  }
  if (JSON.stringify(snapshot.rules) !== JSON.stringify(SCORING_RULES)) {
    throw new Error('Scoring rules changed since evaluation; run evaluate and review again');
  }
  const evaluation = generateAlerts(snapshot.patients, SCORING_RULES);
  if (!('alerts' in snapshot) || JSON.stringify(snapshot.alerts) !== JSON.stringify(evaluation.alerts)) {
    throw new Error('Saved alerts do not match the patient snapshot; run evaluate and review again');
  }
  const receipt = await api.submitAlerts(evaluation.alerts);
  console.log(`Submission received HTTP ${receipt.httpStatus}. POST was attempted once, with no retries.`);
  const { score, percentage, status, breakdown } = receipt.body.results;
  console.log(`Assessment score: ${score}; percentage: ${percentage}%; status: ${JSON.stringify(status)}.`);
  console.log(`Breakdown: ${JSON.stringify(breakdown, null, 2)}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Unexpected application error');
  process.exitCode = 1;
});
