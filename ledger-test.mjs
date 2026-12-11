import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openLedger } from './ledger.mjs'
import { river, marker } from './sync.mjs'

test('hard exit after simulated remote create: new process recovers, later runs cannot resend', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'river-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'state.sqlite'),
    remote = join(dir, 'fixture.json')
  const script = `import {openLedger} from ${JSON.stringify(new URL('./ledger.mjs', import.meta.url).href)};import {writeFileSync} from 'node:fs';const l=openLedger(process.argv[1]);const c=l.claim('A');if(!c.maySend)throw Error('unexpected prior claim');writeFileSync(process.argv[2],JSON.stringify({id:'original',description:'task-river:v1:'+c.intent.key,calendarIds:{C4B26:true}}));process.kill(process.pid,'SIGKILL');`
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, path, remote])
  assert.equal(child.signal, 'SIGKILL')
  const l = openLedger(path)
  try {
    assert.equal(l.lookup('A').eventId, null)
    assert.equal(l.claim('A').maySend, false)
    const evt = JSON.parse(readFileSync(remote, 'utf8'))
    assert.equal(l.recover('A', { complete: true, events: [evt] }).eventId, 'original')
  } finally {
    l.close()
  }
  const fresh = openLedger(path)
  try {
    assert.equal(fresh.claim('A').maySend, false)
    assert.equal(fresh.lookup('A').eventId, 'original')
  } finally {
    fresh.close()
  }
})
test('missing, partial, duplicate and wrong-calendar results leave the intent unresolved', () => {
  const l = openLedger(':memory:')
  try {
    const { intent } = l.claim('A')
    const e = { id: 'e', calendarIds: { [river]: true }, description: marker(intent.key) }
    for (const v of [
      { complete: false, events: [e] },
      { complete: true, events: [] },
      { complete: true, events: [e, { ...e, id: 'f' }] },
      { complete: true, events: [{ ...e, calendarIds: { other: true } }] },
      { complete: true, events: [{ ...e, description: 'same title is not proof' }] },
    ])
      assert.throws(() => l.recover('A', v))
    assert.equal(l.lookup('A').eventId, null)
    assert.equal(l.claim('A').maySend, false)
  } finally {
    l.close()
  }
})
