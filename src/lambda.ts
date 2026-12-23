// Entry point on Lambda (see Dockerfile). The Lambda Web Adapter extension turns each invocation into
// an HTTP request to the same server that runs locally.
import { SSMClient } from '@aws-sdk/client-ssm';
import { z } from 'zod';
import { boot, loadSecrets } from './lambda-boot.ts';

const SSM_PATH = z.string().startsWith('/').parse(process.env.SSM_PATH);

await boot(
  () => loadSecrets(new SSMClient({}), SSM_PATH),
  () => import('./server.ts'),
);
