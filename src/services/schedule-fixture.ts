import { vi } from 'vitest'

// Keep the synthetic Swiss database independent of the user's configured tags and hours.
vi.mock<{ default: Record<string, string> }>(
  import('#omnifocus-schedules.json'),
  () => ({
    default: { fgwMbsDcY56: 'evening' },
  })
)
vi.mock<{ default: Record<string, unknown> }>(
  import('#schedules.json'),
  async () => {
    const { default: cases } = await import('#schedule-cases.json')
    return { default: cases.schedules }
  }
)
