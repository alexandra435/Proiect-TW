import { loadConfig } from '../config.js';
import { createSimulatorApp } from './app.js';

const config = loadConfig();
const { server } = createSimulatorApp({
  webhookSecret: config.webhookSecret,
  defaultCallbackUrl: `http://${config.host}:${config.port}/api/webhooks/delivery`,
});

server.listen(config.simulatorPort, config.host, () => {
  console.log(
    `[Simulator] Ruleaza pe http://${config.host}:${config.simulatorPort}`
  );
});