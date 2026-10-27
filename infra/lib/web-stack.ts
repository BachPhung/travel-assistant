import { Stack, type StackProps, RemovalPolicy, Duration, CfnOutput } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { ORIGIN_DOMAIN, WEB_DOMAIN } from './domain';

// The only workflow allowed to publish the site: pushes to main of this repository.
// The repo uses GitHub's immutable OIDC subject, which pins the owner and repo ids: a repo
// created later under the same name can't match. From
// `gh api repos/BachPhung/travel-assistant/actions/oidc/customization/sub`.
const GITHUB_REPO = 'BachPhung/travel-assistant';
const GITHUB_SUB_PREFIX = 'repo:BachPhung@86548241/travel-assistant@1406782164';
const GITHUB_OIDC = 'token.actions.githubusercontent.com';

/**
 * The site's certificate, alone in us-east-1: CloudFront only accepts certificates from there.
 * Everything else lives in eu-north-1 with the rest of the app.
 */
export class WebCertificateStack extends Stack {
  readonly certificate: acm.ICertificate;

  constructor(scope: Construct, id: string, props: StackProps & { zone: route53.IHostedZone }) {
    super(scope, id, props);
    this.certificate = new acm.Certificate(this, 'Certificate', {
      domainName: WEB_DOMAIN,
      validation: acm.CertificateValidation.fromDns(props.zone),
    });
  }
}

export interface WebStackProps extends StackProps {
  zone: route53.IHostedZone;
  /** From WebCertificateStack in us-east-1 */
  certificate: acm.ICertificate;
  /** Cognito endpoints the browser calls (discovery, token): allowed by the CSP */
  authOrigins: string[];
}

// A path without a file extension is a page of the single-page app, not a file in the bucket.
// Only the default behavior runs this: /api/* goes to the ALB untouched.
const SPA_ROUTING = `
function handler(event) {
  var request = event.request;
  if (!/\\.[a-z0-9]+$/i.test(request.uri)) request.uri = '/index.html';
  return request;
}`;

/**
 * The web app: a private bucket behind CloudFront, which also forwards /api/* to the ALB so
 * the browser talks to one origin (no CORS). Long-lived: `infra:down` leaves it up and the site
 * keeps loading; only /api answers 502 until `infra:up`.
 *
 * The files are published by scripts/publish-web.sh (from `scripts/infra.sh web`, or from CI on
 * every push to main), not by CDK, so the stack never needs a built web/dist to synth.
 */
export class WebStack extends Stack {
  /** Resized answer images, written by the ingest worker in TravelRagDev */
  readonly mediaBucket: s3.IBucket;

  constructor(scope: Construct, id: string, props: WebStackProps) {
    super(scope, id, props);

    const bucket = new s3.Bucket(this, 'Files', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      // Only build output lives here; `scripts/infra.sh web` uploads it again
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Here, not with the worker: the database `infra:up` restores remembers which images are
    // already encoded and never encodes them again, so the files must outlive `infra:down`.
    // Destroying this stack loses them; changing ENCODER in src/media.ts encodes them all again.
    // TravelRagDev imports its name and ARN: while that stack is up, this bucket can't be replaced.
    this.mediaBucket = new s3.Bucket(this, 'Media', {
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
      domainNames: [WEB_DOMAIN],
      certificate: props.certificate,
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
          origin: new origins.HttpOrigin(ORIGIN_DOMAIN, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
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
        },
        // Answer images: the URL path is the object key (media/<version>/<hash>-<width>.webp).
        // Each URL always means the same file, so the worker's year-long immutable Cache-Control holds
        '/media/*': {
          origin: origins.S3BucketOrigin.withOriginAccessControl(this.mediaBucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          responseHeadersPolicy: securityHeaders,
        },
      },
    });

    const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
    new route53.ARecord(this, 'Ipv4', { zone: props.zone, recordName: WEB_DOMAIN, target });
    new route53.AaaaRecord(this, 'Ipv6', { zone: props.zone, recordName: WEB_DOMAIN, target });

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

    new CfnOutput(this, 'WebUrl', { value: `https://${WEB_DOMAIN}/` });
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
