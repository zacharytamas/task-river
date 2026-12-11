// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { DateTime, Effect } from 'effect'
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'
import { Component } from 'effect/ui'
import { HtmlLocator, HtmlPlay, HtmlScene } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { describe, expect, it } from 'vitest'

import type { Agenda } from '#agenda.ts'
import { EventId } from '#domain/calendar.ts'
import { at, id, MONDAY_8AM, span } from '#domain/fixtures.ts'
import { AppRoute } from '#routes.ts'
import { AppNoDeps } from '#ui/app.ts'
import { CompleteTask, TaskMessage } from '#ui/complete-task.ts'
import { AgendaUnavailable, GetAgenda } from '#ui/get-agenda.ts'

const tuesdayEvent = (title: string, start: string, end: string) => ({
  id: EventId.make(title),
  title,
  ...span(`2026-12-15T${start}`, `2026-12-15T${end}`),
})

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
const completeBank = HtmlLocator.role('button', {
  name: 'Complete Call the bank in OmniFocus',
})
// Each Scene step throws when its expectation fails, so the promise resolves only if all held.
const scene = (run: (s: Effect.Success<typeof page>) => void) =>
  Effect.runPromise(page.pipe(Effect.map(run), Effect.scoped))

describe('the week page', () => {
  it('shows the signal, then each day with its events and blocks', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', { agenda, refreshing: false, problem: null })
          .expect(Locator.text('Up next'))
          .toExist()
          .expect(Locator.text('ROOM: The work fits.'))
          .toExist()
          .expect(Locator.text('Updated 08:00'))
          .toExist()
          .expect(Locator.text('Mon, Dec 14'))
          .toExist()
          .expect(Locator.text('–'))
          .toHaveCount(0)
          .expect(Locator.text('08:00', { exact: true }))
          .toExist()
          .expect(Locator.text('30 min', { exact: true }))
          .toExist()
          .expect(Locator.text('Fixed'))
          .toHaveCount(1)
          .expect(Locator.text('Tue, Dec 15'))
          .toExist()
          .expect(Locator.text('09:00', { exact: true }))
          .toExist()
          .expect(Locator.text('15 min', { exact: true }))
          .toExist()
          .expect(Locator.text('Call the bank'))
          .toExist()
          .expect(Locator.text('no estimate'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('shows remaining gaps between bookings, accounting for overlapping events', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda: {
            ...agenda,
            now: at('2026-12-15T08:34:30'),
            events: [
              tuesdayEvent('Standup', '08:00', '08:15'),
              tuesdayEvent('Review', '09:15', '10:30'),
              tuesdayEvent('Check-in', '09:20', '09:30'),
              tuesdayEvent('Lunch', '11:45', '12:30'),
              tuesdayEvent('Call', '12:34', '13:00'),
              tuesdayEvent('Pickup', '13:05', '13:15'),
            ],
          },
          refreshing: false,
          problem: null,
        })
          .expect(Locator.text(' free'))
          .toHaveCount(3)
          .expect(Locator.text('08:35'))
          .toExist()
          .expect(Locator.text('25 min free'))
          .toExist()
          .expect(Locator.text('1 hr 15 min', { exact: true }))
          .toExist()
          .expect(Locator.text('10:30'))
          .toExist()
          .expect(Locator.text('1 hr 15 min free'))
          .toExist()
          .expect(Locator.text('5 min free', { exact: true }))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('keeps overnight events busy and gaps inside the planning day', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda: {
            ...agenda,
            events: [
              {
                id: EventId.make('travel'),
                title: 'Overnight travel',
                ...span('2026-12-14T22:00', '2026-12-15T08:00'),
              },
              tuesdayEvent('Breakfast', '06:30', '07:30'),
              tuesdayEvent('Late call', '23:30', '23:45'),
            ],
          },
          refreshing: false,
          problem: null,
        })
          .expect(Locator.text(' free'))
          .toHaveCount(2)
          .expect(Locator.text('Overnight travel'))
          .toHaveCount(2)
          .expect(Locator.text('00:00', { exact: true }))
          .toExist()
          .expect(Locator.text('2 hr', { exact: true }))
          .toExist()
          .expect(Locator.text('8 hr', { exact: true }))
          .toExist()
          .expect(Locator.text('1 hr', { exact: true }))
          .toExist()
          .expect(Locator.text('08:00', { exact: true }))
          .toExist()
          .expect(Locator.text('1 hr free', { exact: true }))
          .toExist()
          .expect(Locator.text('09:15'))
          .toExist()
          .expect(Locator.text('13 hr 45 min free'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('clips a carry-in to the first local day and excludes its midnight end on the next day', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda: {
            ...agenda,
            now: at('2026-03-08T07:00'),
            blocks: [],
            events: [
              {
                id: EventId.make('travel'),
                title: 'Travel',
                ...span('2026-03-07T22:00', '2026-03-09T00:00'),
              },
            ],
          },
          refreshing: false,
          problem: null,
        })
          .expect(Locator.text('Travel'))
          .toHaveCount(1)
          .expect(Locator.text('00:00', { exact: true }))
          .toExist()
          .expect(Locator.text('23 hr', { exact: true }))
          .toExist()
          .expect(Locator.text('Nothing planned.'))
          .toHaveCount(6)
      })
    ).resolves.toBeUndefined()
  })

  it('disables all tasks while only the clicked one shows progress', async () => {
    const withTwoTasks: Agenda = {
      ...agenda,
      blocks: [
        {
          id: id('notes'),
          title: 'Send notes',
          start: at('2026-12-14T08:30'),
          end: at('2026-12-14T08:45'),
          placement: 'Scheduled',
          estimated: true,
        },
        ...agenda.blocks,
      ],
    }
    const other = HtmlLocator.role('button', {
      name: 'Complete Send notes in OmniFocus',
    })
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda: withTwoTasks,
          refreshing: false,
          problem: null,
        })
          .expect(HtmlLocator.role('button'))
          .toHaveCount(2)
          .expect(Locator.text('no estimate'))
          .toHaveCount(1)
          .click(completeBank)
          .expectExact(
            CompleteTask.make({
              id: id('bank'),
              planTime: DateTime.toEpochMillis(agenda.now),
            })
          )
          .expect(completeBank)
          .toBeDisabled()
          .expect(completeBank)
          .toHaveAttribute('aria-busy', 'true')
          .expect(other)
          .toBeDisabled()
          .expect(other)
          .toHaveAttribute('aria-busy', 'false')
          .resolve(
            CompleteTask,
            TaskMessage.FinishedCompletion({ problem: 'Check OmniFocus.' })
          )
          .expect(HtmlLocator.role('alert'))
          .toHaveText('Check OmniFocus.')
          .expect(completeBank)
          .toBeDisabled(false)
          .expect(completeBank)
          .toHaveAttribute('aria-busy', 'false')
          .expect(other)
          .toBeDisabled(false)
      })
    ).resolves.toBeUndefined()
  })

  it('keeps the completion warning when the subsequent agenda query fails', async () => {
    const problem =
      'Could not confirm completion. Check OmniFocus before trying again.'
    await expect(
      scene((s) => {
        s.loaded('agenda', { agenda, refreshing: false, problem: null })
          .click(completeBank)
          .expectExact(CompleteTask)
          .resolve(CompleteTask, TaskMessage.FinishedCompletion({ problem }))
          .loadFailed('agenda', new AgendaUnavailable({ message: 'Offline' }))
          .expect(Locator.text(problem))
          .toExist()
          .expect(Locator.text('Offline'))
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

  it.each([
    [204, null],
    [422, 'Could not verify this occurrence. Complete it in OmniFocus.'],
    [502, 'Could not confirm completion. Check OmniFocus before trying again.'],
  ] as const)(
    'posts once and refreshes after a %i response',
    async (status, problem) => {
      const requests: unknown[] = []
      const client = HttpClient.make((req, url) => {
        const body =
          req.body._tag === 'Uint8Array'
            ? JSON.parse(new TextDecoder().decode(req.body.body))
            : null
        requests.push([req.method, url.pathname, body])
        return Effect.succeed(
          HttpClientResponse.fromWeb(req, new Response(null, { status }))
        )
      }).pipe(
        HttpClient.mapRequest(HttpClientRequest.prependUrl('http://localhost'))
      )
      const query = GetAgenda.toLayer(
        Effect.succeed(() =>
          Effect.sync(() => ({
            agenda: requests.length
              ? {
                  ...agenda,
                  blocks: problem === null ? [] : agenda.blocks,
                  headline: 'Plan refreshed',
                }
              : agenda,
            refreshing: false,
            problem: null,
          }))
        )
      )
      const app = AppNoDeps.pipe(
        Component.provide(query),
        Component.provide(CompleteTask.layer)
      )
      await Effect.runPromise(
        Effect.gen(function* click() {
          const play = yield* HtmlPlay.make(app, { route: AppRoute.Week() })
          yield* play.click(completeBank)
          yield* play.expect(Locator.text('Plan refreshed')).toExist()
          if (problem === null) {
            yield* play.expect(HtmlLocator.role('button')).toHaveCount(0)
          } else {
            yield* play.expect(HtmlLocator.role('alert')).toHaveText(problem)
            yield* play.expect(HtmlLocator.role('button')).toBeDisabled(false)
          }
        }).pipe(
          Effect.scoped,
          Effect.provideService(HttpClient.HttpClient, client),
          Effect.provide(TestHost.layer())
        )
      )
      expect(requests).toStrictEqual([
        [
          'POST',
          '/api/tasks/complete',
          { id: 'bank', planTime: DateTime.toEpochMillis(agenda.now) },
        ],
      ])
    }
  )
})
