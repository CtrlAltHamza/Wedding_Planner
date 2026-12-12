import { FeatureFlagService } from './services/feature-flags.js';
import { ReportService } from './services/reports.js';
import { schedule } from 'node-cron';
import { ReminderService } from './services/reminders.js';
import { createNotificationProvider } from './services/notification-provider.js';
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
  const reminders = new ReminderService(
    database,
    authorization,
    config,
    createNotificationProvider(config),
  );
  const reports = new ReportService(database, authorization, config);
  const app = createApp({
    config,
    database,
    logger,
    authService,
    authorization,
    coreService: new CoreService(database, authorization, config),
    expenses: new ExpenseService(authorization),
    chat,
    reminders,
    reports,
    flags: new FeatureFlagService(authorization),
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
  let notificationWork: Promise<unknown> | undefined;
  const reminderTask = schedule(
    '*/5 * * * * *',
    async () => {
      if (notificationWork) return;
      notificationWork = (async () => {
        for (let i = 0; i < 20; i++) {
          if (!(await reminders.tick())) break;
        }
      })()
        .catch(() => logger.error({ event: 'reminder_worker_failed' }))
        .finally(() => {
          notificationWork = undefined;
        });
      await notificationWork;
    },
    { noOverlap: true },
  );
  let reportWork: Promise<unknown> | undefined;
  const reportTask = schedule(
    '*/5 * * * * *',
    async () => {
      if (reportWork) return;
      reportWork = reports
        .tick()
        .catch(() => logger.error({ event: 'report_worker_failed' }))
        .finally(() => {
          reportWork = undefined;
        });
      await reportWork;
    },
    { noOverlap: true },
  );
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
    void reminderTask.stop();
    void reportTask.stop();
    realtime?.disconnectAll();
    logger.fatal({ event: 'server_listen_failed' });
    void Promise.all([queueWork, notificationWork, reportWork])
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
      void reminderTask.stop();
      void reportTask.stop();
      realtime?.disconnectAll();
      logger.info({ event: 'server_stopping' });
      const deadline = setTimeout(() => process.exit(1), 10_000).unref();
      server.close(() => {
        void Promise.all([queueWork, notificationWork, reportWork])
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
