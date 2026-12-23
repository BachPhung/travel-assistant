// Registered at Namecheap, which also hosts its DNS (an ALIAS record points it at CloudFront)
export const WEB_DOMAIN = 'bachphung.dev';

// CloudFront adds this header to what it forwards to the API, and the API refuses requests without
// it (src/origin-guard.ts). Both sides read this one reference, so they cannot drift apart. The
// version is pinned: to rotate, put a new parameter version, change the number, deploy both stacks.
export const ORIGIN_SECRET_HEADER = 'x-origin-secret';
export const ORIGIN_SECRET = '{{resolve:ssm:/travel/origin-secret:1}}';
