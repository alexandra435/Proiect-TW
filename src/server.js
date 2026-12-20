import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDatabase } from '../scripts/seed.js';
import { createMarketplaceApp } from './app.js';
import { loadConfig } from './config.js';

export async function startApiServer(overrides = {}) {
  const config = loadConfig(overrides);
  const app = createMarketplaceApp(config);
  const seedSummary = seedDatabase(app.db, { reset: false });

  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(config.port, config.host, resolve);
  });

  const port = app.server.address()?.port ?? config.port;
  const baseUrl = `http://${config.host}:${port}`;
  console.log(`[API] Ruleaza pe ${baseUrl} (${seedSummary.products} produse, ${seedSummary.orders} comenzi)`);
  return { app, seedSummary, baseUrl };
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const { app } = await startApiServer();
  const stop = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
