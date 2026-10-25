import {
  Stack,
  type StackProps,
  RemovalPolicy,
  Duration,
  SecretValue,
  CfnOutput,
} from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import * as cognito from 'aws-cdk-lib/aws-cognito';

const DOMAIN_PREFIX = 'travel-assistant-bach';
// Local callback used by the login helper to receive the authorization code
const LOCAL_CALLBACK = 'http://localhost:8765/callback';

const googleSecret = (field: string) =>
  SecretValue.secretsManager('travel/app', { jsonField: field });

/**
 * Long-lived sign-in: never destroyed by `infra:down`. A user's `sub` belongs to this pool, and
 * threads and memory in RDS are keyed by it, so recreating the pool would orphan everyone's data.
 */

export class AuthStack extends Stack {
  readonly userPool: cognito.UserPool;
  readonly client: cognito.UserPoolClient;

  constructor(scope: Construct, id: string, props: StackProps = {}) {
    super(scope, id, props);

    this.userPool = new cognito.UserPool(this, 'Users', {
      featurePlan: cognito.FeaturePlan.LITE, // free up to 10k MAU, cheapest beyond it
      selfSignUpEnabled: false, // Google is the only way in; no email/password accounts
      removalPolicy: RemovalPolicy.RETAIN,
      deletionProtection: true,
    });

    const google = new cognito.UserPoolIdentityProviderGoogle(this, 'Google', {
      userPool: this.userPool,
      clientId: googleSecret('GOOGLE_CLIENT_ID').unsafeUnwrap(), // public value, kept next to the secret
      clientSecretValue: googleSecret('GOOGLE_CLIENT_SECRET'),
      scopes: ['openid', 'email'], // matches the privacy policy: no name or photo
      attributeMapping: {
        email: cognito.ProviderAttribute.GOOGLE_EMAIL,
        emailVerified: cognito.ProviderAttribute.GOOGLE_EMAIL_VERIFIED,
      },
    });

    this.userPool.addDomain('Domain', { cognitoDomain: { domainPrefix: DOMAIN_PREFIX } });

    this.client = this.userPool.addClient('Web', {
      generateSecret: false, // public client (browser/CLI): authorization code + PKCE
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.GOOGLE],
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL],
        callbackUrls: [LOCAL_CALLBACK],
        logoutUrls: ['http://localhost:8765/'],
      },
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      preventUserExistenceErrors: true,
    });
    // The client lists Google as a provider, so the provider must exist first
    this.client.node.addDependency(google);

    new CfnOutput(this, 'Issuer', { value: this.userPool.userPoolProviderUrl });
    new CfnOutput(this, 'ClientId', { value: this.client.userPoolClientId });
    new CfnOutput(this, 'LoginDomain', {
      value: `https://${DOMAIN_PREFIX}.auth.${this.region}.amazoncognito.com`,
    });
  }
}
