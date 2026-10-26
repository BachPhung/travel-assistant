import { Stack, type StackProps, RemovalPolicy, CfnOutput, Fn } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import { ROOT_DOMAIN } from './domain';

/**
 * Long-lived DNS: never destroyed by `infra:down`. A new zone gets new name servers, and the
 * registrar (Namecheap) would have to be updated by hand again.
 */
export class DnsStack extends Stack {
  readonly zone: route53.IHostedZone;

  constructor(scope: Construct, id: string, props: StackProps = {}) {
    super(scope, id, props);

    const zone = new route53.PublicHostedZone(this, 'Zone', { zoneName: ROOT_DOMAIN });
    zone.applyRemovalPolicy(RemovalPolicy.RETAIN);
    this.zone = zone;

    // Set these as "Custom DNS" for the domain at Namecheap
    new CfnOutput(this, 'NameServers', {
      value: Fn.join(' ', zone.hostedZoneNameServers ?? []),
    });
  }
}
