import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

export function loadConfig(overrides = {}) {
  const host = overrides.host ?? process.env.HOST ?? '127.0.0.1';
  const simulatorPort = overrides.simulatorPort ?? Number(process.env.SIMULATOR_PORT ?? 4001);

  return {
    rootDir: overrides.rootDir ?? ROOT_DIR,
    host,
    port: overrides.port ?? Number(process.env.PORT ?? 3000),
    simulatorPort,
    simulatorUrl: overrides.simulatorUrl ?? process.env.SIMULATOR_URL ?? `http://${host}:${simulatorPort}`,
    dbPath: overrides.dbPath ?? process.env.DB_PATH ?? path.join(ROOT_DIR, 'data', 'marketplace.sqlite'),
    jwtSecret: overrides.jwtSecret ?? process.env.JWT_SECRET ?? 'dev-jwt-secret',
    webhookSecret: overrides.webhookSecret ?? process.env.WEBHOOK_SECRET ?? 'dev-webhook-secret',
    tokenTtlSeconds: overrides.tokenTtlSeconds ?? Number(process.env.TOKEN_TTL_SECONDS ?? 86400),
    ext: {
      maxRetries: 3,
      baseDelayMs: 120,
      maxDelayMs: 1200,
      timeoutMs: 800,
      circuitFailureThreshold: 5,
      circuitResetMs: 5000,
      ...(overrides.ext ?? {}),
    },
  };
}
