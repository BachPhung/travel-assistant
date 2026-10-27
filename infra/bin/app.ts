import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { TravelStack } from '../lib/travel-stack';
import { AuthStack } from '../lib/auth-stack';
import { DnsStack } from '../lib/dns-stack';
import { WebCertificateStack, WebStack } from '../lib/web-stack';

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
// crossRegionReferences: the zone id and the certificate ARN cross between eu-north-1 and
// us-east-1 through SSM parameters
const dns = new DnsStack(app, 'TravelDns', { env, crossRegionReferences: true });

// CloudFront only takes certificates from us-east-1: that stack holds the certificate and nothing else
const webCert = new WebCertificateStack(app, 'TravelWebCert', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  crossRegionReferences: true,
  zone: dns.zone,
});

const web = new WebStack(app, 'TravelWeb', {
  env,
  crossRegionReferences: true,
  zone: dns.zone,
  certificate: webCert.certificate,
  authOrigins: auth.browserOrigins,
});

new TravelStack(app, 'TravelRagDev', {
  env,
  dbSnapshot,
  auth: { issuer: auth.userPool.userPoolProviderUrl, clientId: auth.client.userPoolClientId },
  zone: dns.zone,
  mediaBucket: web.mediaBucket,
});
