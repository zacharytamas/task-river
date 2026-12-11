import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

import { marker, river } from './sync.ts'

export interface LedgerIntent {
  id: string
  key: string
  eventId: string | null
}
export interface InventoryEvent {
  id?: string
  calendarIds?: Record<string, boolean>
  description?: string
}
export interface Inventory {
  complete: boolean
  events: InventoryEvent[]
}

// One durable claim per task. Losing the create response never grants a second send.
export const openLedger = (path: string) => {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS creates (
      task TEXT PRIMARY KEY NOT NULL, key TEXT NOT NULL UNIQUE,
      eventId TEXT UNIQUE
    ) STRICT;`)
  const lookup = db.prepare(
    'SELECT task AS id, key, eventId FROM creates WHERE task=?'
  )
  const insert = db.prepare(
    'INSERT INTO creates(task,key) VALUES (?,?) ON CONFLICT(task) DO NOTHING'
  )
  const bind = db.prepare(
    'UPDATE creates SET eventId=? WHERE task=? AND key=? AND (eventId IS NULL OR eventId=?)'
  )
  // The STRICT schema guarantees the row shape.
  const read = (id: string) =>
    lookup.get(id) as unknown as LedgerIntent | undefined
  return {
    close: () => db.close(),
    lookup: read,
    claim(id: string) {
      const created = insert.run(id, randomUUID()).changes === 1
      return { maySend: created, intent: read(id) as LedgerIntent }
    },
    recover(id: string, inventory: Inventory) {
      const intent = read(id)
      if (!intent || inventory.complete !== true) {
        throw new Error('Missing intent or incomplete lookup')
      }
      const hits = inventory.events.filter(
        (e) =>
          e.calendarIds?.[river] === true &&
          Object.keys(e.calendarIds).length === 1 &&
          e.description === marker(intent.key)
      )
      const [hit, ...others] = hits
      const eventId = hit?.id
      if (
        others.length > 0 ||
        !eventId ||
        (intent.eventId && intent.eventId !== eventId)
      ) {
        throw new Error('Cannot prove unique event ownership; no retry')
      }
      if (!bind.run(eventId, id, intent.key, eventId).changes) {
        throw new Error('Mapping changed during recovery')
      }
      return read(id) as LedgerIntent
    },
  }
}
