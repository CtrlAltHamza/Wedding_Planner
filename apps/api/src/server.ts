import { RealtimeChat } from './chat.js';
import { ChatService } from './services/chat.js';
import { ExpenseService } from './services/expenses.js';
import { CoreService } from './services/core.js';
import { AuthorizationService } from './services/authorization.js';
import { AuthService } from './services/auth.js';
import { createEmailSender } from './services/email.js';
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
  const authService = await AuthService.create(database, config, createEmailSender(config), {
    onSessionRevoked: (id) => realtime?.revokeSession(id),
  });
  const authorization = new AuthorizationService(database, (wedding, user) =>
    realtime?.revokeMembership(wedding, user),
  );
  const chat = new ChatService(authorization);
  const app = createApp({
    config,
    database,
    logger,
    authService,
    authorization,
    coreService: new CoreService(database, authorization, config),
    expenses: new ExpenseService(authorization),
    chat,
  });
  let queueWork: Promise<unknown> | undefined;
  const worker = setInterval(() => {
    if (queueWork) return;
    queueWork = authService
      .processEmailQueueOnce()
      .catch(() => logger.error({ event: 'verification_queue_failed' }))
      .finally(() => {
        queueWork = undefined;
      });
  }, 1000).unref();
  let stopping = false;
  const server = app.listen(config.port, '0.0.0.0', () =>
    logger.info({ event: 'server_started', port: config.port }),
  );
  const realtime = new RealtimeChat(server, authService, chat, config);
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.on('error', () => {
    if (stopping) return;
    stopping = true;
    clearInterval(worker);
    realtime?.disconnectAll();
    logger.fatal({ event: 'server_listen_failed' });
    void Promise.resolve(queueWork)
      .then(() => database.end())
      .then(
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
      clearInterval(worker);
      realtime?.disconnectAll();
      logger.info({ event: 'server_stopping' });
      const deadline = setTimeout(() => process.exit(1), 10_000).unref();
      server.close(() => {
        void Promise.resolve(queueWork)
          .then(() => database.end())
          .then(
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
