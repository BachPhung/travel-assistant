// Registered at Namecheap; its name servers point at the Route 53 zone in the TravelDns stack
export const ROOT_DOMAIN = 'bachphung.dev';
// The web app: CloudFront serves the bundle and forwards /api/* to the ALB
export const WEB_DOMAIN = ROOT_DOMAIN;
// The ALB's own name, only for CloudFront to reach it over HTTPS (its security group admits no one else)
export const ORIGIN_DOMAIN = `origin.${ROOT_DOMAIN}`;
