const baseNamingConvention = [
  'error',
  {
    selector: 'property',
    modifiers: ['requiresQuotes'],
    format: null,
  },
  {
    selector: 'objectLiteralProperty',
    modifiers: ['requiresQuotes'],
    format: null,
  },
  {
    selector: ['property'],
    format: ['strictCamelCase', 'UPPER_CASE'],
    leadingUnderscore: 'allow',
    filter: {
      // Allow CSS variables, common HTTP headers, library-specific names, paths, and hyphenated/numeric keys
      regex:
        '^(Authorization|Content-Type|Accept|--.*|string_contains|disableCSRFCheck|X-Frameio-.*|/.*|field-.*|class-name|icon-.*|[0-9]+|@typescript-eslint/.*|Variables|Read|Edit|Admin|Bucket|Key|Body|ContentLength|ContentType|Prefix|ContinuationToken|Signature|Expires|CopySource|Delete|Objects|Quiet|ResponseContentDisposition|UploadId|PartNumber)$',
      match: false,
    },
  },
  {
    selector: ['parameter'],
    format: ['strictCamelCase', 'StrictPascalCase'],
    leadingUnderscore: 'allow',
  },
  {
    selector: ['accessor'],
    format: ['strictCamelCase'],
  },
  {
    selector: ['classProperty'],
    format: ['strictCamelCase', 'UPPER_CASE'],
    leadingUnderscore: 'allow',
  },
  {
    selector: ['typeLike'],
    format: ['StrictPascalCase'],
  },
  {
    selector: 'typeParameter',
    format: ['StrictPascalCase'],
    prefix: ['T'],
  },
  {
    selector: ['function'],
    format: ['strictCamelCase', 'StrictPascalCase'],
    leadingUnderscore: 'allow',
  },
  {
    selector: ['classMethod'],
    format: ['strictCamelCase'],
    leadingUnderscore: 'allow',
  },
  {
    selector: ['variable'],
    format: ['strictCamelCase', 'StrictPascalCase', 'UPPER_CASE'],
    leadingUnderscore: 'allow',
  },
]

export default [
  // Bun resolves the TypeScript parser and plugin by name using its native implementations.
  {
    languageOptions: {
      parser: { meta: { name: 'typescript-eslint/parser' } },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { '@typescript-eslint': { meta: { name: '@typescript-eslint/eslint-plugin' } } },
  },
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/packages/db/src/generated/**',
      '**/packages/core/src/generated/**',
      '**/data/**',
      '**/packages/core/src/provider/generator/**',
      '**/packages/webui/components/ui/**',
      '**/packages/webui/paraglide/**',
      '**/packages/webui/public/**',
    ],
  },
  {
    // Preserve the recommended rules previously enabled by ESLint and typescript-eslint.
    rules: {
      'constructor-super': 'error',
      'for-direction': 'error',
      'getter-return': 'error',
      'no-async-promise-executor': 'error',
      'no-case-declarations': 'error',
      'no-class-assign': 'error',
      'no-compare-neg-zero': 'error',
      'no-cond-assign': 'error',
      'no-const-assign': 'error',
      'no-constant-binary-expression': 'error',
      'no-constant-condition': 'error',
      'no-control-regex': 'error',
      'no-debugger': 'error',
      'no-delete-var': 'error',
      'no-dupe-args': 'error',
      'no-dupe-class-members': 'error',
      'no-dupe-else-if': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-empty': 'error',
      'no-empty-character-class': 'error',
      'no-empty-pattern': 'error',
      'no-empty-static-block': 'error',
      'no-ex-assign': 'error',
      'no-extra-boolean-cast': 'error',
      'no-fallthrough': 'error',
      'no-func-assign': 'error',
      'no-global-assign': 'error',
      'no-import-assign': 'error',
      'no-invalid-regexp': 'error',
      'no-irregular-whitespace': 'error',
      'no-loss-of-precision': 'error',
      'no-misleading-character-class': 'error',
      'no-new-native-nonconstructor': 'error',
      'no-nonoctal-decimal-escape': 'error',
      'no-obj-calls': 'error',
      'no-octal': 'error',
      'no-prototype-builtins': 'error',
      'no-redeclare': 'error',
      'no-regex-spaces': 'error',
      'no-self-assign': 'error',
      'no-setter-return': 'error',
      'no-shadow-restricted-names': 'error',
      'no-sparse-arrays': 'error',
      'no-this-before-super': 'error',
      'no-unassigned-vars': 'error',
      'no-undef': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-negation': 'error',
      'no-unsafe-optional-chaining': 'error',
      'no-unused-labels': 'error',
      'no-unused-private-class-members': 'error',
      'no-useless-assignment': 'error',
      'no-useless-backreference': 'error',
      'no-useless-catch': 'error',
      'no-useless-escape': 'error',
      'no-with': 'error',
      'preserve-caught-error': 'error',
      'require-yield': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      '@typescript-eslint/no-array-constructor': 'error',
      '@typescript-eslint/no-duplicate-enum-values': 'error',
      '@typescript-eslint/no-empty-object-type': 'error',
      '@typescript-eslint/no-extra-non-null-assertion': 'error',
      '@typescript-eslint/no-misused-new': 'error',
      '@typescript-eslint/no-namespace': 'error',
      '@typescript-eslint/no-non-null-asserted-optional-chain': 'error',
      '@typescript-eslint/no-require-imports': 'error',
      '@typescript-eslint/no-this-alias': 'error',
      '@typescript-eslint/no-unnecessary-type-constraint': 'error',
      '@typescript-eslint/no-unsafe-declaration-merging': 'error',
      '@typescript-eslint/no-unsafe-function-type': 'error',
      '@typescript-eslint/no-unused-expressions': 'error',
      '@typescript-eslint/no-unused-vars': 'error',
      '@typescript-eslint/no-wrapper-object-types': 'error',
      '@typescript-eslint/prefer-as-const': 'error',
      '@typescript-eslint/prefer-namespace-keyword': 'error',
      '@typescript-eslint/triple-slash-reference': 'error',
    },
  },
  {
    files: ['**/*.{ts,tsx,cts,mts}'],
    rules: {
      'constructor-super': 'off',
      'getter-return': 'off',
      'no-class-assign': 'off',
      'no-const-assign': 'off',
      'no-dupe-args': 'off',
      'no-dupe-class-members': 'off',
      'no-dupe-keys': 'off',
      'no-func-assign': 'off',
      'no-import-assign': 'off',
      'no-new-native-nonconstructor': 'off',
      'no-obj-calls': 'off',
      'no-redeclare': 'off',
      'no-setter-return': 'off',
      'no-this-before-super': 'off',
      'no-undef': 'off',
      'no-unreachable': 'off',
      'no-unsafe-negation': 'off',
      'no-with': 'off',
      'no-var': 'error',
      'prefer-const': 'error',
      'prefer-rest-params': 'error',
      'prefer-spread': 'error',
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/naming-convention': baseNamingConvention,
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    ignores: [
      '**/*.test.*',
      '**/*.spec.*',
      '**/e2e/**',
      '**/test/**',
      '**/testing/**',
      '**/*test-utils.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            ":matches(TSAsExpression, TSTypeAssertion) > :matches(TSAsExpression, TSTypeAssertion).expression[typeAnnotation.type='TSUnknownKeyword']",
          message: 'Narrow or validate the input instead of casting through unknown.',
        },
      ],
    },
  },
  {
    // Operations hold policy and orchestration only; data access belongs in core services.
    files: ['packages/core/src/operations/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@shumai/db',
              importNames: ['prisma'],
              message: 'Operations must call core services instead of the Prisma client.',
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      '@typescript-eslint/naming-convention': baseNamingConvention.map((q) => {
        if (
          typeof q === 'object' &&
          (q.selector === 'property' ||
            (Array.isArray(q.selector) && q.selector.includes('property'))) &&
          Array.isArray(q.format)
        ) {
          return {
            ...q,
            format: [...q.format, 'StrictPascalCase'],
          }
        }
        return q
      }),
    },
  },
]
