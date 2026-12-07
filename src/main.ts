// SPDX-License-Identifier: MIT-0
import { settings } from './config.js';
import { createService } from './service.js';

async function main() {
  let config;
  try {
    config = settings(process.env);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'invalid configuration',
    );
    process.exitCode = 1;
    return;
  }
  const service = createService(config);
  function shutdown() {
    void service.drain().catch(() => {
      service.app.log.error('graceful shutdown failed');
      process.exit(1);
    });
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    await service.app.listen({ port: config.port, host: '0.0.0.0' });
  } catch {
    service.app.log.error('could not start the HTTP server');
    await service.drain();
    process.exitCode = 1;
  }
}

await main();
