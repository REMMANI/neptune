import { SeverityNumber, type AnyValueMap, type Logger } from '@opentelemetry/api-logs';
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';

// Dedicated PostHog log exporter. Only lines emitted through `logToPostHog` leave the app;
// the app's existing console/other logging is not routed here.
// To export other logs too, register this provider globally (logs.setGlobalLoggerProvider)
// or call `logToPostHog` from the existing logging call sites.

const SERVICE_NAME = 'neptune';

let provider: LoggerProvider | null | undefined;
let logger: Logger | null = null;

function getProvider(): LoggerProvider | null {
  if (provider !== undefined) return provider;

  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn(
        'NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured'
      );
    }
    provider = null;
    return provider;
  }

  const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || 'https://us.i.posthog.com').replace(/\/+$/, '');

  // Take the logger from the provider we construct, not from the global logs API.
  provider = new LoggerProvider({
    resource: resourceFromAttributes({ 'service.name': SERVICE_NAME }),
    processors: [
      new BatchLogRecordProcessor(
        new OTLPLogExporter({
          url: `${host}/i/v1/logs`,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        })
      ),
    ],
  });
  logger = provider.getLogger(SERVICE_NAME);

  // Flush buffered log lines only at shutdown.
  const flushOnExit = () => {
    void shutdownPostHogLogs();
  };
  process.once('SIGTERM', flushOnExit);
  process.once('SIGINT', flushOnExit);
  return provider;
}

type Level = 'info' | 'warn' | 'error';

const SEVERITY: Record<Level, SeverityNumber> = {
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

/** Emit a log line to PostHog Logs. Never throws and never waits on delivery. */
export function logToPostHog(level: Level, body: string, attributes: AnyValueMap = {}): void {
  try {
    if (!getProvider() || !logger) return;
    logger.emit({
      body,
      severityNumber: SEVERITY[level],
      severityText: level.toUpperCase(),
      attributes,
    });
  } catch {
    // Logging must never break the app.
  }
}

/** Flush pending log lines; call only at shutdown. Bounded so a slow host cannot hold the process. */
export async function shutdownPostHogLogs(timeoutMs = 3000): Promise<void> {
  if (!provider) return;
  try {
    await Promise.race([
      provider.shutdown(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // ignore
  }
}
