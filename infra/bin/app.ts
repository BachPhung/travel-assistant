import { App } from 'aws-cdk-lib';
import { TravelStack } from '../lib/travel-stack';

const app = new App();
new TravelStack(app, 'TravelRagDev', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
});
