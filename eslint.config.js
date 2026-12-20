// @ts-check
const eslint = require('@eslint/js');
const angular = require('angular-eslint');
const prettier = require('eslint-plugin-prettier');
const { defineConfig, globalIgnores } = require('eslint/config');
const tseslint = require('typescript-eslint');
const quotedAttributes = require('./scripts/quoted-attributes.cjs');

const testFiles = ['**/*.{spec,test}.*', '**/{test,tests,__tests__}/**'];

module.exports = defineConfig(
  globalIgnores(['.angular/**', 'coverage/**', 'dist/**', 'release/**', 'out-tsc/**', 'tmp/**']),

  {
    files: ['**/*.{ts,tsx,mts,cts,js,mjs,cjs}'],
    rules: {
      'padding-line-between-statements': [
        'error',
        { blankLine: 'never', prev: ['import', 'cjs-import'], next: ['import', 'cjs-import'] },
      ],
    },
  },

  {
    files: ['**/*.{ts,js,mjs,cjs}'],
    ignores: testFiles,
    plugins: { prettier },
    rules: { 'prettier/prettier': 'error' },
  },

  {
    files: testFiles.map((pattern) => [pattern, '**/*.{js,cjs,mjs}']),
    extends: [eslint.configs.recommended],
    languageOptions: {
      globals: { process: 'readonly', URL: 'readonly' },
    },
  },

  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended],
  },

  {
    files: ['**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
    plugins: { local: { rules: { 'quoted-attributes': quotedAttributes } } },
    rules: { 'local/quoted-attributes': 'error' },
  },
);
