import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { patient } from './__fixtures__/patients.js';
import { submissionResponse } from './__fixtures__/submission.js';

const run = promisify(execFile);
const entrypoint = resolve('dist/index.js');

it('evaluates without a POST, then submits exactly the reviewed snapshot', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'ksense-cli-'));
  let posts = 0;
  let gets = 0;
  let submitted: unknown;
  const server = createServer(async (request, response) => {
    expect(request.headers['x-api-key']).toBe('test-only-key');
    response.setHeader('content-type', 'application/json');
    if (request.method === 'GET' && request.url?.startsWith('/patients?')) {
      gets++;
      response.end(JSON.stringify({ data: [patient({ temperature: 102, age: 70 })], pagination: { page: 1, totalPages: 1, total: 1 } }));
    } else if (request.method === 'POST' && request.url === '/submit-assessment') {
      posts++;
      let body = '';
      for await (const chunk of request) body += String(chunk);
      submitted = JSON.parse(body);
      response.end(JSON.stringify(submissionResponse()));
    } else {
      response.statusCode = 404;
      response.end('{}');
    }
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not start');
    const options = {
      cwd: directory,
      env: { ...process.env, API_BASE_URL: `http://127.0.0.1:${address.port}`, API_KEY: 'test-only-key', API_KEY_HEADER: 'x-api-key' },
    };
    const evaluation = await run(process.execPath, [entrypoint, 'evaluate'], options);
    expect(evaluation.stdout).toContain('Evaluated 1 patients');
    expect(posts).toBe(0);
    const snapshot = JSON.parse(await readFile(resolve(directory, '.local/evaluation.json'), 'utf8'));
    expect(snapshot.alerts).toEqual({ high_risk_patients: ['P001'], fever_patients: ['P001'], data_quality_issues: [] });
    expect(snapshot).not.toHaveProperty('apiKey');
    const submission = await run(process.execPath, [entrypoint, 'submit'], options);
    expect(submission.stdout).toContain('HTTP 200');
    expect(submission.stdout).toContain('Assessment score: 91.94; percentage: 92%; status: "PASS"');
    expect(submission.stdout).toContain('"high_risk"');
    expect(submission.stdout).toContain('"matches": 20');
    expect(submitted).toEqual(snapshot.alerts);
    expect(posts).toBe(1);
    expect(gets).toBe(1);

    snapshot.rules.feverMinimum = 100;
    await writeFile(resolve(directory, '.local/evaluation.json'), JSON.stringify(snapshot));
    await expect(run(process.execPath, [entrypoint, 'submit'], options)).rejects.toThrow('Scoring rules changed');
    expect(posts).toBe(1);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}, 10_000);
