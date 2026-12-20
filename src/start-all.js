import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDatabase } from '../scripts/seed.js';
import { createMarketplaceApp } from './app.js';
import { loadConfig } from './config.js';
import { createSimulatorApp } from './simulator/app.js';

const listen = (server, port, host) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

export async function startAll(overrides = {}) {
  const config = loadConfig(overrides);
  const simulator = createSimulatorApp({
    webhookSecret: config.webhookSecret,
    defaultCallbackUrl: `http://${config.host}:${config.port}/api/webhooks/delivery`,
  });

  await listen(simulator.server, config.simulatorPort, config.host);
  const simulatorPort = simulator.server.address()?.port ?? config.simulatorPort;
  const simulatorUrl = `http://${config.host}:${simulatorPort}`;

  const app = createMarketplaceApp({ ...config, simulatorPort, simulatorUrl });
  const seedSummary = seedDatabase(app.db, { reset: false });
  await listen(app.server, config.port, config.host);

  const apiPort = app.server.address()?.port ?? config.port;
  const apiUrl = `http://${config.host}:${apiPort}`;

  console.log(`[Simulator] ${simulatorUrl}`);
  console.log(`[API + SPA] ${apiUrl}`);
  console.log(`[Database]  ${seedSummary.products} produse, ${seedSummary.orders} comenzi`);
  console.log(
    '[Demo]      client@marketplace.local | seller1@marketplace.local | seller2@marketplace.local | admin@marketplace.local (parola: demo1234)',
  );

  async function stop() {
    await app.close();
    if (simulator.server.listening) {
      await new Promise((resolve, reject) => simulator.server.close((err) => (err ? reject(err) : resolve())));
    }
  }

  return { app, simulator, seedSummary, apiUrl, simulatorUrl, stop };
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const { stop } = await startAll();
  const shutdown = async () => {
    await stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
