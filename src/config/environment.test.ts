import { describe, expect, it } from 'vitest';
import { loadConfig } from './environment.js';

describe('environment configuration', () => {
  it('loads API settings with the default authentication header', () => {
    expect(loadConfig({ API_BASE_URL: 'https://api.example.test', API_KEY: 'test-only-key' })).toEqual({
      baseUrl: 'https://api.example.test', apiKey: 'test-only-key', apiKeyHeader: 'x-api-key',
    });
  });

  it('preserves a custom authentication header', () => {
    const config = loadConfig({
      API_BASE_URL: 'http://localhost:1234', API_KEY: 'Bearer test-only-key', API_KEY_HEADER: 'authorization',
    });
    expect(config.apiKeyHeader).toBe('authorization');
    expect(config.apiKey).toBe('Bearer test-only-key');
  });

  it.each([
    {},
    { API_BASE_URL: 'https://api.example.test' },
    { API_KEY: 'test-only-key' },
    { API_BASE_URL: '', API_KEY: 'test-only-key' },
    { API_BASE_URL: 'https://api.example.test', API_KEY: '' },
  ])('rejects missing required environment values: %j', env => {
    expect(() => loadConfig(env)).toThrow('Set API_BASE_URL and API_KEY in .env');
  });
});
