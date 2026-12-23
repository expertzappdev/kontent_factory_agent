import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';

export default defineConfig([
  ...nextVitals,
  globalIgnores(['.next/**', 'storage/**', 'next-env.d.ts']),
  {
    rules: {
      'no-console': ['error', { allow: ['info', 'warn', 'error'] }],
      'no-unused-vars': 'error',
      'no-empty': 'error',
    },
  },
  {
    // Copied from KontentGro, so its style stays as it is there.
    files: ['src/core/**'],
    rules: { 'no-unused-vars': 'off', 'no-empty': 'off' },
  },
]);
