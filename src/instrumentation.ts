export async function register() {
  // PostHog log export uses Node-only OpenTelemetry packages, so load it only in the Node runtime.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { logToPostHog } = await import('@/lib/posthog-logs');

  // Emit and move on: never wait on delivery before the server starts serving.
  logToPostHog('info', 'neptune server started', {
    node_env: process.env.NODE_ENV ?? 'unknown',
  });
}
