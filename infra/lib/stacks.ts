import type { App, Environment } from 'aws-cdk-lib';
import { ApiStack } from './api-stack';
import { AuthStack } from './auth-stack';
import { WebStack } from './web-stack';

/**
 * The ARN of the site's certificate, from `siteCertificateArn` in cdk.json. A missing one fails:
 * deploying without it would take the domain off the live site. `-c noDomain=true` asks for that on
 * purpose: for the first deploy, before the certificate is issued.
 */
function siteCertificateArn(app: App): string | undefined {
  if (app.node.tryGetContext('noDomain') === 'true') return undefined;
  const arn: unknown = app.node.tryGetContext('siteCertificateArn');
  if (typeof arn === 'string' && arn !== '') return arn;
  throw new Error(
    'siteCertificateArn is not set in infra/cdk.json. To deploy without the domain, pass -c noDomain=true',
  );
}

export function buildStacks(app: App, env: Environment) {
  const certificateArn = siteCertificateArn(app);
  const auth = new AuthStack(app, 'TravelAuth', { env });
  const api = new ApiStack(app, 'TravelApi', {
    env,
    auth: { issuer: auth.userPool.userPoolProviderUrl, clientId: auth.client.userPoolClientId },
  });
  const web = new WebStack(app, 'TravelWeb', {
    env,
    certificateArn,
    authOrigins: auth.browserOrigins,
    apiUrl: api.functionUrl,
  });
  return { auth, api, web };
}
