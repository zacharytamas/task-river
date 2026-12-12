// @effect-diagnostics experimentalApiUsage:off
import { DateTime, Effect } from 'effect'
import { HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { describe, expect, it } from 'vitest'

import type { Agenda } from '../agenda.ts'
import { EventId } from '../domain/calendar.ts'
import { at, id, MONDAY_8AM } from '../domain/fixtures.ts'
import { AppNoDeps } from './app.ts'
import { AgendaUnavailable } from './get-agenda.ts'
import { AppRoute } from './routes.ts'

const agenda: Agenda = {
  now: MONDAY_8AM,
  signal: 'ROOM',
  headline: 'ROOM: The work fits.',
  events: [
    {
      id: EventId.make('standup'),
      title: 'Standup',
      start: MONDAY_8AM,
      end: DateTime.add(MONDAY_8AM, { minutes: 30 }),
    },
  ],
  blocks: [
    {
      id: id('bank'),
      title: 'Call the bank',
      start: at('2026-12-15T09:00'),
      end: at('2026-12-15T09:15'),
      placement: 'Scheduled',
      estimated: false,
    },
  ],
}

const page = HtmlScene.make(AppNoDeps, { route: AppRoute.Week() })
// Each Scene step throws when its expectation fails, so the promise resolves only if all held.
const scene = (run: (s: Effect.Success<typeof page>) => void) =>
  Effect.runPromise(page.pipe(Effect.map(run), Effect.scoped))

describe('the week page', () => {
  it('shows the signal, then each day with its events and blocks', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', { agenda, refreshing: false, problem: null })
          .expect(Locator.text('ROOM: The work fits.'))
          .toExist()
          .expect(Locator.text('Updated 08:00'))
          .toExist()
          .expect(Locator.text('Mon, Dec 14'))
          .toExist()
          .expect(Locator.text('08:00–08:30'))
          .toExist()
          .expect(Locator.text('Tue, Dec 15'))
          .toExist()
          .expect(Locator.text('Call the bank'))
          .toExist()
          .expect(Locator.text('no estimate'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('shows an older plan while it refreshes, and why the last refresh failed', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda,
          refreshing: true,
          problem: 'Executor is not running',
        })
          .expect(Locator.text('Updated 08:00, checking for changes…'))
          .toExist()
          .expect(Locator.text('Could not refresh: Executor is not running'))
          .toExist()
          .expect(Locator.text('Call the bank'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('says why the plan could not be read', async () => {
    await expect(
      scene((s) => {
        s.loadFailed(
          'agenda',
          new AgendaUnavailable({ message: 'Set EXECUTOR_TOKEN' })
        )
          .expect(Locator.text('Set EXECUTOR_TOKEN'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })
})
