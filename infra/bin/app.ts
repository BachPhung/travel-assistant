import { App } from 'aws-cdk-lib';
import { buildStacks } from '../lib/stacks';

buildStacks(new App(), {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION,
});
