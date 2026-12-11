import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { createLogger, safeErrorCode } from './logger.js';

try {
  const config = loadConfig();
  const logger = createLogger();
  const database = createDatabase(config.databaseUrl);
  database.on('error', (error) =>
    logger.error({ event: 'database_connection_failed', code: safeErrorCode(error) }),
  );
  const app = createApp({ config, database, logger });
  let stopping = false;
  const server = app.listen(config.port, '0.0.0.0', () =>
    logger.info({ event: 'server_started', port: config.port }),
  );
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.on('error', () => {
    if (stopping) return;
    stopping = true;
    logger.fatal({ event: 'server_listen_failed' });
    void database.end().then(
      () => {
        process.exitCode = 1;
      },
      () => {
        process.exitCode = 1;
      },
    );
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      if (stopping) return;
      stopping = true;
      logger.info({ event: 'server_stopping' });
      const deadline = setTimeout(() => process.exit(1), 10_000).unref();
      server.close(() => {
        void database.end().then(
          () => {
            clearTimeout(deadline);
            process.exit(0);
          },
          () => {
            clearTimeout(deadline);
            process.exit(1);
          },
        );
      });
      server.closeIdleConnections();
    });
  }
} catch {
  console.error('API startup failed. Check required configuration. No secrets were logged.');
  process.exitCode = 1;
}
