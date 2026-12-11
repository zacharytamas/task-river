import { DateTime, Option } from 'effect'
import { describe, expect, it } from 'vitest'

import {
  addDays,
  LocalDate,
  localDate,
  wallClock,
  window,
} from '#domain/time.ts'

const iso = (t: DateTime.DateTime) => DateTime.formatIso(t)
const day = LocalDate.make

describe(window, () => {
  it('uses Eastern Standard Time in winter', () => {
    const w = window(day('2026-12-11'), '06:00', '23:00')
    expect([iso(w.start), iso(w.end)]).toStrictEqual([
      '2026-12-11T11:00:00.000Z',
      '2026-12-12T04:00:00.000Z',
    ])
  })

  it('keeps local clock times on the spring-forward day', () => {
    const w = window(day('2027-03-14'), '06:00', '23:00')
    expect([iso(w.start), iso(w.end)]).toStrictEqual([
      '2027-03-14T10:00:00.000Z',
      '2027-03-15T03:00:00.000Z',
    ])
  })

  it('keeps local clock times on the fall-back day', () => {
    const w = window(day('2026-11-01'), '06:00', '23:00')
    expect([iso(w.start), iso(w.end)]).toStrictEqual([
      '2026-11-01T11:00:00.000Z',
      '2026-11-02T04:00:00.000Z',
    ])
  })
})

describe(wallClock, () => {
  it('moves a time skipped by spring-forward to after the jump', () => {
    expect(iso(Option.getOrThrow(wallClock('2027-03-14T02:30:00')))).toBe(
      '2027-03-14T07:30:00.000Z'
    )
  })

  it('takes the first of a time repeated by fall-back', () => {
    expect(iso(Option.getOrThrow(wallClock('2026-11-01T01:30:00')))).toBe(
      '2026-11-01T05:30:00.000Z'
    )
  })

  it('rejects a malformed time', () => {
    expect(Option.isNone(wallClock('tomorrow evening'))).toBeTruthy()
  })
})

describe(localDate, () => {
  it('names the New York day, not the UTC day', () => {
    expect(localDate(DateTime.makeUnsafe('2026-12-12T03:30:00Z'))).toBe(
      day('2026-12-11')
    )
  })

  it('steps across a month boundary', () => {
    expect(addDays(day('2026-12-31'), 1)).toBe(day('2027-01-01'))
  })
})
