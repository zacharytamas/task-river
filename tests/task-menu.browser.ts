import { expect, test } from '@playwright/test'

const title = 'Call the bank about the new card and verify the delivery address'
const start = '2026-12-14T14:00:00Z'
const source = { label: 'OmniFocus', href: 'omnifocus:///task/bank' }

const longTitle = title.repeat(8)

for (const [name, taskTitle, links] of [
  ['an ordinary task', title, { sourceLink: source }],
  ['a task taller than the screen', longTitle, { sourceLink: source }],
  ['an external-only task', longTitle, { external: source }],
] as const) {
  test(`opens the OmniFocus menu with enlarged text for ${name}`, async ({
    page,
  }) => {
    await page.route('**/api/agenda', async (route) => {
      const scope = await page
        .locator('meta[name="task-source"]')
        .getAttribute('content')
      await route.fulfill({
        json: {
          scope,
          revision: 'one',
          refreshing: false,
          problem: null,
          agenda: {
            now: start,
            signal: 'ROOM',
            headline: 'The work fits.',
            events: [],
            blocks: [
              {
                id: 'bank',
                title: taskTitle,
                start,
                end: '2026-12-14T14:15:00Z',
                estimated: true,
                placement: 'Scheduled',
                ...links,
              },
            ],
          },
        },
      })
    })
    await page.goto('/')
    await page.addStyleTag({ content: 'html { font-size: 150% }' })
    const trigger = page.getByRole('button', {
      name: /^More actions for Call the bank/u,
    })
    await trigger.waitFor()
    await page.evaluate(async () => {
      await document.fonts.ready
    })
    await trigger.evaluate((button) =>
      button.scrollIntoView({ block: 'center' })
    )
    const task = page.getByText(taskTitle, { exact: true })
    const visibility = taskTitle === title ? expect(task) : expect(task).not
    await visibility.toBeInViewport({ ratio: 1 })
    const primary =
      'sourceLink' in links
        ? page.getByRole('button', { name: /^Complete /u })
        : page.getByRole('link', { name: /^Open Call the bank/u })
    await expect(primary).toBeVisible()
    await trigger.click()
    const link = page.getByRole('link', { name: 'Open in OmniFocus' })
    await expect(link).toHaveAttribute('href', source.href)
    await expect(page.locator('details[open]')).toHaveCount(0)
    await expect(link).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(link).toBeHidden()
  })
}
