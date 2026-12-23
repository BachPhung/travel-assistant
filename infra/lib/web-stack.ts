import { Stack, type StackProps, RemovalPolicy, Duration, CfnOutput } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { ORIGIN_SECRET, ORIGIN_SECRET_HEADER, WEB_DOMAIN } from './domain';

// The only workflow allowed to publish the site: pushes to main of this repository.
// The repo uses GitHub's immutable OIDC subject, which pins the owner and repo ids: a repo
// created later under the same name can't match. From
// `gh api repos/BachPhung/travel-assistant/actions/oidc/customization/sub`.
const GITHUB_REPO = 'BachPhung/travel-assistant';
const GITHUB_SUB_PREFIX = 'repo:BachPhung@86548241/travel-assistant@1406782164';
const GITHUB_OIDC = 'token.actions.githubusercontent.com';

export interface WebStackProps extends StackProps {
  /**
   * The certificate for WEB_DOMAIN, requested by hand in us-east-1 (CloudFront only takes them from
   * there). Without it the site is served on its cloudfront.net address only.
   */
  certificateArn?: string;
  /** Cognito endpoints the browser calls (discovery, token): allowed by the CSP */
  authOrigins: string[];
  /** The API, from the TravelApi stack */
  apiUrl: lambda.IFunctionUrl;
}

// A path without a file extension is a page of the single-page app, not a file in the bucket.
// Only the default behavior runs this.
const SPA_ROUTING = `
function handler(event) {
  var request = event.request;
  if (!/\\.[a-z0-9]+$/i.test(request.uri)) request.uri = '/index.html';
  return request;
}`;

// Tells the API which address connected, replacing any value the client sent. X-Forwarded-For cannot
// do it: what Lambda receives there is the client's own claim. The API reads it in src/client-ip.ts.
const VIEWER_IP = `
function handler(event) {
  var request = event.request;
  request.headers['x-viewer-ip'] = { value: event.viewer.ip };
  return request;
}`;

/**
 * The web app: a private bucket behind CloudFront, which also forwards /api/* to the API so
 * the browser talks to one origin (no CORS). The pages load whether or not the API is up.
 *
 * The files are published by scripts/publish-web.sh (from `scripts/infra.sh web`, or from CI on
 * every push to main), not by CDK, so the stack never needs a built web/dist to synth.
 */
export class WebStack extends Stack {
  constructor(scope: Construct, id: string, props: WebStackProps) {
    super(scope, id, props);

    const bucket = new s3.Bucket(this, 'Files', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      // Only build output lives here; `scripts/infra.sh web` uploads it again
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Resized answer images, written by `scripts/infra.sh ingest`. The database remembers which
    // images are already here and never uploads them again. If this bucket is lost, empty the tables
    // guide_images, images and ingest_log together, then ingest again.
    const mediaBucket = new s3.Bucket(this, 'Media', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const securityHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          contentSecurityPolicy: [
            "default-src 'self'",
            `connect-src 'self' ${props.authOrigins.join(' ')}`,
            // Answer images come from /media on this site, never from a model-written URL
            "img-src 'self' data:",
            // Vite inlines the smallest font subsets as data: URLs
            "font-src 'self' data:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
          ].join('; '),
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(365),
          includeSubdomains: true,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
      },
    });

    const distribution = new cloudfront.Distribution(this, 'Site', {
      ...(props.certificateArn && {
        domainNames: [WEB_DOMAIN],
        certificate: acm.Certificate.fromCertificateArn(this, 'Certificate', props.certificateArn),
      }),
      defaultRootObject: 'index.html',
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        // Honors the Cache-Control set on upload: hashed assets for a year, index.html revalidated
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: securityHeaders,
        functionAssociations: [
          {
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            function: new cloudfront.Function(this, 'SpaRouting', {
              code: cloudfront.FunctionCode.fromInline(SPA_ROUTING),
              runtime: cloudfront.FunctionRuntime.JS_2_0,
            }),
          },
        ],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.FunctionUrlOrigin(props.apiUrl, {
            customHeaders: { [ORIGIN_SECRET_HEADER]: ORIGIN_SECRET },
            // The longest silence allowed between bytes. An answer streams status and token
            // events, but retrieval before the first one can take a while.
            readTimeout: Duration.seconds(60),
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          // Never cached, and not compressed, which would hold back the SSE stream.
          // "All viewer headers" is the only way to forward Authorization on a GET.
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          functionAssociations: [
            {
              eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
              function: new cloudfront.Function(this, 'ViewerIp', {
                code: cloudfront.FunctionCode.fromInline(VIEWER_IP),
                runtime: cloudfront.FunctionRuntime.JS_2_0,
              }),
            },
          ],
        },
        // Answer images: the URL path is the object key (media/<version>/<hash>-<width>.webp).
        // Each URL always means the same file, so its year-long immutable Cache-Control holds
        '/media/*': {
          origin: origins.S3BucketOrigin.withOriginAccessControl(mediaBucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          responseHeadersPolicy: securityHeaders,
        },
      },
    });

    const publisher = githubPublisherRole(this);
    // Read/write includes delete, which `s3 sync --delete` needs for files a build no longer has
    bucket.grantReadWrite(publisher);
    publisher.addToPolicy(
      new iam.PolicyStatement({
        actions: ['cloudfront:CreateInvalidation'],
        resources: [
          this.formatArn({
            service: 'cloudfront',
            region: '',
            resource: 'distribution',
            resourceName: distribution.distributionId,
          }),
        ],
      }),
    );
    // publish-web.sh looks the bucket and distribution up in this stack's outputs
    publisher.addToPolicy(
      new iam.PolicyStatement({
        actions: ['cloudformation:DescribeStacks'],
        resources: [this.stackId],
      }),
    );

    const host = props.certificateArn ? WEB_DOMAIN : distribution.distributionDomainName;
    new CfnOutput(this, 'WebUrl', { value: `https://${host}/` });
    new CfnOutput(this, 'MediaBucket', { value: mediaBucket.bucketName });
    // The target of the domain's ALIAS record
    new CfnOutput(this, 'DistributionDomain', { value: distribution.distributionDomainName });
    new CfnOutput(this, 'WebBucket', { value: bucket.bucketName });
    new CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
    new CfnOutput(this, 'PublisherRoleArn', { value: publisher.roleArn });
  }
}

/**
 * A role GitHub Actions assumes through OIDC: no AWS keys are stored in GitHub. Only a run
 * on main of GITHUB_REPO gets it, so a pull request (or a fork) can't publish.
 * The OIDC provider is one per account; this is the only stack that needs it. If another stack
 * ever needs it too, move it out and import it with OidcProviderNative.fromOidcProviderArn:
 * destroying TravelWeb deletes it.
 */
function githubPublisherRole(scope: Construct): iam.Role {
  const provider = new iam.OidcProviderNative(scope, 'GithubOidc', {
    url: `https://${GITHUB_OIDC}`,
    clientIds: ['sts.amazonaws.com'],
  });
  return new iam.Role(scope, 'GithubPublisher', {
    description: `Publishes web/dist from GitHub Actions (${GITHUB_REPO}, main)`,
    maxSessionDuration: Duration.hours(1),
    assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
      StringEquals: {
        [`${GITHUB_OIDC}:aud`]: 'sts.amazonaws.com',
        [`${GITHUB_OIDC}:sub`]: `${GITHUB_SUB_PREFIX}:ref:refs/heads/main`,
      },
    }),
  });
}
