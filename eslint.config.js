import js from '@eslint/js';
import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import eslintConfigPrettier from 'eslint-config-prettier';

const globals = {
  process: 'readonly',
  Buffer: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  fetch: 'readonly',
  AbortController: 'readonly',
  RequestInit: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
};

/** 客户端（浏览器）代码允许引用的 @core 纯函数模块白名单 */
const CLIENT_CORE_ALLOWLIST = [
  '@core/utils/task-filter',
  '@core/utils/product-query',
  '@core/merge-sku',
  '@core/yishou-deeplink',
];

export default [
  js.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tsparser,
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
      ecmaVersion: 2022,
      sourceType: 'module',
      globals,
    },
    plugins: {
      '@typescript-eslint': tseslint,
      prettier: eslintConfigPrettier,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...eslintConfigPrettier.rules,
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'off',
      'no-undef': 'off',
    },
  },
  {
    files: ['web/**/*.ts'],
    languageOptions: {
      parser: tsparser,
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
      ecmaVersion: 2022,
      sourceType: 'module',
      globals,
    },
    plugins: {
      '@typescript-eslint': tseslint,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'off',
      'no-undef': 'off',
    },
  },
  {
    // 浏览器侧模块：只允许契约类型与显式白名单内的纯函数模块
    files: [
      'web/composables/**/*.ts',
      'web/utils/**/*.ts',
      'web/stores/**/*.ts',
      'web/pages/**/*.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@core',
              allowTypeImports: true,
              message:
                '客户端代码禁止从 @core 桶入口导入运行时实现（会拖入 Node 依赖）；类型请从 @core/contract 导入，纯函数请从白名单模块导入',
            },
          ],
          patterns: [
            {
              // 用正则精确放行白名单：ESLint 的 group 否定模式在子路径上不可靠
              regex: `^@core/(?!contract(?:/|$)|(?:${CLIENT_CORE_ALLOWLIST.map(m => m.slice('@core/'.length)).join('|')})$)`,
              allowTypeImports: true,
              message:
                '客户端代码只允许导入 @core/contract 与 @core 纯函数白名单（utils/task-filter、utils/product-query、merge-sku、yishou-deeplink）',
            },
          ],
        },
      ],
    },
  },
  {
    ignores: ['dist/', 'node_modules/', '**/*.js', '**/*.test.ts', '**/*.example.ts', 'web/.nuxt/**', 'web/.output/**'],
  },
];
