import { expect, test } from '@playwright/test'
import { parse, stringify } from 'yaml'
import { genericComparisonDocuments } from '../demos/genericComparisonLesson'

test('compares a real v2 Lesson with keyboard, locales, themes and narrow scrolling (#141)', async ({ page }, testInfo) => {
  test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the public synthetic demo document service')
  await page.addInitScript(() => {
    localStorage.setItem('i18nextLng', 'en-US')
    localStorage.removeItem('cryptography-learning-theme')
  })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const workers: string[] = []
  const errors: string[] = []
  page.on('worker', (worker) => workers.push(worker.url()))
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(new URL('/learning/generic-comparison', process.env.PLAYWRIGHT_DEMO_BASE_URL).href)
  await expect(page.getByRole('heading', { name: 'Compare a small network', exact: true })).toBeVisible({ timeout: 15000 })
  await page.getByRole('textbox', { name: /^Changed data/ }).fill('0x10000')
  await expect(page.getByText('Input does not match its declared type and encoding.', { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: /^Changed data/ }).fill('0x00ff')
  await page.getByRole('textbox', { name: 'Changed key', exact: true }).fill('0x8000')
  expect(workers).toHaveLength(0)
  const next = page.getByRole('button', { name: 'Next', exact: true })
  await next.focus()
  await next.press('Enter')
  const comparison = page.getByRole('region', { name: 'Execution comparison', exact: true })
  await expect(comparison).toBeVisible({ timeout: 15000 })
  await expect(next).toBeDisabled()
  expect(workers.some((url) => url.includes('worker'))).toBe(true)
  const row = (id: string) => comparison.locator(`[data-row-id="${id}.value"]`).first()
  const summary = page.getByRole('table', { name: 'Comparison summary', exact: true })
  await expect(summary.getByRole('row', { name: /data.value/ }).getByRole('cell')).toHaveText(['0x0f0f', '0x00ff', '8', '0.5'])
  await expect(summary.getByRole('columnheader')).toHaveText(['Stage', 'Baseline result', 'Changed result', 'Changed bits', 'Ratio'])
  const mode = comparison.getByRole('combobox')
  await expect(mode).toHaveValue('1')
  await expect(row('data').getByRole('button').nth(4)).toHaveText('1|0')
  await mode.selectOption('2')
  const origin = row('substitute').getByRole('button').first()
  await origin.focus()
  await expect(origin).toBeFocused()
  await origin.press(' ')
  await expect(origin).toHaveAttribute('aria-pressed', 'true')
  await expect(origin.locator('u')).toBeVisible()
  await expect(row('mix').locator('button[data-state^="related"]')).toHaveCount(2)
  await expect(row('result').getByRole('button').nth(1)).toHaveAttribute('data-state', 'changed')
  await expect(row('result').getByRole('button').nth(4).locator('u')).toBeVisible()
  await expect(comparison.locator('button[aria-pressed="true"]')).toHaveCount(1)
  await expect(summary.getByRole('row', { name: /data.value/ }).getByRole('cell')).toHaveText(['0x0f0f', '0x00ff', '8', '0.5'])
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await expect(page.locator(`[data-theme="${theme}"]`)).toBeVisible()
      await expect(next).toBeDisabled()
      await expect(origin).toHaveAttribute('aria-pressed', 'true')
      await origin.scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      if (width === 390) expect(await comparison.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`comparison-${width}-${theme}.png`) })
    }
  }
  await page.getByRole('button', { name: 'Language', exact: true }).click()
  await page.getByRole('option', { name: /zh-CN/ }).click()
  const chinese = page.getByRole('region', { name: '执行比较', exact: true })
  await expect(chinese).toBeVisible()
  await expect(chinese.getByRole('combobox')).toHaveValue('2')
  await expect(chinese.locator('[data-row-id="substitute.value"]').first().getByRole('button').first()).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('table', { name: '比较摘要', exact: true }).getByRole('columnheader')).toHaveText(['阶段', '基准结果', '改变后结果', '改变位数', '比例'])
  await page.getByRole('button', { name: '上一步', exact: true }).click()
  const chineseNext = page.getByRole('button', { name: '下一步', exact: true })
  await expect(chineseNext).toBeEnabled()
  await page.getByRole('textbox', { name: '变化后数据', exact: true }).fill('0x0000')
  await chineseNext.click()
  await expect(chinese.getByRole('combobox')).toHaveValue('1')
  await expect(chinese.locator('button[aria-pressed="true"]')).toHaveCount(0)
  await expect(chinese.locator('[data-row-id="data.value"]').first()).toContainText('0x0f0f | 0x0000')
  await expect(chineseNext).toBeDisabled()
  expect(errors).toEqual([])
})

test('runs a comparison and checks an edited answer on the final Step without enabling Next', async ({ page }) => {
  const documents = genericComparisonDocuments
  const lesson = parse(documents.lesson)
  const [inputs, compare] = lesson.steps
  compare.inputs = inputs.inputs.splice(1, 1)
  compare.check = {
    kind: 'equal',
    actual: { input: 'changed-data' },
    expected: { input: 'baseline-data' },
    feedback: { match: 'baseline-key', mismatch: 'changed-key' },
  }
  const source = stringify(lesson)
  await page.addInitScript(() => {
    localStorage.setItem('i18nextLng', 'en-US')
    localStorage.removeItem('cryptography-learning-theme')
  })
  await page.route('**/query', async (route) => {
    const operation = route.request().postDataJSON()
    if (operation.operationName === 'LearningCatalog') {
      return route.fulfill({ json: { data: { learning: { lessonCategories: [] } } } })
    }
    if (operation.operationName !== 'LessonDocuments') throw new Error(`Unexpected operation: ${operation.operationName}`)
    await route.fulfill({ json: { data: { lessonDocuments: {
      lesson: source, locale: documents.locales[operation.variables.language] ?? null,
    } } } })
  })
  await page.goto('/learning/generic-comparison')
  const next = page.getByRole('button', { name: 'Next', exact: true })
  await next.click()
  for (const { theme, nextLabel, inputLabel, runLabel, actionLabel, value, feedback } of [
    { theme: 'light', nextLabel: 'Next', inputLabel: 'Changed data', runLabel: 'Run comparison', actionLabel: 'Check your answer', value: '0x0f0f', feedback: 'Baseline key' },
    { theme: 'dark', nextLabel: '下一步', inputLabel: '变化后数据', runLabel: '运行比较', actionLabel: '检查答案', value: '0x0000', feedback: '变化后密钥' },
  ] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await expect(page.locator(`[data-theme="${theme}"]`)).toBeVisible()
    const finalNext = page.getByRole('button', { name: nextLabel, exact: true })
    await expect(finalNext).toBeDisabled()
    const input = page.getByRole('textbox', { name: inputLabel, exact: true })
    await input.fill(value)
    const check = page.getByRole('button', { name: actionLabel, exact: true })
    await expect(check).toHaveCount(0)
    await page.getByRole('button', { name: runLabel, exact: true }).click()
    await check.press('Enter')
    await expect(page.getByText(feedback, { exact: true })).toBeVisible()
    await expect(input).toHaveValue(value)
    await expect(finalNext).toBeDisabled()
    if (theme === 'light') {
      await page.getByRole('button', { name: 'Language', exact: true }).click()
      await page.getByRole('option', { name: /zh-CN/ }).click()
    }
  }
})
