import globals from 'globals';
import vitest from '@vitest/eslint-plugin';

export default [
  {
    ignores: [
      'dist/',
      'coverage/',
      '**/.*/', // Nested worktrees, Python environments and tool caches.
      // Generated models, excluding their hand-written decoder.
      'src/ai/*PolicyWeights.js',
      '!src/ai/unpackPolicyWeights.js',
      // Bot files are bare function bodies with top-level returns.
      'bots/',
      'community-bots/',
    ],
  },
  {
    files: ['**/*.{js,jsx,mjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      'arrow-body-style': ['error', 'as-needed'],
      'prefer-arrow-callback': 'error',
      'prefer-const': 'error',
      'prefer-rest-params': 'error',
      'prefer-spread': 'error',
      'prefer-template': 'error',
      'no-var': 'error',
      'object-shorthand': ['error', 'always'],
      'no-useless-constructor': 'error',
      'no-useless-rename': 'error',
      'no-duplicate-imports': 'error',
      'no-undef': 'error',
      'spaced-comment': ['error', 'always'],
      'no-unused-vars': 'warn',
      'no-shadow': 'warn',
      'no-prototype-builtins': 'warn',
    },
  },
  {
    plugins: { vitest },
    files: ['tests/**/*.{js,jsx,mjs}'],
    languageOptions: { globals: vitest.environments.env.globals },
    rules: {
      ...vitest.configs.recommended.rules,
      // Seeded cases can assert different outcomes for attacks, passes and wins.
      'vitest/no-conditional-expect': 'off',
      'vitest/valid-title': 'off',
      'vitest/expect-expect': 'off',
    },
  },
];
