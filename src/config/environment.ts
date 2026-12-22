export interface AppConfig {
  baseUrl: string;
  apiKey: string;
  apiKeyHeader: string;
}

/** Node loads .env via --env-file; this module reads the resulting environment. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const baseUrl = env.API_BASE_URL;
  const apiKey = env.API_KEY;
  if (!baseUrl || !apiKey) throw new Error('Set API_BASE_URL and API_KEY in .env');
  return { baseUrl, apiKey, apiKeyHeader: env.API_KEY_HEADER ?? 'x-api-key' };
}
