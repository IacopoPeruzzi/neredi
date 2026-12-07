/// <reference types="vitest/config" />
import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode: _mode }) => {
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [react(), tailwindcss()],
      resolve: {
        alias: {
          '@': path.resolve(__dirname, 'src'),
        }
      },
      test: {
        environment: 'jsdom',
        setupFiles: ['src/test/setup.safety.ts', 'src/test/setup.ts'],
        include: ['src/**/*.test.{ts,tsx}', 'supabase/functions/**/*.test.ts', 'scripts/wiki-index/**/*.test.ts'],
        coverage: {
          provider: 'v8',
          include: ['src/**/*.{ts,tsx}'],
          exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/integrations/supabase/types.ts'],
          // Minimi di coverage: la CI fallisce se si scende sotto. Sono fissi, con ~2 punti di
          // margine sul misurato: NON salgono da soli. Quando la coverage cresce vanno alzati
          // A MANO (misurato meno ~2); non vanno mai abbassati. Valori diversi fra
          // didi-lovable-1 e -2 (divergenza voluta: -2 non ha i test dei componenti, #25).
          thresholds: { statements: 76, branches: 69, functions: 77, lines: 78 },
        },
      },
    };
});
