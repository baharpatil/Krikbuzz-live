import { createKrikbuzzServer } from './app.js';

async function main() {
  const ctx = await createKrikbuzzServer();
  const port = await ctx.startListening(ctx.config.port);

  console.log(
    `[Krikbuzz Live] instance=${ctx.config.instanceId} listening on http://localhost:${port} (db=${ctx.db.kind}, pubsub=${ctx.pubsub.kind}, simulator=${ctx.config.simulatorEnabled})`,
  );

  process.on('unhandledRejection', (reason) => {
    ctx.diagnostics.recordError({
      category: 'process',
      message: 'Unhandled Promise Rejection',
      error: reason,
    });
    console.error('[Krikbuzz Live] UnhandledRejection:', reason);
  });

  process.on('uncaughtException', (err) => {
    ctx.diagnostics.recordError({
      category: 'process',
      message: 'Uncaught Exception',
      error: err,
    });
    console.error('[Krikbuzz Live] UncaughtException:', err);
  });

  const handleSignal = async (signal: string) => {
    console.log(`[Krikbuzz Live] received ${signal}, shutting down cleanly...`);
    await ctx.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', () => void handleSignal('SIGINT'));
  process.on('SIGTERM', () => void handleSignal('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
