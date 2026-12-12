import { DateTime, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { SearchEvents } from '#domain/calendar.ts'
import type { CalendarEvent } from '#domain/calendar.ts'

const decode = Schema.decodeUnknownSync(SearchEvents)

const event = (overrides: object = {}) => ({
  id: 'e1',
  title: 'Dentist',
  isAllDay: false,
  start: '2026-12-11T10:00:00',
  duration: 'PT1H30M',
  timeZone: 'America/New_York',
  recurrenceId: null,
  participants: null,
  ...overrides,
})

const span = (e: CalendarEvent | undefined) => {
  if (e === undefined || e.isAllDay) {
    throw new Error('Expected a timed event')
  }
  return [DateTime.formatIso(e.start), DateTime.formatIso(e.end)]
}

describe(SearchEvents, () => {
  it('turns a wall-clock start and duration into an instant span', () => {
    const [e] = decode({ items: [event()] }).items
    expect(span(e)).toStrictEqual([
      '2026-12-11T15:00:00.000Z',
      '2026-12-11T16:30:00.000Z',
    ])
  })

  it('honors the event zone', () => {
    const [e] = decode({
      items: [event({ timeZone: 'America/Los_Angeles' })],
    }).items
    expect(span(e)).toStrictEqual([
      '2026-12-11T18:00:00.000Z',
      '2026-12-11T19:30:00.000Z',
    ])
  })

  it('reads a floating time as New York time', () => {
    const [e] = decode({ items: [event({ timeZone: null })] }).items
    expect(span(e)).toStrictEqual([
      '2026-12-11T15:00:00.000Z',
      '2026-12-11T16:30:00.000Z',
    ])
  })

  it('measures a duration across fall-back in real time', () => {
    const [e] = decode({
      items: [event({ start: '2026-11-01T00:30:00', duration: 'PT2H' })],
    }).items
    expect(span(e)).toStrictEqual([
      '2026-11-01T04:30:00.000Z',
      '2026-11-01T06:30:00.000Z',
    ])
  })

  it('keeps all-day events without giving them a span', () => {
    const [e] = decode({
      items: [
        event({
          isAllDay: true,
          start: '2026-12-11T00:00:00',
          duration: 'P1D',
          timeZone: null,
        }),
      ],
    }).items
    expect(e).toMatchObject({ isAllDay: true })
    expect(e).not.toHaveProperty('end')
  })

  it.each([
    [
      'an unparseable start',
      { start: 'noon' },
      'Expected a wall-clock date and time',
    ],
    [
      'a month-long duration',
      { duration: 'P1M' },
      'Expected an ISO 8601 duration without years or months',
    ],
    [
      'an unknown zone',
      { timeZone: 'Mars/Olympus' },
      'Expected a valid IANA time zone',
    ],
    ['a missing title', { title: undefined }, 'Expected string'],
  ])('fails the read on %s', (_, overrides, message) => {
    expect(() => decode({ items: [event(overrides)] })).toThrow(message)
  })

  it('fails the read when Fastmail changes the payload shape', () => {
    expect(() => decode({ events: [event()] })).toThrow('Missing key')
  })
})
