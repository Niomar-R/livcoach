import path from 'node:path';
import type { NextConfig } from 'next';

// Intern adres van de API. Rewrites worden bij het bouwen vastgelegd (zie docs/SAAS_ARCHITECTURE.md §6):
// in productie bij voorkeur routeert de ingress `/api/v1/` op de adminhost rechtstreeks naar de API en is
// deze rewrite alleen voor lokaal gebruik en voor omgevingen zonder ingress-routering.
const apiInternalUrl = (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000').replace(
  /\/$/u,
  '',
);

// Objectopslag voor ondertekende uploads (alleen lokaal en in CI; in productie routeert de ingress
// `/storage/` naar de opslag). De handtekening dekt de host, dus de proxy behoudt het pad exact.
const storageInternalUrl = (process.env.S3_ENDPOINT ?? 'http://127.0.0.1:8333').replace(/\/$/u, '');

const nextConfig: NextConfig = {
  // Zelfstandige uitvoer voor de Docker-image; root van de monorepo voor correcte tracing.
  output: 'standalone',
  outputFileTracingRoot: path.join(process.cwd(), '../../'),
  poweredByHeader: false,
  transpilePackages: ['@livcoach/api-client'],
  // Same-origin proxy (D-129): de browser praat uitsluitend met de eigen oorsprong, dus cookies zijn
  // host-only (`__Host-`), SameSite=Strict en er is geen CORS nodig. Alleen de platformroutes.
  async rewrites() {
    return [
      {
        source: '/api/v1/platform/:path*',
        destination: `${apiInternalUrl}/api/v1/platform/:path*`,
      },
      // Publieke logolevering (pre- en post-login), zie DESIGN_SYSTEM.md.
      {
        source: '/api/v1/public/:path*',
        destination: `${apiInternalUrl}/api/v1/public/:path*`,
      },
      { source: '/storage/:path*', destination: `${storageInternalUrl}/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: '/((?!_next/static|_next/image).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
          },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
    ];
  },
};

export default nextConfig;
