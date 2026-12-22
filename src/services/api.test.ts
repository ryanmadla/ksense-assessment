import { describe, expect, it, vi } from 'vitest';
import { HealthcareApi, HttpError, SubmissionResponseError } from './api.js';
import { generateAlerts } from '../core/alerts.js';
import { patient, rules } from '../__fixtures__/patients.js';
import { submissionResponse } from '../__fixtures__/submission.js';

function page(current: number, totalPages: number, data: unknown[] = [patient({ patient_id: `P00${current}` })]) {
  return Response.json({ data, pagination: { page: current, totalPages } });
}

function setup(responses: Array<Response | Error>, overrides: Partial<ConstructorParameters<typeof HealthcareApi>[0]> = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) {
    if (response instanceof Error) fetch.mockRejectedValueOnce(response);
    else fetch.mockResolvedValueOnce(response);
  }
  const sleep = vi.fn(async (_ms: number) => {});
  const api = new HealthcareApi({
    baseUrl: 'https://api.example.test/v1', apiKey: 'test-only-key', fetch, sleep,
    minRequestIntervalMs: 0, random: () => 0, ...overrides,
  });
  return { api, fetch, sleep };
}

describe('API client', () => {
  it.each([0, -1, 1.5, 21, NaN, Infinity])('rejects invalid pageSize %s before sending requests', pageSize => {
    expect(() => setup([], { pageSize })).toThrow(/pageSize/);
  });
  it.each([1, 20])('accepts pageSize %i and sends the requested limit', async pageSize => {
    const { api, fetch } = setup([page(1, 1)], { pageSize });
    await api.fetchAllPatients();
    expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get('limit')).toBe(String(pageSize));
  });
  it('authenticates and retrieves all pages under the base URL path', async () => {
    const { api, fetch } = setup([page(1, 2), page(2, 2)]);
    expect(await api.fetchAllPatients()).toHaveLength(2);
    const [url, options] = fetch.mock.calls[0]!;
    expect(String(url)).toBe('https://api.example.test/v1/patients?page=1&limit=10');
    expect(options?.headers).toMatchObject({ 'x-api-key': 'test-only-key' });
    expect(String(fetch.mock.calls[1]?.[0])).toContain('page=2');
  });
  it('paces requests proactively', async () => {
    const { api, sleep } = setup([page(1, 2), page(2, 2)], { minRequestIntervalMs: 1000, now: () => 0 });
    await api.fetchAllPatients();
    expect(sleep).toHaveBeenCalledWith(1000);
  });
  it.each([429, 500, 502, 503, 504])('retries HTTP %i', async status => {
    const { api, fetch, sleep } = setup([new Response(null, { status }), page(1, 1)]);
    expect(await api.fetchAllPatients()).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(500);
  });
  it('uses exponential backoff', async () => {
    const { api, sleep } = setup([new Response(null, { status: 503 }), new Response(null, { status: 503 }), page(1, 1)]);
    await api.fetchAllPatients();
    expect(sleep.mock.calls).toEqual([[500], [1000]]);
  });
  it('honors Retry-After seconds', async () => {
    const { api, sleep } = setup([new Response(null, { status: 429, headers: { 'retry-after': '3' } }), page(1, 1)]);
    await api.fetchAllPatients();
    expect(sleep).toHaveBeenCalledWith(3000);
  });
  it('honors Retry-After HTTP dates', async () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const { api, sleep } = setup([
      new Response(null, { status: 503, headers: { 'retry-after': 'Thu, 01 Jan 2026 00:00:05 GMT' } }), page(1, 1),
    ], { now: () => now });
    await api.fetchAllPatients();
    expect(sleep).toHaveBeenCalledWith(5000);
  });
  it('stops rather than retrying before a long Retry-After expires', async () => {
    const { api, fetch } = setup([new Response(null, { status: 429, headers: { 'retry-after': '300' } })]);
    await expect(api.fetchAllPatients()).rejects.toThrow('retry delay');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([400, 401, 403, 404])('does not retry HTTP %i', async status => {
    const { api, fetch } = setup([new Response(null, { status })]);
    await expect(api.fetchAllPatients()).rejects.toThrow(`HTTP ${status}`);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('bounds retry attempts', async () => {
    const { api, fetch } = setup(Array.from({ length: 3 }, () => new Response(null, { status: 503 })), { maxRetries: 2 });
    await expect(api.fetchAllPatients()).rejects.toThrow('503');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('retries network failures and timeouts', async () => {
    const { api, fetch } = setup([new TypeError('fetch failed'), new DOMException('timeout', 'TimeoutError'), page(1, 1)]);
    await api.fetchAllPatients();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });
  it.each([
    {}, { data: [], pagination: {} }, { data: [null], pagination: { page: 1, totalPages: 1 } },
    { data: [], pagination: { page: 1, totalPages: 2 } },
    { data: [], pagination: { page: 1, totalPages: '2' } },
    { data: [], pagination: { page: 1, totalPages: 1001 } },
  ])('rejects malformed or incomplete pages: %j', async body => {
    const { api } = setup([Response.json(body)], { maxRetries: 0 });
    await expect(api.fetchAllPatients()).rejects.toThrow();
  });
  it('recovers malformed GET JSON by retrying the same page with backoff', async () => {
    const { api, fetch, sleep } = setup([new Response('not json'), page(1, 1)]);
    expect(await api.fetchAllPatients()).toEqual([patient()]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(fetch.mock.calls[0]?.[0])).toBe(String(fetch.mock.calls[1]?.[0]));
    expect(sleep).toHaveBeenCalledWith(500);
  });
  it('bounds recovery of persistent malformed JSON', async () => {
    const { api, fetch } = setup(Array.from({ length: 3 }, () => new Response('not json')), { maxRetries: 2 });
    await expect(api.fetchAllPatients()).rejects.toThrow('Invalid or unreadable JSON');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('shares one retry budget across HTTP, JSON, and envelope failures', async () => {
    const { api, fetch, sleep } = setup([
      new Response(null, { status: 503 }), new Response('not json'), Response.json({ patients: [patient()] }), page(1, 1),
    ], { maxRetries: 2 });
    await expect(api.fetchAllPatients()).rejects.toThrow('pagination');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[500], [1000]]);
  });
  it('rejects undocumented patient-array aliases rather than guessing their meaning', async () => {
    const { api } = setup([Response.json({ patients: [patient()], pagination: { page: 1, totalPages: 1 } })], { maxRetries: 0 });
    await expect(api.fetchAllPatients()).rejects.toThrow('Invalid patient page');
  });
  it('recovers an inconsistent second page without losing or duplicating accepted records', async () => {
    const { api, fetch } = setup([
      page(1, 2), page(2, 3, [patient({ patient_id: 'bad-attempt' })]),
      page(2, 2, [patient({ patient_id: 'P002' }), patient({ patient_id: 'P003' })]),
    ]);
    expect((await api.fetchAllPatients()).map(row => row.patient_id)).toEqual(['P001', 'P002', 'P003']);
    expect(fetch.mock.calls.map(call => new URL(String(call[0])).searchParams.get('page'))).toEqual(['1', '2', '2']);
  });
  it('retries the whole malformed page without filtering out invalid records', async () => {
    const { api } = setup([page(1, 1, [patient(), null]), page(1, 1, [patient(), patient({ patient_id: 'P002' })])]);
    expect((await api.fetchAllPatients()).map(row => row.patient_id)).toEqual(['P001', 'P002']);
  });
  it('stops on a persistently invalid later page without returning a partial dataset', async () => {
    const { api, fetch } = setup([page(1, 2), page(1, 2), page(1, 2)], { maxRetries: 1 });
    await expect(api.fetchAllPatients()).rejects.toThrow('pagination');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('rejects a repeated page', async () => {
    const { api } = setup([page(1, 2), page(1, 2)], { maxRetries: 0 });
    await expect(api.fetchAllPatients()).rejects.toThrow('pagination');
  });
  it('rejects changing page counts', async () => {
    const { api } = setup([page(1, 2), page(2, 3)], { maxRetries: 0 });
    await expect(api.fetchAllPatients()).rejects.toThrow('changed');
  });
  it('checks the advertised total', async () => {
    const { api } = setup([Response.json({ data: [patient()], pagination: { page: 1, totalPages: 1, total: 2 } })], { maxRetries: 0 });
    await expect(api.fetchAllPatients()).rejects.toThrow('count');
  });
  it('does not POST during retrieval and evaluation', async () => {
    const { api, fetch } = setup([page(1, 1)]);
    generateAlerts(await api.fetchAllPatients(), rules);
    expect(fetch.mock.calls.every(call => call[1]?.method === 'GET')).toBe(true);
  });
  it('submits exactly the three alert arrays', async () => {
    const body = submissionResponse();
    const { api, fetch } = setup([Response.json(body)]);
    const alerts = generateAlerts([patient()], rules).alerts;
    expect(await api.submitAlerts(alerts)).toEqual({ httpStatus: 200, body });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify(alerts) });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('preserves failing assessment status and additional server feedback without inventing a pass threshold', async () => {
    const body = { ...submissionResponse('FAIL'), additional_feedback: { note: 'Review alert membership' } };
    const { api } = setup([Response.json(body)]);
    expect((await api.submitAlerts(generateAlerts([], rules).alerts)).body).toEqual(body);
  });
  it.each([
    null, {}, { success: false, message: 'No attempts remaining' },
    { ...submissionResponse(), success: 'true' },
    { ...submissionResponse(), message: null },
    { ...submissionResponse(), results: null },
    { ...submissionResponse(), results: { ...submissionResponse().results, score: '91.94' } },
    { ...submissionResponse(), results: { ...submissionResponse().results, percentage: null } },
    { ...submissionResponse(), results: { ...submissionResponse().results, status: '' } },
    { ...submissionResponse(), results: { ...submissionResponse().results, breakdown: [] } },
    { ...submissionResponse(), results: { ...submissionResponse().results, breakdown: {} } },
    { ...submissionResponse(), results: { ...submissionResponse().results, breakdown: { high_risk: { score: '48' } } } },
    { ...submissionResponse(), results: { ...submissionResponse().results, breakdown: { high_risk: { score: 48, max: '50' } } } },
  ])('rejects invalid or unsuccessful POST feedback without retrying: %j', async body => {
    const { api, fetch } = setup([Response.json(body)]);
    const error = await api.submitAlerts(generateAlerts([], rules).alerts).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(SubmissionResponseError);
    expect(error).toMatchObject({ httpStatus: 200, body });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([new Response('not json'), new Response(null, { status: 204 })])('rejects missing or malformed POST JSON without retrying', async response => {
    const { api, fetch } = setup([response]);
    await expect(api.submitAlerts(generateAlerts([], rules).alerts)).rejects.toThrow('attempt may have been recorded');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('preserves malformed POST response text on the error without exposing it in the message', async () => {
    const { api } = setup([new Response('invalid feedback with private details')]);
    const error = await api.submitAlerts(generateAlerts([], rules).alerts).catch((error: unknown) => error);
    expect(error).toMatchObject({ body: 'invalid feedback with private details' });
    expect((error as Error).message).not.toContain('private details');
  });
  it('rejects nonfinite assessment values in otherwise valid JSON', async () => {
    const text = JSON.stringify(submissionResponse()).replace('91.94', '1e999');
    const { api, fetch } = setup([new Response(text)]);
    await expect(api.submitAlerts(generateAlerts([], rules).alerts)).rejects.toBeInstanceOf(SubmissionResponseError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('preserves an HTTP submission failure body without retrying or exposing it in the message', async () => {
    const body = { message: 'No attempts remaining', private_detail: 'test-only-key' };
    const { api, fetch } = setup([Response.json(body, { status: 429 })]);
    const error = await api.submitAlerts(generateAlerts([], rules).alerts).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 429, body });
    expect((error as Error).message).not.toContain('test-only-key');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([429, 500, 503])('never retries a submission after HTTP %i', async status => {
    const { api, fetch } = setup([new Response(null, { status })]);
    await expect(api.submitAlerts(generateAlerts([], rules).alerts)).rejects.toThrow(`HTTP ${status}`);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does not retry a submission when its network outcome is unknown', async () => {
    const { api, fetch } = setup([new TypeError('fetch failed')]);
    await expect(api.submitAlerts(generateAlerts([], rules).alerts)).rejects.toThrow('outcome may be unknown');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('rejects cross-origin endpoints before sending the API key', () => {
    expect(() => setup([], { patientsPath: 'https://other.example.test/patients' })).toThrow('origin');
    expect(() => setup([], { patientsPath: '//other.example.test/patients' })).toThrow('origin');
  });
});
