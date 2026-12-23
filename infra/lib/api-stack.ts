import { join } from 'node:path';
import { Stack, type StackProps, Duration, RemovalPolicy, CfnOutput } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import { ORIGIN_SECRET } from './domain';

export interface ApiStackProps extends StackProps {
  /** Sign-in from the TravelAuth stack */
  auth: { issuer: string; clientId: string };
}

// The app reads its secrets from here at startup (src/lambda-boot.ts). They are entered by hand:
// CloudFormation cannot create SecureString parameters.
const SSM_PATH = '/travel/api';

/**
 * The API: the same Fastify server as in local development, in a container on Lambda. The Lambda Web
 * Adapter in the image (see Dockerfile) turns invocations into HTTP requests and streams the answers.
 * The database is on Neon, outside AWS, so there is no VPC. Nothing here costs money while idle.
 *
 * No reserved concurrency: the account's limit is 10, which is itself the cap on parallel answers.
 */
export class ApiStack extends Stack {
  readonly functionUrl: lambda.IFunctionUrl;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const api = new lambda.DockerImageFunction(this, 'Api', {
      code: lambda.DockerImageCode.fromImageAsset(join(__dirname, '..', '..'), {
        platform: Platform.LINUX_ARM64,
      }),
      architecture: lambda.Architecture.ARM_64,
      memorySize: 1024,
      timeout: Duration.seconds(120), // longer than the app's 90s CHAT_TIMEOUT_MS
      logGroup: new logs.LogGroup(this, 'Logs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      environment: {
        AWS_LWA_INVOKE_MODE: 'response_stream',
        AWS_LWA_PORT: '3000',
        // Startup may take longer than the 10s Lambda allows for it: go on in the first request
        AWS_LWA_ASYNC_INIT: 'true',
        // The server listens only once it is ready; an HTTP check would be refused by the origin guard
        AWS_LWA_READINESS_CHECK_PROTOCOL: 'tcp',
        SSM_PATH,
        ORIGIN_SECRET,
        AUTH_ISSUER: props.auth.issuer,
        AUTH_CLIENT_ID: props.auth.clientId,
        LANGFUSE_BASE_URL: 'https://cloud.langfuse.com',
        SERVICE_NAME: 'travel-api',
        PG_POOL_MAX: '4', // one instance answers one request at a time
        TRUSTED_PROXY_HOPS: '0', // the client's address comes from CloudFront: src/client-ip.ts
        RUN_MIGRATIONS_ON_START: 'false', // `scripts/infra.sh deploy` runs them
      },
    });
    api.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParametersByPath'],
        resources: [this.formatArn({ service: 'ssm', resource: `parameter${SSM_PATH}` })],
      }),
    );

    // Open to the internet, but the app answers 403 to anything that did not come through CloudFront
    this.functionUrl = api.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    new CfnOutput(this, 'FunctionUrl', { value: this.functionUrl.url });
    new CfnOutput(this, 'FunctionName', { value: api.functionName });
  }
}
