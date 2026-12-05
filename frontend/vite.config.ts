import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // shared is consumed as TypeScript source in the browser (it is built to CommonJS for the backend)
  resolve: { alias: { '@jli/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)) } },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    css: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/vite-env.d.ts'],
      reporter: ['text-summary', 'text'],
      // Fails `pnpm test:cov` (and CI) if any metric drops below 85%.
      thresholds: { statements: 85, branches: 85, functions: 85, lines: 85 },
    },
  },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3001' } },
});
