import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { marker, river } from './sync.mjs'

// One durable claim per task. Losing the create response never grants a second send.
export function openLedger(path) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS creates (
      task TEXT PRIMARY KEY NOT NULL, key TEXT NOT NULL UNIQUE,
      eventId TEXT UNIQUE
    ) STRICT;`)
  const lookup = db.prepare('SELECT task AS id, key, eventId FROM creates WHERE task=?')
  const insert = db.prepare(
    'INSERT INTO creates(task,key) VALUES (?,?) ON CONFLICT(task) DO NOTHING',
  )
  const bind = db.prepare(
    'UPDATE creates SET eventId=? WHERE task=? AND key=? AND (eventId IS NULL OR eventId=?)',
  )
  return {
    close: () => db.close(),
    lookup: (id) => lookup.get(id),
    claim(id) {
      const created = insert.run(id, randomUUID()).changes === 1
      return { maySend: created, intent: lookup.get(id) }
    },
    recover(id, inventory) {
      const intent = lookup.get(id)
      if (!intent || inventory.complete !== true) throw Error('Missing intent or incomplete lookup')
      const hits = inventory.events.filter(
        (e) =>
          e.calendarIds?.[river] === true &&
          Object.keys(e.calendarIds).length === 1 &&
          e.description === marker(intent.key),
      )
      if (hits.length !== 1 || !hits[0].id || (intent.eventId && intent.eventId !== hits[0].id))
        throw Error('Cannot prove unique event ownership; no retry')
      const eventId = hits[0].id
      if (!bind.run(eventId, id, intent.key, eventId).changes)
        throw Error('Mapping changed during recovery')
      return lookup.get(id)
    },
  }
}
