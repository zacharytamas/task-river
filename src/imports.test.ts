import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

describe('canonical imports', () => {
  it('rejects relative and malformed paths in the project Oxlint config', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'river-imports-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const file = path.join(dir, 'imports.ts')
    const invalid = [
      "import '#/preview-report.ts'",
      "import '#domain//plan.ts'",
      "import './routes.ts'",
      "import lib = require('./lib.ts')",
      "export type { Action } from '../domain/omnifocus.ts'",
      "export type Plan = import('./domain/plan.ts').PlanInput",
      "export const quoted = () => import('./domain/time.ts')",
      'export const fixed = () => import(`./domain/time.ts`)',
      `export const lazy = (name: string) => import(\`../domain/\${name}.ts\`)`,
    ]
    const valid = [
      'export const library = lib',
      "export { AppRoute } from '#routes.ts'",
      `export const load = (name: string) => import(\`#domain/\${name}.ts\`)`,
      "export const external = () => import('effect')",
    ]
    writeFileSync(file, [...invalid, ...valid].join('\n\n'))
    const result = spawnSync(
      'oxlint',
      ['-c', 'oxlint.config.ts', '-f', 'json', file],
      {
        encoding: 'utf-8',
      }
    )
    expect(result.status).toBe(1)
    const { diagnostics } = JSON.parse(result.stdout)
    expect(diagnostics).toMatchObject(
      invalid.map((_, index) => ({
        code: 'river(canonical-imports)',
        labels: [{ span: { line: 2 * index + 1 } }],
      }))
    )
  })
})
