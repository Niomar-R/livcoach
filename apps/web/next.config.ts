import path from 'node:path';
import type { NextConfig } from 'next';

// Intern adres van de API. Rewrites worden bij het bouwen vastgelegd (zie docs/SAAS_ARCHITECTURE.md §6):
// in productie routeert de ingress `/api/v1/` op elke tenanthost bij voorkeur rechtstreeks naar de API;
// deze rewrite is voor lokaal gebruik en voor omgevingen zonder ingress-routering.
const apiInternalUrl = (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000').replace(
  /\/$/u,
  '',
);

const nextConfig: NextConfig = {
  // Zelfstandige uitvoer voor de Docker-image; root van de monorepo voor correcte tracing.
  output: 'standalone',
  outputFileTracingRoot: path.join(process.cwd(), '../../'),
  poweredByHeader: false,
  transpilePackages: ['@livcoach/api-client'],
  // Lokaal draait Trainer Web op `<slug>.localhost:3000`.
  allowedDevOrigins: ['*.localhost'],
  // Same-origin proxy (D-129): de browser praat uitsluitend met de eigen oorsprong (`<slug>.<domein>`),
  // dus cookies zijn host-only (`__Host-`), SameSite=Strict en er is geen CORS nodig. Alleen de routes van
  // de tenantkant: nooit `/api/v1/platform/` (Control Plane). Uploads gaan via `/storage` (route handler).
  async rewrites() {
    return ['auth', 'tenant', 'crm', 'scheduling', 'privacy', 'public'].map((area) => ({
      source: `/api/v1/${area}/:path*`,
      destination: `${apiInternalUrl}/api/v1/${area}/:path*`,
    }));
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
