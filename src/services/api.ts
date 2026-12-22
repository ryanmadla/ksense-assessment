import type { Alerts, Patient } from '../core/types.js';
import type { SubmissionReceipt, SubmissionResponse } from './types.js';

interface ApiOptions {
  baseUrl: string;
  apiKey: string;
  apiKeyHeader?: string;
  patientsPath?: string;
  submissionPath?: string;
  pageSize?: number;
  maxRetries?: number;
  timeoutMs?: number;
  minRequestIntervalMs?: number;
  maxRetryDelayMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

export class HttpError extends Error {
  constructor(public readonly status: number, public readonly body?: unknown) {
    super(`API request failed with HTTP ${status}`);
  }
}

class PatientPageError extends Error {}

export class SubmissionResponseError extends Error {
  constructor(public readonly httpStatus: number, public readonly body: unknown) {
    super(`Submission received HTTP ${httpStatus}, but its assessment feedback is invalid or unsuccessful. The attempt may have been recorded; check the assessment before submitting again. No POST retry was made.`);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isSubmissionResponse(value: unknown): value is SubmissionResponse {
  if (!isObject(value) || value.success !== true || typeof value.message !== 'string'
    || !isObject(value.results)) return false;
  const results = value.results;
  if (!isFiniteNumber(results.score) || !isFiniteNumber(results.percentage)
    || typeof results.status !== 'string' || !results.status.trim()
    || !isObject(results.breakdown) || !Object.keys(results.breakdown).length) return false;
  return Object.values(results.breakdown).every(entry => isObject(entry)
    && isFiniteNumber(entry.score)
    && ['max', 'correct', 'submitted', 'matches'].every(key => !(key in entry) || isFiniteNumber(entry[key])));
}

export class HealthcareApi {
  private readonly options: Required<ApiOptions>;
  private nextRequestAt = 0;

  constructor(options: ApiOptions) {
    const base = new URL(options.baseUrl);
    if (!options.apiKey.trim()) throw new Error('API_KEY is required');
    if (base.username || base.password || base.search || base.hash
      || (base.protocol !== 'https:' && !(base.protocol === 'http:'
        && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)))) {
      throw new Error('API_BASE_URL must use HTTPS (HTTP is allowed for localhost)');
    }
    this.options = {
      apiKeyHeader: 'x-api-key', patientsPath: '/patients', submissionPath: '/submit-assessment',
      pageSize: 10, maxRetries: 4, timeoutMs: 15_000, minRequestIntervalMs: 1_000,
      maxRetryDelayMs: 120_000, fetch: globalThis.fetch,
      sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), now: Date.now, random: Math.random,
      ...options,
    };
    for (const [name, value] of Object.entries({
      pageSize: this.options.pageSize, timeoutMs: this.options.timeoutMs,
      maxRetryDelayMs: this.options.maxRetryDelayMs,
    })) {
      if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid ${name}`);
    }
    if (this.options.pageSize > 20) throw new Error('pageSize must not exceed the documented maximum of 20');
    if (!Number.isSafeInteger(this.options.maxRetries) || this.options.maxRetries < 0
      || !Number.isFinite(this.options.minRequestIntervalMs) || this.options.minRequestIntervalMs < 0) {
      throw new Error('Invalid retry or request interval setting');
    }
    // Reject cross-origin endpoints before any credentials are sent.
    this.endpoint(this.options.patientsPath);
    this.endpoint(this.options.submissionPath);
  }

  private endpoint(path: string): URL {
    const base = new URL(this.options.baseUrl.replace(/\/?$/, '/'));
    const url = new URL(path.replace(/^\/(?!\/)/, ''), base);
    if (url.origin !== base.origin || url.username || url.password || url.hash) {
      throw new Error('API endpoints must stay on the configured origin');
    }
    return url;
  }

  private async pace(): Promise<void> {
    const delay = this.nextRequestAt - this.options.now();
    if (delay > 0) await this.options.sleep(delay);
    this.nextRequestAt = this.options.now() + this.options.minRequestIntervalMs;
  }

  private retryDelay(response: Response | undefined, attempt: number): number {
    const retryAfter = response?.headers.get('retry-after');
    let requested = 0;
    if (retryAfter !== null && retryAfter !== undefined) {
      requested = /^\d+(?:\.\d+)?$/.test(retryAfter.trim())
        ? Number(retryAfter) * 1_000 : Date.parse(retryAfter) - this.options.now();
      if (!Number.isFinite(requested)) requested = 0;
    }
    const backoff = 500 * 2 ** attempt + this.options.random() * 250;
    const delay = Math.max(0, requested, backoff);
    if (delay > this.options.maxRetryDelayMs) {
      throw new Error('Server requested a retry delay beyond the configured limit; try again later.');
    }
    return delay;
  }

  private async readSubmissionBody(response: Response): Promise<unknown> {
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new SubmissionResponseError(response.status, undefined);
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      // Preserve malformed feedback for diagnosis without echoing server content.
      return text;
    }
  }

  private async request<T>(url: URL, parse: (response: Response) => Promise<T>, payload?: Alerts): Promise<T> {
    const isPost = payload !== undefined;
    const retries = isPost ? 0 : this.options.maxRetries;
    for (let attempt = 0; ; attempt++) {
      await this.pace();
      let response: Response;
      try {
        response = await this.options.fetch(url, {
          method: isPost ? 'POST' : 'GET',
          headers: {
            accept: 'application/json', [this.options.apiKeyHeader]: this.options.apiKey,
            ...(isPost ? { 'content-type': 'application/json' } : {}),
          },
          ...(isPost ? { body: JSON.stringify(payload) } : {}),
          signal: AbortSignal.timeout(this.options.timeoutMs),
          redirect: 'error',
        });
      } catch (error) {
        if (isPost) throw new Error('Submission request failed; its outcome may be unknown. Check the API before submitting again.');
        const retryable = error instanceof TypeError
          || (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name));
        if (!retryable || attempt >= retries) throw new Error('API request failed after retries');
        await this.options.sleep(this.retryDelay(undefined, attempt));
        continue;
      }
      if (response.ok) {
        try {
          return await parse(response);
        } catch (error) {
          // GET parsing and consistency failures share the HTTP/network retry budget.
          if (isPost || !(error instanceof PatientPageError) || attempt >= retries) throw error;
          await this.options.sleep(this.retryDelay(response, attempt));
          continue;
        }
      }
      if (isPost) throw new HttpError(response.status, await this.readSubmissionBody(response));
      const retryable = [429, 500, 502, 503, 504].includes(response.status);
      await response.body?.cancel();
      if (!retryable || attempt >= retries) throw new HttpError(response.status);
      await this.options.sleep(this.retryDelay(response, attempt));
    }
  }

  async fetchAllPatients(): Promise<Patient[]> {
    const patients: Patient[] = [];
    let expectedPages: number | undefined;
    let expectedTotal: number | undefined;
    for (let page = 1; page <= 1_000; page++) {
      const url = this.endpoint(this.options.patientsPath);
      url.searchParams.set('page', String(page));
      url.searchParams.set('limit', String(this.options.pageSize));
      const result = await this.request(url, async response => {
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          throw new PatientPageError(`Invalid or unreadable JSON on patient page ${page}`);
        }
        if (!isObject(body) || !isObject(body.pagination)) throw new PatientPageError(`Invalid pagination response on page ${page}`);
        const rows = body.data;
        const pagination = body.pagination;
        if (!Array.isArray(rows) || !rows.every(isObject)
          || pagination.page !== page || !Number.isSafeInteger(pagination.totalPages)
          || (pagination.totalPages as number) < page || (pagination.totalPages as number) > 1_000) {
          throw new PatientPageError(`Invalid patient page or pagination metadata on page ${page}`);
        }
        const totalPages = pagination.totalPages as number;
        if (expectedPages !== undefined && expectedPages !== totalPages) {
          throw new PatientPageError('Pagination changed during retrieval; refusing an incomplete dataset');
        }
        let total = expectedTotal;
        if (pagination.total !== undefined) {
          if (!Number.isSafeInteger(pagination.total) || (pagination.total as number) < 0
            || (expectedTotal !== undefined && expectedTotal !== pagination.total)) {
            throw new PatientPageError('Invalid or inconsistent patient total');
          }
          total = pagination.total as number;
        }
        if (!rows.length && (page < totalPages || totalPages > 1)) throw new PatientPageError('Unexpected empty page');
        if (total !== undefined && (patients.length + rows.length > total
          || (page === totalPages && patients.length + rows.length !== total))) {
          throw new PatientPageError('Retrieved patient count does not match pagination total');
        }
        return { rows, totalPages, total };
      });
      // Commit once, only after the entire page and its metadata have been validated.
      expectedPages = result.totalPages;
      expectedTotal = result.total;
      patients.push(...result.rows);
      if (page === result.totalPages) return patients;
    }
    throw new Error('Pagination exceeded the safety limit');
  }

  async submitAlerts(alerts: Alerts): Promise<SubmissionReceipt> {
    return this.request(this.endpoint(this.options.submissionPath), async response => {
      const body = await this.readSubmissionBody(response);
      if (!isSubmissionResponse(body)) throw new SubmissionResponseError(response.status, body);
      return { httpStatus: response.status, body };
    }, alerts);
  }
}
