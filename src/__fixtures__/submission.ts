import type { SubmissionResponse } from '../services/types.js';

/** Shape and field names from the documented submission example. */
export function submissionResponse(status = 'PASS'): SubmissionResponse {
  return {
    success: true,
    message: 'Assessment submitted successfully',
    results: {
      score: 91.94,
      percentage: 92,
      status,
      breakdown: {
        high_risk: { score: 48, max: 50, correct: 20, submitted: 21, matches: 20 },
        fever: { score: 19 },
      },
    },
  };
}
