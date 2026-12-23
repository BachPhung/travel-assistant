import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildStacks } from '../lib/stacks';

const CERTIFICATE = 'arn:aws:acm:us-east-1:111111111111:certificate/test';
const env = { account: '111111111111', region: 'eu-north-1' };

const build = (context: Record<string, string>) => buildStacks(new App({ context }), env);

const withDomain = build({ siteCertificateArn: CERTIFICATE });
const api = Template.fromStack(withDomain.api);
const web = Template.fromStack(withDomain.web);
const webWithoutDomain = Template.fromStack(build({ noDomain: 'true' }).web);

const ORIGIN_SECRET = '{{resolve:ssm:/travel/origin-secret:1}}';

void test('the API streams its answers and outlives the longest one', () => {
  api.hasResourceProperties('AWS::Lambda::Url', {
    AuthType: 'NONE',
    InvokeMode: 'RESPONSE_STREAM',
  });
  api.hasResourceProperties('AWS::Lambda::Function', {
    PackageType: 'Image',
    Architectures: ['arm64'],
    Timeout: 120,
    Environment: {
      Variables: Match.objectLike({
        AWS_LWA_INVOKE_MODE: 'response_stream',
        RUN_MIGRATIONS_ON_START: 'false',
        TRUSTED_PROXY_HOPS: '0',
      }),
    },
  });
});

void test('the template holds no secret, only where to find them', () => {
  api.hasResourceProperties('AWS::Lambda::Function', {
    Environment: {
      Variables: Match.objectLike({
        ORIGIN_SECRET,
        SSM_PATH: '/travel/api',
        DATABASE_URL: Match.absent(),
        ANTHROPIC_API_KEY: Match.absent(),
        VOYAGE_API_KEY: Match.absent(),
        LANGFUSE_SECRET_KEY: Match.absent(),
        OTEL_EXPORTER_OTLP_HEADERS: Match.absent(),
      }),
    },
  });
});

void test('the API may read its own parameters and nothing else in SSM', () => {
  api.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: [
        {
          Effect: 'Allow',
          Action: 'ssm:GetParametersByPath',
          Resource: {
            'Fn::Join': [
              '',
              [
                'arn:',
                { Ref: 'AWS::Partition' },
                ':ssm:eu-north-1:111111111111:parameter/travel/api',
              ],
            ],
          },
        },
      ],
    },
  });
});

void test('nothing billed by the hour is deployed', () => {
  const hourly =
    /"Type":"AWS::(EC2|RDS|ECS|ElasticLoadBalancingV2|APS|Route53|SQS|SecretsManager|ApplicationAutoScaling)::/;
  for (const template of [api, web]) {
    assert.doesNotMatch(JSON.stringify(template.toJSON()), hourly);
  }
  api.hasResourceProperties('AWS::Lambda::Function', { VpcConfig: Match.absent() });
});

void test('CloudFront sends the API the same secret the API expects', () => {
  web.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: {
      Origins: Match.arrayWith([
        Match.objectLike({
          OriginCustomHeaders: [{ HeaderName: 'x-origin-secret', HeaderValue: ORIGIN_SECRET }],
          CustomOriginConfig: Match.objectLike({
            OriginReadTimeout: 60,
            OriginProtocolPolicy: 'https-only',
          }),
        }),
      ]),
    },
  });
});

void test('CloudFront tells the API which address connected, whatever the client claims', () => {
  const functions = web.findResources('AWS::CloudFront::Function', {
    Properties: {
      FunctionCode: Match.stringLikeRegexp(
        "headers\\['x-viewer-ip'\\] = \\{ value: event\\.viewer\\.ip \\}",
      ),
    },
  });
  const [functionId, ...others] = Object.keys(functions);
  assert.ok(functionId);
  assert.equal(others.length, 0);
  web.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: {
      CacheBehaviors: Match.arrayWith([
        Match.objectLike({
          PathPattern: '/api/*',
          FunctionAssociations: [
            {
              EventType: 'viewer-request',
              FunctionARN: { 'Fn::GetAtt': [functionId, 'FunctionARN'] },
            },
          ],
        }),
      ]),
    },
  });
});

void test('the commands find the buckets and the site address in the outputs', () => {
  for (const name of [
    'WebBucket',
    'MediaBucket',
    'DistributionId',
    'DistributionDomain',
    'WebUrl',
  ]) {
    web.hasOutput(name, {});
  }
});

void test('with a certificate the site is served on its own domain', () => {
  web.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: {
      Aliases: ['bachphung.dev'],
      ViewerCertificate: Match.objectLike({ AcmCertificateArn: CERTIFICATE }),
    },
  });
});

void test('without the domain the site is served on the CloudFront address only', () => {
  webWithoutDomain.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: { Aliases: Match.absent(), ViewerCertificate: Match.absent() },
  });
});

void test('a forgotten certificate stops the build instead of taking the domain off the site', () => {
  assert.throws(() => build({}), /siteCertificateArn/);
});
