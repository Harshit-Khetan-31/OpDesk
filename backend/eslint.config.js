// ESLint flat config (ESLint 10 + typescript-eslint 8).
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['dist/**', 'node_modules/**', 'data/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': 'error', // use the pino logger instead
    },
  },
  {
    // Command-line scripts (db:migrate, db:reset, db:seed) print plain lines to the terminal.
    files: ['app/scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
);
