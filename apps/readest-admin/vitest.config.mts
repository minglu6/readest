import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  test: {
    // jsdom is needed for component tests (Button, future SGTP atoms).
    // Library / API tests don't depend on the DOM; they work fine on jsdom too.
    environment: 'jsdom',
    include: ['src/__tests__/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.next/**', 'src/__tests__/setup.ts'],
    setupFiles: ['src/__tests__/setup.ts'],
  },
});
