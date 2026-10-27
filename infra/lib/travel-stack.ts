import { Stack, type StackProps, Duration, RemovalPolicy, CfnOutput, Tags } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ecsPatterns from 'aws-cdk-lib/aws-ecs-patterns';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import type * as route53 from 'aws-cdk-lib/aws-route53';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3n from 'aws-cdk-lib/aws-s3-notifications';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as aps from 'aws-cdk-lib/aws-aps';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import { ORIGIN_DOMAIN, WEB_DOMAIN } from './domain';

export interface TravelStackProps extends StackProps {
  /** RDS snapshot to restore the database from; omit to create an empty database */
  dbSnapshot?: string;
  /** Sign-in from the long-lived TravelAuth stack */
  auth: { issuer: string; clientId: string };
  /** The long-lived zone from the TravelDns stack: the ALB's origin name and certificate live in it */
  zone: route53.IHostedZone;
  /** From the long-lived TravelWeb stack, which serves it at /media/* */
  mediaBucket: s3.IBucket;
}

// What the worker ingests: guides, and the images they reference (lowercase, as src/image-refs.ts
// accepts them). A missing image uploaded later ingests the guides that reference it again.
const INGEST_SUFFIXES = ['.md', '.jpg', '.jpeg', '.png', '.webp'];

export class TravelStack extends Stack {
  constructor(scope: Construct, id: string, props: TravelStackProps) {
    super(scope, id, props);

    // NAT for the private subnets: a t4g.micro running the fck-nat AMI instead of a managed
    // NAT Gateway (~$6/month vs ~$33/month idle). Fine for dev traffic (API calls only);
    // use a NAT Gateway for production (managed patching, availability, bandwidth).
    // t4g.micro, not t4g.nano: accounts on the AWS Free plan may only launch free-tier-eligible types.
    const natProvider = ec2.NatProvider.instanceV2({
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      machineImage: new ec2.LookupMachineImage({
        name: 'fck-nat-al2023-hvm-*-arm64-ebs',
        owners: ['568608671756'], // the fck-nat project's AWS account
      }),
      defaultAllowedTraffic: ec2.NatTrafficDirection.OUTBOUND_ONLY,
    });

    // Subnet public for ALB + NAT instance, private for ECS + RDS
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 1,
      natGatewayProvider: natProvider,
    });
    // The NAT instance only forwards traffic it is allowed to receive: everything from inside the VPC
    natProvider.connections.allowFrom(ec2.Peer.ipv4(vpc.vpcCidrBlock), ec2.Port.allTraffic());
    vpc.addGatewayEndpoint('S3Endpoint', { service: ec2.GatewayVpcEndpointAwsService.S3 });

    // Database: Postgres 17. `cdk destroy` leaves a final snapshot (RemovalPolicy.SNAPSHOT);
    // scripts/infra.sh records it in infra/.db-snapshot and the next deploy restores from it.
    const dbProps = {
      // Pinned minor version + no auto minor upgrades: a snapshot newer than the code's version
      // can't be restored ("cannot downgrade"). Bump this deliberately when upgrading.
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17_9 }),
      autoMinorVersionUpgrade: false,
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.BURSTABLE4_GRAVITON,
        ec2.InstanceSize.MICRO,
      ),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      multiAz: false,
      copyTagsToSnapshot: true,
      removalPolicy: RemovalPolicy.SNAPSHOT,
    };
    const db = props.dbSnapshot
      ? new rds.DatabaseInstanceFromSnapshot(this, 'Db', {
          ...dbProps,
          snapshotIdentifier: props.dbSnapshot,
          // The old secret was deleted with the stack: generate a new one and reset the password
          credentials: rds.SnapshotCredentials.fromGeneratedSecret('app'),
        })
      : new rds.DatabaseInstance(this, 'Db', {
          ...dbProps,
          credentials: rds.Credentials.fromGeneratedSecret('app'),
          databaseName: 'travel',
          allocatedStorage: 20,
          storageEncrypted: true, // a restore inherits encryption from the snapshot
        });
    Tags.of(db).add('travel-rag:db', 'true'); // copied to final snapshots, used to find and prune them

    // ── Ingest: bucket → SQS (+ DLQ)
    const dlq = new sqs.Queue(this, 'IngestDlq', { retentionPeriod: Duration.days(14) });
    const queue = new sqs.Queue(this, 'IngestQueue', {
      visibilityTimeout: Duration.minutes(5),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 3 },
    });
    const bucket = new s3.Bucket(this, 'Docs', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      // Emptied and deleted on `cdk destroy`: the source files live in data/docs, and re-syncing
      // them after a restore costs nothing because ingest_log (in the restored DB) has their hashes
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    for (const event of [s3.EventType.OBJECT_CREATED, s3.EventType.OBJECT_REMOVED]) {
      for (const suffix of INGEST_SUFFIXES) {
        bucket.addEventNotification(event, new s3n.SqsDestination(queue), { suffix });
      }
    }

    // Secrets:
    const appSecret = secretsmanager.Secret.fromSecretNameV2(this, 'AppSecret', 'travel/app');
    const dbSecret = db.secret;
    if (!dbSecret) throw new Error('RDS instance has no generated secret');

    const secrets = {
      ANTHROPIC_API_KEY: ecs.Secret.fromSecretsManager(appSecret, 'ANTHROPIC_API_KEY'),
      VOYAGE_API_KEY: ecs.Secret.fromSecretsManager(appSecret, 'VOYAGE_API_KEY'),
      LANGFUSE_PUBLIC_KEY: ecs.Secret.fromSecretsManager(appSecret, 'LANGFUSE_PUBLIC_KEY'),
      LANGFUSE_SECRET_KEY: ecs.Secret.fromSecretsManager(appSecret, 'LANGFUSE_SECRET_KEY'),
      PGPASSWORD: ecs.Secret.fromSecretsManager(dbSecret, 'password'),
    };

    const environment = {
      PGHOST: db.dbInstanceEndpointAddress,
      PGPORT: db.dbInstanceEndpointPort,
      PGUSER: 'app',
      PGDATABASE: 'travel',
      LANGFUSE_BASE_URL: 'https://cloud.langfuse.com',
      OTEL_COLLECTOR_URL: 'http://localhost:4318',
      AUTH_ISSUER: props.auth.issuer,
      AUTH_CLIENT_ID: props.auth.clientId,
    };

    const image = ecs.ContainerImage.fromAsset('..', {
      platform: Platform.LINUX_AMD64,
      exclude: ['infra', 'node_modules', '.git', '.env', 'data', 'web'],
    });

    const cluster = new ecs.Cluster(this, 'Cluster', {
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    // CloudFront reaches the ALB by this name over HTTPS. ACM re-issues it on each `infra:up`
    // (free, about a minute): the validation record stays in the zone.
    const originCertificate = new acm.Certificate(this, 'OriginCertificate', {
      domainName: ORIGIN_DOMAIN,
      validation: acm.CertificateValidation.fromDns(props.zone),
    });

    const api = new ecsPatterns.ApplicationLoadBalancedFargateService(this, 'Api', {
      cluster,
      cpu: 512,
      memoryLimitMiB: 1024,
      desiredCount: 1,
      minHealthyPercent: 100,
      circuitBreaker: { rollback: true }, // if task failed to start, rollback
      // Migrations run before the server listens; don't let the ALB kill the task meanwhile
      healthCheckGracePeriod: Duration.minutes(5),
      publicLoadBalancer: true,
      protocol: elbv2.ApplicationProtocol.HTTPS,
      certificate: originCertificate,
      domainName: ORIGIN_DOMAIN,
      domainZone: props.zone,
      redirectHTTP: false,
      // Closed to the internet: only CloudFront may connect (below)
      openListener: false,
      taskImageOptions: {
        image,
        containerPort: 3000,
        environment: { ...environment, SERVICE_NAME: 'travel-api' },
        secrets,
      },
    });

    api.targetGroup.configureHealthCheck({ path: '/health' });
    // CloudFront's origin-facing addresses, kept up to date by AWS, so a client can't connect
    // directly and choose its own X-Forwarded-For. They cover every CloudFront distribution, not
    // only ours: the Cognito token, not the network, is what guards the API.
    const cloudFront = ec2.PrefixList.fromLookup(this, 'CloudFrontOrigins', {
      prefixListName: 'com.amazonaws.global.cloudfront.origin-facing',
    });
    api.loadBalancer.connections.allowFrom(cloudFront, ec2.Port.tcp(443), 'CloudFront only');
    // How long the ALB keeps a deregistering task's in-flight requests before cutting them off.
    // Longer than the app's 90s CHAT_TIMEOUT_MS, much shorter than the 300s default that held up
    // every rolling deploy; the app itself also drains on SIGTERM (src/shutdown.ts).
    api.targetGroup.setAttribute('deregistration_delay.timeout_seconds', '100');
    api.service
      .autoScaleTaskCount({ minCapacity: 1, maxCapacity: 4 })
      .scaleOnCpuUtilization('Cpu', { targetUtilizationPercent: 60 });

    const worker = new ecsPatterns.QueueProcessingFargateService(this, 'Worker', {
      cluster,
      cpu: 512,
      memoryLimitMiB: 1024,
      image,
      command: ['node', 'dist/worker.js'],
      minHealthyPercent: 100,
      circuitBreaker: { rollback: true },
      queue,
      minScalingCapacity: 0,
      maxScalingCapacity: 2,
      // The default steps only scale out at 100+ visible messages, so a scaled-to-zero worker
      // would never pick up a handful of uploaded docs.
      scalingSteps: [
        { upper: 0, change: -1 },
        { lower: 1, change: +1 },
      ],
      environment: {
        ...environment,
        SERVICE_NAME: 'travel-worker',
        INGEST_QUEUE_URL: queue.queueUrl,
        MEDIA_BUCKET: props.mediaBucket.bucketName,
      },
      secrets,
    });

    bucket.grantRead(worker.taskDefinition.taskRole);
    props.mediaBucket.grantPut(worker.taskDefinition.taskRole);

    // On `cdk destroy`, autoDeleteObjects empties the bucket, which sends ObjectRemoved events to
    // the queue. A live worker would then delete those documents from the DB BEFORE the final
    // snapshot. Making the worker depend on the auto-delete resource makes CloudFormation delete
    // the worker first (dependents are deleted before their dependencies).
    const autoDeleteObjects = bucket.node.tryFindChild('AutoDeleteObjectsCustomResource');
    if (!autoDeleteObjects) throw new Error('Docs bucket has no auto-delete custom resource');
    worker.service.node.addDependency(autoDeleteObjects);

    // Allow API and Worker connect to RDS
    db.connections.allowDefaultPortFrom(api.service);
    db.connections.allowDefaultPortFrom(worker.service);

    // Metrics:
    const amp = new aps.CfnWorkspace(this, 'Prometheus', { alias: 'travel-rag' });
    const adotConfig = `
extensions:
  sigv4auth:
    region: ${this.region}
receivers:
  otlp:
    protocols:
      http: { endpoint: 0.0.0.0:4318 }
processors:
  batch: {}
exporters:
  prometheusremotewrite:
    endpoint: ${amp.attrPrometheusEndpoint}api/v1/remote_write
    auth: { authenticator: sigv4auth }
service:
  extensions: [sigv4auth]
  pipelines:
    metrics: { receivers: [otlp], processors: [batch], exporters: [prometheusremotewrite] }
`;
    for (const taskDef of [api.taskDefinition, worker.taskDefinition]) {
      taskDef.addContainer('adot', {
        image: ecs.ContainerImage.fromRegistry(
          'public.ecr.aws/aws-observability/aws-otel-collector:latest',
        ),
        environment: { AOT_CONFIG_CONTENT: adotConfig },
        logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'adot' }),
        essential: false,
      });
      taskDef.taskRole.addManagedPolicy(
        iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonPrometheusRemoteWriteAccess'),
      );
    }

    new CfnOutput(this, 'ApiUrl', { value: `https://${WEB_DOMAIN}/api` });
    new CfnOutput(this, 'DocsBucket', { value: bucket.bucketName });
    new CfnOutput(this, 'PrometheusRemoteWrite', {
      value: `${amp.attrPrometheusEndpoint}api/v1/remote_write`,
    });
  }
}
