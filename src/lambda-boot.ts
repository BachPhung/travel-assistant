import { GetParametersByPathCommand, type SSMClient } from '@aws-sdk/client-ssm';
import { z } from 'zod';

// Nothing here may import env.ts (or a module that does): it reads process.env when it loads, and
// the secrets are not in there yet

const Secrets = z.object({
  DATABASE_URL: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
  VOYAGE_API_KEY: z.string().min(1),
  LANGFUSE_PUBLIC_KEY: z.string().min(1),
  LANGFUSE_SECRET_KEY: z.string().min(1),
  OTEL_COLLECTOR_URL: z.string().min(1),
  OTEL_EXPORTER_OTLP_HEADERS: z.string().min(1),
});
export type Secrets = z.infer<typeof Secrets>;

/** The app's secrets from SSM Parameter Store: `<path>/DATABASE_URL` and so on */
export async function loadSecrets(client: Pick<SSMClient, 'send'>, path: string): Promise<Secrets> {
  const found: Record<string, string> = {};
  let next: string | undefined;
  do {
    const page = await client.send(
      new GetParametersByPathCommand({ Path: path, WithDecryption: true, NextToken: next }),
    );
    for (const { Name, Value } of page.Parameters ?? []) {
      if (Name && Value) found[Name.slice(path.length + 1)] = Value;
    }
    next = page.NextToken;
  } while (next);

  const parsed = Secrets.safeParse(found);
  if (parsed.success) return parsed.data;
  // Names only: a value must never reach the logs
  const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
  throw new Error(`Missing SSM parameters under ${path}: ${names.join(', ')}`);
}

/** Puts the secrets in process.env, then starts the server, which reads them as it loads */
export async function boot(load: () => Promise<Secrets>, startServer: () => Promise<unknown>) {
  // Without it the function URL would answer anyone, so refuse to start
  if (!process.env.ORIGIN_SECRET) throw new Error('ORIGIN_SECRET is not set');
  Object.assign(process.env, await load());
  await startServer();
}
