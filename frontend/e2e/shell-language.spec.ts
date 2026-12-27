import { expect, test, type Page } from '@playwright/test'

const demo = process.env.PLAYWRIGHT_DEMO_BASE_URL

type Locale = 'en-US' | 'zh-CN'
type Theme = 'light' | 'dark'

const labels = {
  'en-US': { language: 'Language', en: 'English', zh: 'Chinese(Simplified)', heading: 'Learning' },
  'zh-CN': { language: '语言', en: '英文', zh: '简体中文', heading: '学习' },
} as const

type WidthObserver = { active: boolean, frames: number, maximum: number }

const localeOption = (page: Page, locale: Locale) =>
  page.getByRole('option', { name: locale === 'en-US' ? /en-US/ : /zh-CN/ })

const startWidthObserver = async (page: Page) => {
  await page.evaluate(() => {
    const state: WidthObserver = { active: true, frames: 0, maximum: 0 }
    ;(window as typeof window & { __shellLanguageWidthObserver: WidthObserver }).__shellLanguageWidthObserver = state
    const sample = () => {
      if (!state.active) return
      state.frames += 1
      state.maximum = Math.max(state.maximum, document.documentElement.scrollWidth)
      requestAnimationFrame(sample)
    }
    sample()
  })
}

const stopWidthObserver = async (page: Page) => {
  return page.evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<{
      frames: number
      maximum: number
      settled: number
      innerWidth: number
    }>()
    requestAnimationFrame(() => {
      const state = (window as typeof window & { __shellLanguageWidthObserver: WidthObserver }).__shellLanguageWidthObserver
      state.active = false
      const settled = document.documentElement.scrollWidth
      resolve({
        frames: state.frames,
        maximum: Math.max(state.maximum, settled),
        settled,
        innerWidth: window.innerWidth,
      })
    })
    return promise
  })
}

const expectOptionsContained = async (page: Page, source: Locale) => {
  const viewport = page.viewportSize()
  if (viewport === null) throw new Error('Shell language viewport unavailable')
  for (const locale of ['en-US', 'zh-CN'] as const) {
    const option = localeOption(page, locale)
    await expect(option).toBeVisible()
    await expect(option).toContainText(labels[source][locale === 'en-US' ? 'en' : 'zh'])
    const box = await option.boundingBox()
    if (box === null) throw new Error(`Shell language option geometry unavailable for ${locale}`)
    expect(box.x, `Option ${locale} starts outside the viewport: ${JSON.stringify(box)}`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `Option ${locale} ends outside the viewport: ${JSON.stringify(box)}`)
      .toBeLessThanOrEqual(viewport.width + 1)
  }
}

const expectTheme = async (page: Page, theme: Theme) => {
  await expect(page.locator(`[data-theme="${theme}"]`)).toBeVisible()
  if (theme === 'dark') {
    await expect(page.locator('body')).toHaveClass(/bp6-dark/)
  } else {
    await expect(page.locator('body')).not.toHaveClass(/bp6-dark/)
  }
}

for (const { source, target, keyboard } of [
  { source: 'zh-CN', target: 'en-US', keyboard: true },
  { source: 'en-US', target: 'zh-CN', keyboard: false },
] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`keeps the Shell language menu within 320 px when switching ${source} to ${target} in ${theme} theme (#176)`, async ({ page }, testInfo) => {
      test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the local demo server')
      const viewport = { width: 320, height: 844 }
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme: theme })
      await page.goto(`${demo}/learning?lang=${source}`)
      await expectTheme(page, theme)
      await expect(page.getByRole('heading', { name: labels[source].heading, exact: true })).toBeVisible()

      await startWidthObserver(page)
      const trigger = page.getByRole('button', { name: labels[source].language, exact: true })
      if (keyboard) {
        await trigger.focus()
        await expect(trigger).toBeFocused()
        await trigger.press('Enter')
      } else {
        await trigger.click()
      }
      const menu = page.locator('.bp6-menu')
      await expect(menu).toBeVisible()
      const popover = page.locator('.bp6-popover')
      if (theme === 'dark') {
        await expect(popover).toHaveClass(/bp6-dark/)
      } else {
        await expect(popover).not.toHaveClass(/bp6-dark/)
      }
      await expectOptionsContained(page, source)

      if (keyboard) {
        await page.keyboard.press('Enter')
      } else {
        await localeOption(page, target).click()
      }
      await expect(page.getByRole('heading', { name: labels[target].heading, exact: true })).toBeVisible()
      await expect(menu).toBeHidden()
      const widths = await stopWidthObserver(page)
      const measurement = { source, target, theme, keyboard, ...widths }
      testInfo.annotations.push({ type: 'viewport-widths', description: JSON.stringify(measurement) })
      await testInfo.attach(`viewport-widths-${source}-to-${target}-${theme}.json`, {
        body: JSON.stringify(measurement, null, 2),
        contentType: 'application/json',
      })
      expect(widths.maximum, `Maximum document width exceeded the viewport: ${JSON.stringify(measurement)}`)
        .toBeLessThanOrEqual(widths.innerWidth + 1)
      expect(widths.settled, `Settled document width exceeded the viewport: ${JSON.stringify(measurement)}`)
        .toBeLessThanOrEqual(widths.innerWidth + 1)
      await expectTheme(page, theme)

      const reopenedTrigger = page.getByRole('button', { name: labels[target].language, exact: true })
      await reopenedTrigger.click()
      await expect(menu).toBeVisible()
      await expectOptionsContained(page, target)
      await reopenedTrigger.click()
      await expect(menu).toBeHidden()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    })
  }
}
