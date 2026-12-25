import { expect, test } from '@playwright/test'

for (const locale of ['en-US', 'zh-CN']) {
  test(`opens the Caesar Lesson from the demo catalog in ${locale}`, async ({ page }, testInfo) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the local demo document service and actual Worker')
    const zh = locale === 'zh-CN'
    const title = zh ? '凯撒滚筒' : 'Caesar reels'
    const errors: string[] = []
    const workers: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('worker', (worker) => workers.push(worker.url()))
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.goto(new URL(`/?lang=${locale}`, process.env.PLAYWRIGHT_DEMO_BASE_URL).href)
    await expect(page).toHaveURL(/\/learning\?lang=/)
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme })
      await expect(page.locator(`[data-theme="${theme}"]`)).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('heading', { level: 3 })).toHaveText(zh ? ['AES', '古典密码', '比较演示', '教学密码'] : ['AES', 'Classical ciphers', 'Comparisons', 'Teaching ciphers'])
      const catalogLessons = page.locator('section a[href^="/learning/"]')
      const ids = [
        'aes128-v2-kat', 'aes192-v2-kat', 'aes256-v2-kat', 'caesar-v2', 'vigenere-v2',
        'affine-v2', 'substitution-v2', 'transposition-v2', 'generic-comparison', 'data-avalanche',
        'key-avalanche', 'aes128-key-change-encrypt', 'aes128-key-change-decrypt',
        'teaching-spn-v2', 'sliding-window',
      ]
      await expect(catalogLessons).toHaveCount(ids.length)
      expect((await catalogLessons.evaluateAll((links) => links.map((link) => link.getAttribute('href')))).sort())
        .toEqual(ids.map((id) => `/learning/${id}`).sort())
      const classicalCategory = page.locator('section').filter({ has: page.getByRole('heading', { name: zh ? '古典密码' : 'Classical ciphers', exact: true }) })
      await expect(classicalCategory.getByRole('link', { name: title, exact: true })).toBeVisible()
      await page.screenshot({ path: testInfo.outputPath(`learning-catalog-${locale}-${theme}.png`), fullPage: true })
    }
    await page.getByRole('link', { name: title, exact: true }).click()
    await expect(page).toHaveURL(/\/learning\/caesar-v2$/)
    await page.reload()
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible({ timeout: 15_000 })
    const outputs = page.getByRole('table', { name: zh ? '图输出' : 'Graph outputs', exact: true })
    await expect(outputs).toContainText('βγ😀 ?')
    expect(workers.some((url) => url.includes('worker'))).toBe(true)
    const control = page.getByRole('slider', { name: zh ? '凯撒位移' : 'Caesar shift', exact: true })
    await control.press('ArrowDown')
    await expect(outputs).toContainText('αβδ ?')
    await expect(control).toBeFocused()
    for (const [width, theme] of [[1280, 'light'], [390, 'dark']] as const) {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await expect(page.locator(`[data-theme="${theme}"]`)).toBeVisible()
      await expect(control).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`caesar-demo-${locale}-${width}-${theme}.png`), fullPage: true })
    }
    const alphabet = page.getByRole('textbox', { name: zh ? '基础字母表' : 'Base alphabet', exact: true })
    const help = page.getByText(zh ? '文本输入帮助' : 'Text input help', { exact: true })
    await expect(help).toBeVisible()
    await expect(page.locator('.learning-editor-help')).not.toHaveAttribute('open', '')
    await help.press('Enter')
    await expect(page.locator('.learning-editor-help')).toHaveAttribute('open', '')
    await help.press('Enter')
    await expect(page.getByRole('button', { name: zh ? '下一步' : 'Next', exact: true })).toHaveCount(0)
    const previousResult = page.getByText(zh ? '当前显示的是先前有效输入的结果。' : 'Showing the result from previous valid inputs.', { exact: true })
    const unfocused = await alphabet.evaluate((element) => getComputedStyle(element).boxShadow)
    await alphabet.focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('textbox', { name: zh ? '消息' : 'Message', exact: true })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(alphabet).toBeFocused()
    expect(await alphabet.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe(unfocused)
    await alphabet.fill('αα')
    await expect(alphabet).toHaveAccessibleDescription(zh ? '字母表符号必须唯一。' : 'Alphabet symbols must be unique.')
    await expect(previousResult).toBeVisible()
    await expect(outputs).toContainText('αβδ ?')

    await page.getByRole('button', { name: zh ? '语言' : 'Language', exact: true }).click()
    await page.getByRole('option').filter({ hasText: zh ? '英文' : 'Chinese(Simplified)' }).click()
    const translatedAlphabet = page.getByRole('textbox', { name: zh ? 'Base alphabet' : '基础字母表', exact: true })
    await expect(translatedAlphabet).toHaveValue('αα')
    await expect(translatedAlphabet).toHaveAccessibleDescription(zh ? 'Alphabet symbols must be unique.' : '字母表符号必须唯一。')
    await expect(page.getByText(zh ? 'Showing the result from previous valid inputs.' : '当前显示的是先前有效输入的结果。', { exact: true })).toBeVisible()

    await page.reload()
    await expect(translatedAlphabet).toHaveValue('αβγδ😀', { timeout: 15_000 })
    const translatedOutputs = page.getByRole('table', { name: zh ? 'Graph outputs' : '图输出', exact: true })
    await expect(translatedOutputs).toContainText('βγ😀 ?')
    await page.getByRole('textbox', { name: zh ? 'Signed shift' : '有符号位移', exact: true }).fill('-1')
    await expect(translatedOutputs).toContainText('😀αγ ?')
    await page.getByRole('button', { name: zh ? 'Home' : '主页', exact: true }).click()
    await expect(page).toHaveURL(/\/learning$/)
    await page.getByRole('link', { name: zh ? 'Caesar reels' : '凯撒滚筒', exact: true }).click()
    await expect(translatedOutputs).toContainText('βγ😀 ?')
    await expect(page.getByRole('textbox', { name: zh ? 'Signed shift' : '有符号位移', exact: true })).toHaveValue('1')
    expect(errors).toEqual([])
  })
}

const retiredPaths = [
  '/testspn', '/testspnv2', '/testavalanche', '/testkeyexpansion',
  '/testaescipher', '/testaesavalanche', '/horizontal-classical-cipher',
]
const retiredPreviews = [
  '/?prototype=shell',
  '/learning/aes-192-long?prototype=shell',
  '/learning/aes-128?prototype=shell',
  '/?prototype=ui-optimization',
  '/learning/aes-256-preview?prototype=ui-optimization&variant=D',
  '/practice/classical/affine?prototype=ui-optimization',
  '/testaescipher?prototype=overlay',
  '/testaesavalanche?prototype=comparison',
]

for (const locale of ['en-US', 'zh-CN']) {
  test(`retired demo URLs lead to the ${locale} catalog`, async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the local demo server')
    test.setTimeout(150_000)
    const catalog = new URL(`/learning?lang=${locale}`, process.env.PLAYWRIGHT_DEMO_BASE_URL)
    for (const path of [...retiredPaths, ...retiredPreviews]) {
      await test.step(path, async () => {
        const entry = new URL(path, catalog)
        entry.searchParams.set('lang', locale)
        await page.goto(entry.href)
        await expect(page).toHaveURL(catalog.href)
        await expect(page.getByRole('link', { name: locale === 'zh-CN' ? '凯撒滚筒' : 'Caesar reels', exact: true })).toBeVisible({ timeout: 15_000 })
        await expect(page.locator('a').filter({ hasText: /^\/test/ })).toHaveCount(0)
      })
    }
  })
}

for (const prototype of ['overlay', 'comparison']) {
  for (const locale of ['en-US', 'zh-CN']) {
    test(`keeps the Caesar Lesson with an inert ${prototype} parameter in ${locale}`, async ({ page }) => {
      test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the local demo document service')
      const lesson = new URL('/learning/caesar-v2', process.env.PLAYWRIGHT_DEMO_BASE_URL)
      lesson.searchParams.set('prototype', prototype)
      lesson.searchParams.set('lang', locale)
      const title = locale === 'zh-CN' ? '凯撒滚筒' : 'Caesar reels'
      const heading = page.getByRole('heading', { name: title, exact: true })
      const isLesson = (url: URL) => url.pathname === lesson.pathname && url.searchParams.get('lang') === locale

      await page.goto(lesson.href)
      await expect(heading).toBeVisible({ timeout: 15_000 })
      await expect(page).toHaveURL(isLesson)
      await page.reload()
      await expect(heading).toBeVisible({ timeout: 15_000 })
      await expect(page).toHaveURL(isLesson)
    })
  }
}

test('the production app keeps Home and rejects retired demo paths', async ({ page }) => {
  test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'compares the locally owned production app with the separate demo app')
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en-US'))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Cryptography Learning Platform', level: 1 })).toBeVisible({ timeout: 15_000 })
  for (const path of retiredPaths) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Not Found', exact: false })).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(path)
  }
})
