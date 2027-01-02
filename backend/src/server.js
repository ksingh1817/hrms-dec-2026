import app from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { logger } from './config/logger.js';
import { captureException } from './config/sentry.js';

const server = app.listen(env.port, () => {
  logger.info(
    {
      port: env.port,
      nodeEnv: env.nodeEnv,
      docsUrl: `http://localhost:${env.port}/api/docs`,
      integrations: env.integrations,
    },
    `HRMS API listening on http://localhost:${env.port} (${env.nodeEnv})`
  );
});

let shuttingDown = false;

async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, `Received ${signal}. Shutting down gracefully...`);

  const forceTimer = setTimeout(() => {
    logger.error({ signal }, 'Forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  server.close(async () => {
    try {
      await prisma.$disconnect();
    } catch (err) {
      logger.error({ err }, 'Error disconnecting Prisma during shutdown');
    } finally {
      clearTimeout(forceTimer);
      process.exit(exitCode);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  logger.error({ err, category: 'process' }, 'Unhandled promise rejection');
  captureException(err, { extra: { type: 'unhandledRejection' } });
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err, category: 'process' }, 'Uncaught exception');
  captureException(err, { extra: { type: 'uncaughtException' } });
  shutdown('uncaughtException', 1);
});
