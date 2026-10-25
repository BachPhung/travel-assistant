import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { TravelStack } from '../lib/travel-stack';
import { AuthStack } from '../lib/auth-stack';

const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION };

// The RDS snapshot the database is restored from, recorded by `scripts/infra.sh down`.
// Every cdk command reads the same file, so a code deploy on a running stack keeps the same
// snapshot id instead of silently replacing the database with an empty one.
const SNAPSHOT_FILE = join(__dirname, '..', '.db-snapshot');
const dbSnapshot = existsSync(SNAPSHOT_FILE)
  ? readFileSync(SNAPSHOT_FILE, 'utf8').trim() || undefined
  : undefined;

const app = new App();
const auth = new AuthStack(app, 'TravelAuth', { env });

new TravelStack(app, 'TravelRagDev', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  dbSnapshot,
  auth: { issuer: auth.userPool.userPoolProviderUrl, clientId: auth.client.userPoolClientId },
});
