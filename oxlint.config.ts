import { defineConfig } from 'oxlint'
import core from 'ultracite/oxlint/core'
import vitest from 'ultracite/oxlint/vitest'

export default defineConfig({
  extends: [core, vitest],
  jsPlugins: ['./oxlint-imports.js'],
  env: {
    ...core.env,
    builtin: true,
  },
  ignorePatterns: core.ignorePatterns,
  categories: {
    correctness: 'error',
  },
  rules: {
    'river/canonical-imports': 'error',
    // Effect names a schema and its type alike (`const X = Schema…; type X = typeof X.Type`).
    // TypeScript reports real redeclarations, and Ultracite's ESLint TypeScript preset turns this off too.
    'no-redeclare': 'off',
    // Effect errors are Schema.TaggedError classes defined beside the service that raises them.
    'max-classes-per-file': 'off',
    // It mistakes Schema.TaggedError<E>()(…) for a throw without `new`, and its fix breaks the class.
    'unicorn/throw-new-error': 'off',
  },
})
