// @effect-diagnostics experimentalApiUsage:off unstableApiUsage:off
import { DateTime, Effect, Layer } from 'effect'
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'
import { KeyValueStore } from 'effect/persistence'
import { TestClock } from 'effect/testing'
import { Component, Query } from 'effect/ui'
import { HtmlLocator, HtmlPlay, HtmlScene } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { describe, expect, it } from 'vitest'

import type { Agenda } from '#agenda.ts'
import { EventId } from '#domain/calendar.ts'
import { at, id, MONDAY_8AM, span } from '#domain/fixtures.ts'
import { AppRoute } from '#routes.ts'
import { AppMessage } from '#ui/app-message.ts'
import type { AgendaTab } from '#ui/app-message.ts'
import { AppNoDeps } from '#ui/app.ts'
import { CompleteTask } from '#ui/complete-task.ts'
import { AgendaTabsKit } from '#ui/components/agenda-tabs.ts'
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
  name: 'Complete Call the bank',
})
const summaryText = (text: string) =>
  Locator.inside(Locator.tag('summary'), Locator.text(text))
const tab = (name: AgendaTab) => HtmlLocator.role('tab', { name })
const problems = HtmlLocator.role('list', { name: 'Scheduling problems' })
const problemLine = (text: string) =>
  Locator.inside(problems, Locator.text(text))
const selected = (value: AgendaTab) =>
  ({ _tag: 'Selected', value, activationDirection: 'none' }) as const
// Each Scene step throws when its expectation fails, so the promise resolves only if all held.
const scene = (run: (s: Effect.Success<typeof page>) => void) =>
  Effect.runPromise(page.pipe(Effect.map(run), Effect.scoped))

describe('the week page', () => {
  it('offers an app link instead of a completion button for an external task', async () => {
    const external = { label: 'OmniFocus', href: 'omnifocus:///task/bank' }
    const link = HtmlLocator.role('link', {
      name: 'Open Call the bank in OmniFocus',
    })
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda: {
            ...agenda,
            blocks: agenda.blocks.map((b) => ({ ...b, external })),
          },
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .expect(completeBank)
          .toBeAbsent()
          .expect(link)
          .toHaveAttribute('href', external.href)
          .expect(
            HtmlLocator.role('button', {
              name: 'More actions for Call the bank',
            })
          )
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('offers no menu for a task without a source link', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda,
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .expect(HtmlLocator.role('button', { name: /^More actions/u }))
          .toBeAbsent()
      })
    ).resolves.toBeUndefined()
  })

  it('shows the signal, then each tab with only its day', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda,
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .expect(Locator.text('Up next'))
          .toExist()
          .expect(Locator.text('ROOM', { exact: true }))
          .toExist()
          .expect(Locator.text('The work fits.'))
          .toExist()
          .expect(problems)
          .toBeAbsent()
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
          .expect(Locator.tag('details'))
          .toBeAbsent()
          .expect(Locator.text('Tue, Dec 15'))
          .toBeAbsent()
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .expect(Locator.text('Mon, Dec 14'))
          .toBeAbsent()
          .expect(Locator.text('Tue, Dec 15'))
          .toExist()
          .expect(Locator.text('09:00', { exact: true }))
          .toExist()
          .expect(Locator.text('Call the bank'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('lists every scheduling problem beside a headline about something else', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda: {
            ...agenda,
            signal: 'SLIPPING',
            headline:
              'SLIPPING: 1 upcoming deadline missed. "Read": due Mon 23:00, planned to finish Tue 17:30.',
            problems: [
              {
                id: id('brush'),
                title: 'Brush',
                reason: 'ScheduleConflict',
                schedules: ['Evening', 'Morning'],
              },
              {
                id: id('floss'),
                title: 'Floss',
                reason: 'NoSlot',
                schedules: ['Bedtime'],
              },
              {
                id: id('shave'),
                title: 'Shave',
                reason: 'OutsideWindow',
                schedules: ['Morning'],
              },
            ],
          },
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .expect(Locator.text('"Read": due Mon 23:00'))
          .toExist()
          .expect(Locator.inside(problems, Locator.tag('li')))
          .toHaveCount(3)
          .expect(
            problemLine('"Brush": conflicting schedules: Evening and Morning')
          )
          .toExist()
          .expect(
            problemLine('"Floss": no opening long enough this week for Bedtime')
          )
          .toExist()
          .expect(problemLine('"Shave": in progress outside Morning'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('keeps timing details collapsed and completion outside the task disclosure', async () => {
    const details = Locator.tag('details')
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda,
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .expect(details)
          .toHaveAttribute('open', false)
          .expect(summaryText('Call the bank'))
          .toExist()
          .expect(summaryText('09:00'))
          .toExist()
          .expect(summaryText('15 min'))
          .toBeAbsent()
          .expect(summaryText('No estimate'))
          .toBeAbsent()
          .expect(Locator.inside(details, Locator.text('15 min planned')))
          .toExist()
          .expect(Locator.inside(details, Locator.text('Ends at 09:15')))
          .toExist()
          .expect(Locator.inside(details, Locator.text('No estimate')))
          .toExist()
          .expect(completeBank)
          .toExist()
          .expect(Locator.inside(details, completeBank))
          .toBeAbsent()
      })
    ).resolves.toBeUndefined()
  })

  it('keeps the duration and missing estimate in the details of an active task', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda: {
            ...agenda,
            now: at('2026-12-15T09:05'),
            blocks: agenda.blocks.map((block) => ({
              ...block,
              placement: 'Active' as const,
            })),
          },
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .expect(summaryText('09:00'))
          .toExist()
          .expect(summaryText('15 min'))
          .toBeAbsent()
          .expect(summaryText('no estimate'))
          .toBeAbsent()
          .expect(
            Locator.inside(
              Locator.tag('details'),
              Locator.text('15 min planned')
            )
          )
          .toExist()
          .expect(
            Locator.inside(Locator.tag('details'), Locator.text('No estimate'))
          )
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
          scope: 'test',
          revision: 'one',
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
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .expect(Locator.text('Overnight travel'))
          .toHaveCount(1)
          .expect(Locator.text('22:00', { exact: true }))
          .toExist()
          .expect(Locator.text('2 hr', { exact: true }))
          .toExist()
          .expect(Locator.text(' free'))
          .toHaveCount(0)
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .expect(Locator.text(' free'))
          .toHaveCount(2)
          .expect(Locator.text('Overnight travel'))
          .toHaveCount(1)
          .expect(Locator.text('00:00', { exact: true }))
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
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .expect(Locator.text('Travel'))
          .toHaveCount(1)
          .expect(Locator.text('00:00', { exact: true }))
          .toExist()
          .expect(Locator.text('23 hr', { exact: true }))
          .toExist()
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .expect(Locator.text('Travel'))
          .toBeAbsent()
          .expect(Locator.text('Nothing planned.'))
          .toHaveCount(1)
          .childEmit(AgendaTabsKit, selected('Later'))
          .expect(Locator.text('Nothing planned.'))
          .toHaveCount(5)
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
      name: 'Complete Send notes',
    })
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda: withTwoTasks,
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .expect(other)
          .toBeDisabled(false)
          .expect(summaryText('15 min'))
          .toBeAbsent()
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .expect(HtmlLocator.role('button'))
          .toHaveCount(1)
          .click(completeBank)
          .expectExact(
            CompleteTask.make({
              id: id('bank'),
              revision: 'one',
            })
          )
          .expect(completeBank)
          .toBeDisabled()
          .expect(completeBank)
          .toHaveAttribute('aria-busy', 'true')
          .keepPending(CompleteTask)
          .childEmit(AgendaTabsKit, selected('Today'))
          .expect(other)
          .toBeDisabled()
          .expect(other)
          .toHaveAttribute('aria-busy', 'false')
          .resolve(
            CompleteTask,
            AppMessage.FinishedCompletion({ problem: 'Check OmniFocus.' })
          )
          .expect(HtmlLocator.role('alert'))
          .toHaveText('Check OmniFocus.')
          .expect(other)
          .toBeDisabled(false)
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .expect(completeBank)
          .toBeDisabled(false)
          .expect(completeBank)
          .toHaveAttribute('aria-busy', 'false')
      })
    ).resolves.toBeUndefined()
  })

  it('keeps the completion warning when the subsequent agenda query fails', async () => {
    const problem =
      'Could not confirm completion. Check OmniFocus before trying again.'
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda,
          scope: 'test',
          revision: 'one',
          refreshing: false,
          problem: null,
        })
          .childEmit(AgendaTabsKit, selected('Tomorrow'))
          .click(completeBank)
          .expectExact(CompleteTask)
          .resolve(CompleteTask, AppMessage.FinishedCompletion({ problem }))
          .loadFailed('agenda', new AgendaUnavailable({ message: 'Offline' }))
          .expect(Locator.text(problem))
          .toExist()
          .expect(Locator.text('Could not refresh: Offline'))
          .toExist()
          .expect(Locator.text('Call the bank'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('shows an older plan while it refreshes, and why the last refresh failed', async () => {
    await expect(
      scene((s) => {
        s.loaded('agenda', {
          agenda,
          scope: 'test',
          revision: 'one',
          refreshing: true,
          problem: 'Executor is not running',
        })
          .expect(Locator.text('Updated 08:00, checking for changes…'))
          .toExist()
          .expect(Locator.text('Could not refresh: Executor is not running'))
          .toExist()
          .expect(Locator.text('Standup'))
          .toExist()
      })
    ).resolves.toBeUndefined()
  })

  it('restores a recent plan before the next read and ignores expired copies', async () => {
    const latest = {
      agenda,
      scope: 'test',
      revision: 'one',
      refreshing: false,
      problem: null,
    }
    const cache = Query.layer().pipe(
      Layer.provide(GetAgenda.persistence('test'))
    )
    const source = GetAgenda.toLayer(() => Effect.succeed(latest))
    const restore = GetAgenda.peek({}).pipe(Effect.provide(cache))
    const { recent, expired, other } = await Effect.runPromise(
      Effect.gen(function* reload() {
        yield* GetAgenda.get({}).pipe(
          Effect.provide(Layer.merge(source, cache))
        )
        const restored = yield* restore
        const different = yield* GetAgenda.peek({}).pipe(
          Effect.provide(
            Query.layer().pipe(Layer.provide(GetAgenda.persistence('other')))
          )
        )
        yield* TestClock.adjust('25 hours')
        return { other: different, recent: restored, expired: yield* restore }
      }).pipe(
        Effect.provide(
          Layer.merge(KeyValueStore.layerMemory, TestClock.layer())
        )
      )
    )
    expect(recent).toMatchObject({ _tag: 'Success', value: latest })
    expect(other._tag).toBe('Initial')
    expect(expired._tag).toBe('Initial')
  })

  it('keeps the agenda on the selected tab until a refresh succeeds', async () => {
    const later: Agenda = {
      ...agenda,
      blocks: [
        {
          id: id('taxes'),
          title: 'File taxes',
          start: at('2026-12-17T10:00'),
          end: at('2026-12-17T11:00'),
          placement: 'Later',
          estimated: true,
        },
      ],
    }
    const cached = {
      agenda: later,
      scope: 'test',
      revision: 'one',
      refreshing: false,
      problem: null,
    }
    const offline = new AgendaUnavailable({ message: 'Offline' })
    await expect(
      scene((s) => {
        s.loaded('agenda', cached)
          .childEmit(AgendaTabsKit, selected('Later'))
          .loaded('agenda', cached, { waiting: true })
          .expect(tab('Later'))
          .toHaveAttribute('aria-selected', 'true')
          .expect(Locator.text('File taxes'))
          .toExist()
          .expect(Locator.text('Updated 08:00, checking for changes…'))
          .toExist()
          .loadFailed('agenda', offline)
          .expect(tab('Later'))
          .toHaveAttribute('aria-selected', 'true')
          .expect(Locator.text('File taxes'))
          .toExist()
          .expect(HtmlLocator.role('alert'))
          .toHaveText('Could not refresh: Offline')
          .loadFailed('agenda', offline, { waiting: true })
          .expect(Locator.text('File taxes'))
          .toExist()
          .expect(Locator.text('Updated 08:00, checking for changes…'))
          .toExist()
          .loaded('agenda', {
            agenda,
            scope: 'test',
            revision: 'one',
            refreshing: false,
            problem: null,
          })
          .expect(HtmlLocator.role('alert'))
          .toBeAbsent()
          .expect(Locator.text('File taxes'))
          .toBeAbsent()
          .expect(tab('Later'))
          .toHaveAttribute('aria-selected', 'true')
          .expect(Locator.text('Thu, Dec 17'))
          .toExist()
          .expect(Locator.text('Mon, Dec 14'))
          .toBeAbsent()
      })
    ).resolves.toBeUndefined()
  })

  it('opens on Today and shows only the days of the clicked tab', async () => {
    const app = AppNoDeps.pipe(
      Component.provide(
        GetAgenda.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              agenda,
              scope: 'test',
              revision: 'one',
              refreshing: false,
              problem: null,
            })
          )
        )
      ),
      Component.provide(
        CompleteTask.toLayer(Effect.succeed(() => Effect.never))
      )
    )
    await expect(
      Effect.runPromise(
        Effect.gen(function* clickTabs() {
          const play = yield* HtmlPlay.make(app, { route: AppRoute.Week() })
          yield* play
            .expect(HtmlLocator.role('tablist', { name: 'Agenda days' }))
            .toExist()
          yield* play
            .expect(tab('Today'))
            .toHaveAttribute('aria-selected', 'true')
          yield* play.expect(Locator.text('Mon, Dec 14')).toExist()
          yield* play.expect(Locator.text('Tue, Dec 15')).toBeAbsent()

          yield* play.click(tab('Tomorrow'))
          yield* play
            .expect(tab('Tomorrow'))
            .toHaveAttribute('aria-selected', 'true')
          yield* play.expect(Locator.text('Mon, Dec 14')).toBeAbsent()
          yield* play.expect(Locator.text('Tue, Dec 15')).toExist()
          yield* play.expect(Locator.text('Call the bank')).toExist()

          yield* play.click(tab('Later'))
          yield* play.expect(Locator.text('Tue, Dec 15')).toBeAbsent()
          yield* play.expect(Locator.text('Wed, Dec 16')).toExist()
          yield* play.expect(Locator.text('Sun, Dec 20')).toExist()
          yield* play.expect(Locator.text('Nothing planned.')).toHaveCount(5)

          yield* play.keydown(tab('Later'), 'Home')
          yield* play
            .expect(tab('Today'))
            .toHaveAttribute('aria-selected', 'true')
          yield* play.expect(Locator.text('Mon, Dec 14')).toExist()
        }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
      )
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
    [409, 'The plan changed. Check the updated task before completing it.'],
    [422, 'This task changed. Check the updated agenda before trying again.'],
    [
      428,
      'Executor paused this request. Check the Swiss completion tool’s approval settings.',
    ],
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
              : {
                  ...agenda,
                  blocks: agenda.blocks.map((b) => ({
                    ...b,
                    completionRevision: 'button',
                  })),
                },
            scope: 'test',
            revision: 'one',
            refreshing: false,
            problem: null,
          }))
        )
      )
      const app = AppNoDeps.pipe(
        Component.provide(query),
        Component.provide(CompleteTask.layer('OmniFocus'))
      )
      await Effect.runPromise(
        Effect.gen(function* click() {
          const play = yield* HtmlPlay.make(app, { route: AppRoute.Week() })
          yield* play.click(tab('Tomorrow'))
          yield* play.click(completeBank)
          yield* play.expect(Locator.text('Plan refreshed')).toExist()
          yield* play
            .expect(tab('Tomorrow'))
            .toHaveAttribute('aria-selected', 'true')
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
        ['POST', '/api/tasks/complete', { id: 'bank', revision: 'button' }],
      ])
    }
  )
})
