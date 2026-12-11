import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'

import { openLedger } from './ledger.ts'
import type { Inventory } from './ledger.ts'
import { river, marker } from './sync.ts'

/** Runs a separate process that claims A, records the remote create, then is SIGKILLed before mapping it. */
const crashAfterRemoteCreate = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'river-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const state = path.join(dir, 'state.sqlite')
  const remote = path.join(dir, 'fixture.json')
  const script = `import {openLedger} from ${JSON.stringify(new URL('ledger.ts', import.meta.url).href)};import {writeFileSync} from 'node:fs';const l=openLedger(process.argv[1]);const c=l.claim('A');if(!c.maySend)throw Error('unexpected prior claim');writeFileSync(process.argv[2],JSON.stringify({id:'original',description:'task-river:v1:'+c.intent.key,calendarIds:{C4B26:true}}));process.kill(process.pid,'SIGKILL');`
  const child = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    script,
    state,
    remote,
  ])
  return { state, remote, signal: child.signal }
}

describe(openLedger, () => {
  it('hard exit after simulated remote create: new process recovers without resending', () => {
    const { state, remote, signal } = crashAfterRemoteCreate()
    expect(signal).toBe('SIGKILL')
    const l = openLedger(state)
    try {
      expect(l.lookup('A')?.eventId).toBeNull()
      expect(l.claim('A').maySend).toBeFalsy()
      const evt = JSON.parse(readFileSync(remote, 'utf-8'))
      expect(l.recover('A', { complete: true, events: [evt] }).eventId).toBe(
        'original'
      )
    } finally {
      l.close()
    }
  })

  it('hard exit after simulated remote create: later runs after recovery cannot resend', () => {
    const { state, remote, signal } = crashAfterRemoteCreate()
    expect(signal).toBe('SIGKILL')
    const l = openLedger(state)
    try {
      l.recover('A', {
        complete: true,
        events: [JSON.parse(readFileSync(remote, 'utf-8'))],
      })
    } finally {
      l.close()
    }
    const fresh = openLedger(state)
    try {
      expect(fresh.claim('A').maySend).toBeFalsy()
      expect(fresh.lookup('A')?.eventId).toBe('original')
    } finally {
      fresh.close()
    }
  })

  it('missing, partial, duplicate and wrong-calendar results leave the intent unresolved', () => {
    const l = openLedger(':memory:')
    try {
      const { intent } = l.claim('A')
      const e = {
        id: 'e',
        calendarIds: { [river]: true },
        description: marker(intent.key),
      }
      const unproven = 'Cannot prove unique event ownership'
      const cases: [Inventory, string][] = [
        [{ complete: false, events: [e] }, 'incomplete lookup'],
        [{ complete: true, events: [] }, unproven],
        [{ complete: true, events: [e, { ...e, id: 'f' }] }, unproven],
        [
          { complete: true, events: [{ ...e, calendarIds: { other: true } }] },
          unproven,
        ],
        [
          {
            complete: true,
            events: [{ ...e, description: 'same title is not proof' }],
          },
          unproven,
        ],
      ]
      for (const [inventory, message] of cases) {
        expect(() => l.recover('A', inventory)).toThrow(message)
      }
      expect(l.lookup('A')?.eventId).toBeNull()
      expect(l.claim('A').maySend).toBeFalsy()
    } finally {
      l.close()
    }
  })
})
