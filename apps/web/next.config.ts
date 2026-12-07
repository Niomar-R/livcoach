import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Zelfstandige uitvoer voor de Docker-image; root van de monorepo voor correcte tracing.
  output: 'standalone',
  outputFileTracingRoot: path.join(process.cwd(), '../../'),
};

export default nextConfig;
