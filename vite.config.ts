import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// O app é publicado em https://appsaborpurezza.github.io/rastreabilidade/
export default defineConfig({
  base: '/rastreabilidade/',
  plugins: [react()],
  build: {
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
  },
});
