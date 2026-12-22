export interface AssessmentBreakdown {
  score: number;
  max?: number;
  correct?: number;
  submitted?: number;
  matches?: number;
  [key: string]: unknown;
}

/** The documented successful POST response; additional server fields are preserved. */
export interface SubmissionResponse {
  success: true;
  message: string;
  results: {
    score: number;
    percentage: number;
    status: string;
    breakdown: Record<string, AssessmentBreakdown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface SubmissionReceipt {
  httpStatus: number;
  body: SubmissionResponse;
}
