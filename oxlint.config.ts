import { defineConfig } from 'oxlint'
import core from 'ultracite/oxlint/core'

export default defineConfig({
  extends: [core],
  env: {
    ...core.env,
    builtin: true,
  },
  ignorePatterns: core.ignorePatterns,
  categories: {
    correctness: 'error',
  },
})
