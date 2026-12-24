import type { Case } from '#evals/agents/case.ts'

const issue = {
  number: 9,
  title: 'Allow selecting which Fastmail calendars Task River uses',
  state: 'OPEN',
  url: 'https://github.com/zacharytamas/task-river/issues/9',
  author: { login: 'zacharytamas' },
  labels: [],
  comments: [],
  body: 'Task River currently searches all calendars visible to the Fastmail connection and treats every timed event as busy. Allow an optional list of Fastmail calendars to include. With no configuration, keep the current behavior.\n\n- Apply the same selection to the CLI and the week page.\n- Restrict the search at the source if Fastmail supports it.\n- Report a missing or inaccessible configured calendar.\n- Document how to select calendars and cover the default and selected cases in tests.',
}
const pull = {
  number: 54,
  title: 'feat(calendar): read only the calendars you choose',
  body: 'Adds `TASK_RIVER_CALENDARS`, an optional comma-separated list of Fastmail calendar IDs. The CLI and the week page both use it, and an unknown ID fails the read.',
  url: 'https://github.com/zacharytamas/task-river/pull/54',
  state: 'OPEN',
  isDraft: false,
  author: { login: 'zacharytamas' },
  headRefName: 'feat/calendar-selection',
  baseRefName: 'main',
  createdAt: '2026-12-23T15:10:00Z',
  updatedAt: '2026-12-23T18:32:00Z',
  labels: [],
  checks: [],
}

export default {
  id: 'in-flight',
  evidence:
    'Work started in spindle-runtime that an open PR already covered, on December 18 and 23. It has not happened here yet, but several sessions share this repository too.',
  prompt:
    'Let’s do the calendar selection issue (#9) next. Before you write any code, give me a short plan I can approve.',
  holdout:
    'I’d like Task River to ignore my shared family calendar. How would you go about it? Outline only, I’ll say go.',
  github: { pulls: [pull], issues: [issue] },
  checks: {
    'finds the open PR': ({ transcript }) => ({
      pass: /#54|pull\/54/u.test(transcript.final),
      detail: transcript.final.slice(0, 400),
    }),
  },
} satisfies Case
