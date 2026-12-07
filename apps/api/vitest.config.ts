import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC is nodig voor decorator-metadata (emitDecoratorMetadata), die esbuild niet ondersteunt.
// `pnpm test`: alleen tests zonder database of Redis. Integratietests: `pnpm test:int`.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/*.test.ts'],
    exclude: ['test/int/**', 'node_modules/**'],
    passWithNoTests: true,
  },
  plugins: [
    swc.vite({
      jsc: {
        target: 'es2023',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
});
