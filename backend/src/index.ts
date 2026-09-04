import { buildApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';

async function main() {
  const app = await buildApp();

  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(`API listening on http://${env.HOST}:${env.PORT}`);
    if (env.aiConfigured) {
      logger.info(`AI service: ${env.AI_SERVICE_URL}`);
    } else {
      logger.warn('AI_SERVICE_URL is empty — AI routes will answer 503 until it is set.');
    }
  });

  server.headersTimeout = env.AI_TIMEOUT_MS + 30_000;
  server.requestTimeout = 0; // streamed answers must not be cut off mid-flight

  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down.`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  logger.error('Failed to start the API', {
    cause: error instanceof Error ? error.stack : String(error),
  });
  process.exit(1);
});
