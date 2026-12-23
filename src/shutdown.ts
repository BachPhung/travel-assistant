// Graceful shutdown for the API.
// Registering a signal handler disables Node's default exit on that signal, so every path out of
// here must end in process.exit, or the process keeps running until it gets SIGKILL.

// Shorter than the 30s a container host usually waits before SIGKILL. Lambda allows about 2s, so there
// nothing may depend on this cleanup: telemetry is sent before each response ends (flushTelemetry)
const SHUTDOWN_DEADLINE_MS = 25_000;

type Log = { info: (msg: string) => void; error: (msg: string) => void };

/** Runs `cleanup` once on SIGTERM (Docker, Lambda) or SIGINT (Ctrl+C), then exits. */
export function onShutdown(cleanup: () => Promise<void>, log: Log = console): void {
  let shuttingDown = false;

  const handle = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      log.error(`${signal} received again, exiting without finishing cleanup`);
      process.exit(1);
    }
    shuttingDown = true;
    log.info(`${signal} received, shutting down`);

    // unref: the timer alone must not keep the process alive once cleanup is done
    setTimeout(() => {
      log.error(`Shutdown took longer than ${SHUTDOWN_DEADLINE_MS}ms, exiting anyway`);
      process.exit(1);
    }, SHUTDOWN_DEADLINE_MS).unref();

    cleanup().then(
      () => process.exit(0),
      (err: unknown) => {
        log.error(`Shutdown failed: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      },
    );
  };

  process.on('SIGTERM', handle);
  process.on('SIGINT', handle);
}
