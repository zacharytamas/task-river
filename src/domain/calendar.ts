import {
  DateTime,
  Effect,
  Option,
  Schema,
  SchemaGetter,
  SchemaIssue,
} from 'effect'

import { wallClock, zone } from '#domain/time.ts'

export const EventId = Schema.String.pipe(Schema.brand('EventId'))
export type EventId = typeof EventId.Type

const fields = {
  id: EventId,
  title: Schema.String,
}

/** Informational only. All-day events never block time. */
export const AllDayEvent = Schema.Struct({
  ...fields,
  isAllDay: Schema.Literal(true),
})
export type AllDayEvent = typeof AllDayEvent.Type

export const TimedEvent = Schema.Struct({
  ...fields,
  isAllDay: Schema.Literal(false),
  start: Schema.DateTimeUtc,
  end: Schema.DateTimeUtc,
})
export type TimedEvent = typeof TimedEvent.Type

/** Fastmail gives a wall-clock start, a zone (null means floating), and a duration. */
const FastmailTimedEvent = Schema.Struct({
  ...fields,
  isAllDay: Schema.Literal(false),
  start: Schema.String,
  // shortcut: day components count as 24 hours, so a multi-day timed event
  // that spans a DST change ends an hour off. Upgrade if such events appear.
  duration: Schema.DurationFromIsoString,
  timeZone: Schema.NullOr(Schema.TimeZoneNamedFromString),
}).pipe(
  Schema.decodeTo(TimedEvent, {
    decode: SchemaGetter.transformEffect((e) =>
      Option.match(wallClock(e.start, e.timeZone ?? zone), {
        onNone: () =>
          Effect.fail(
            new SchemaIssue.InvalidValue(
              { expected: 'a wall-clock date and time' },
              e.start
            )
          ),
        onSome: (start) =>
          Effect.succeed({
            ...e,
            start,
            end: DateTime.addDuration(start, e.duration),
          }),
      })
    ),
    encode: SchemaGetter.forbiddenEncoding,
  })
)

export type CalendarEvent = AllDayEvent | TimedEvent

/** The payload of Fastmail's `search_events`. */
export const SearchEvents = Schema.Struct({
  items: Schema.Array(Schema.Union([AllDayEvent, FastmailTimedEvent])),
})
