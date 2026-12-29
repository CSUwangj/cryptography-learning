import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'

const maxCourseRunId = `course-run-${'a'.repeat(53)}`
const maxStudentId = `student-${'b'.repeat(56)}`
const maxLabId = `lab-${'c'.repeat(60)}`

const board = {
  data: {
    completionBoard: {
      courseRunId: maxCourseRunId,
      students: [{
        studentId: maxStudentId,
        completions: [
          { labId: maxLabId, completedAt: '2026-10-12T08:15:30Z' },
          { labId: 'caesar', completedAt: '2026-10-12T08:15:30Z' },
          { labId: 'rsa', completedAt: '2026-10-12T08:15:30Z' },
          { labId: 'vigenere', completedAt: '2026-10-12T08:15:30Z' },
          { labId: 'xor', completedAt: '2026-10-12T08:15:30Z' },
        ],
      }],
    },
  },
}

const runtimeBoard = {
  data: {
    completionBoard: {
      courseRunId: 'spring-2026',
      students: [
        {
          studentId: '20261234',
          completions: [
            { labId: 'affine', completedAt: '2026-10-02T09:15:30Z' },
            { labId: 'caesar', completedAt: '2026-10-06T11:20:00Z' },
            { labId: 'vigenere', completedAt: '2026-10-04T14:00:00Z' },
          ],
        },
        {
          studentId: '20264567',
          completions: [
            { labId: 'affine', completedAt: '2026-10-02T09:15:30Z' },
            { labId: 'caesar', completedAt: '2026-10-05T10:00:00Z' },
            { labId: 'xor', completedAt: '2026-10-05T12:00:00Z' },
          ],
        },
        {
          studentId: '20267890',
          completions: [
            { labId: 'affine', completedAt: '2026-10-05T08:00:00Z' },
            { labId: 'caesar', completedAt: '2026-10-04T10:00:00Z' },
            { labId: 'vigenere', completedAt: '2026-10-05T14:00:00Z' },
          ],
        },
        {
          studentId: '99202612',
          completions: [
            { labId: 'affine', completedAt: '2026-10-01T08:15:30Z' },
            { labId: 'caesar', completedAt: '2026-10-03T09:00:00Z' },
            { labId: 'rsa', completedAt: '2026-10-08T12:00:00Z' },
            { labId: 'xor', completedAt: '2026-10-01T12:00:00Z' },
          ],
        },
      ],
    },
  },
}

const longCourseRunBoard = {
  data: {
    completionBoard: {
      ...runtimeBoard.data.completionBoard,
      courseRunId: maxCourseRunId,
    },
  },
}

const localeCopy = {
  'en-US': {
    title: 'Completion Records',
    disclaimer: 'These records are unofficial. User IDs are self-asserted and unauthenticated. A cell showing — means there is no online completion record for that Lab.',
    userFilter: 'User filter',
    filterLabel: 'Filter by User ID',
    showFilter: 'Show filter',
    hideFilter: 'Hide filter',
    allUsersFilter: 'Active filter: All users',
    showingAll: 'Showing 4 of 4 users',
    highlightLabel: 'Earliest highlight',
    quiet: 'Quiet Inset',
    legend: 'Marked cells show the earliest completion recorded for each Lab among the displayed users.',
    earliest: 'Recorded: earliest completion in this Lab',
    recorded: 'Recorded',
    noDefault: 'No default filter is set for this deployment.',
    invalidInitial: 'The regular expression is invalid. Fix or clear it to view records.',
    invalidLater: 'The regular expression is invalid. Fix or clear it to update the results.',
    noMatches: 'No users match the current filter.',
    lastValidEmpty: 'The last valid filter matched no users.',
    dark: 'Dark',
    names: [
      'Hide earliest completion',
      'Quiet Inset',
      'Gold Underline',
      'Folded Corner',
      'Sunburst Seal',
      'Laurel Sprigs',
      'Gilt Bracket Frame',
    ],
  },
  'zh-CN': {
    title: '完成记录',
    disclaimer: '这些记录为非正式记录。用户 ID 由用户自行填写，未经验证。显示 — 的单元格表示没有该实验的在线完成记录。',
    userFilter: '用户筛选',
    filterLabel: '按用户 ID 筛选',
    showFilter: '展开筛选',
    hideFilter: '收起筛选',
    allUsersFilter: '当前筛选：全部用户',
    showingAll: '显示 4 名用户，共 4 名',
    highlightLabel: '首个完成高亮',
    quiet: '静线内框',
    legend: '带标记的单元格表示当前显示用户中该实验最早的完成记录。',
    earliest: '已记录：该实验最早完成',
    recorded: '已记录',
    noDefault: '部署时没有设置默认筛选。',
    invalidInitial: '正则表达式无效。修正或清空后才能查看记录。',
    invalidLater: '正则表达式无效。修正或清空后才能更新筛选结果。',
    noMatches: '没有符合当前筛选的用户。',
    lastValidEmpty: '上一次有效的筛选没有匹配到任何用户。',
    dark: '夜间模式',
    names: [
      '不显示首个完成',
      '静线内框',
      '金色短划',
      '折页角',
      '放射金印',
      '月桂双枝',
      '描金角框',
    ],
  },
} as const

type Locale = keyof typeof localeCopy

const setRuntimeConfig = (page: Page, value: string | undefined) =>
  page.addInitScript((filter) => {
    const runtimeWindow = window as Window & {
      __COMPLETION_RUNTIME_CONFIG__?: { defaultUserIdFilter?: string }
    }
    if (filter === undefined) {
      delete runtimeWindow.__COMPLETION_RUNTIME_CONFIG__
    } else {
      runtimeWindow.__COMPLETION_RUNTIME_CONFIG__ = { defaultUserIdFilter: filter }
    }
  }, value)

const setPreferences = (page: Page, locale: Locale, theme: 'light' | 'dark') =>
  page.addInitScript(({ language, selectedTheme }) => {
    localStorage.setItem('i18nextLng', language)
    localStorage.setItem('cryptography-learning-theme', selectedTheme)
  }, { language: locale, selectedTheme: theme })

const mockBoard = async (page: Page, response = runtimeBoard) => {
  await page.route('**/query', async (route) => {
    const operationName = route.request().postDataJSON()?.operationName
    if (operationName === 'LearningCatalog') {
      return route.fulfill({ json: { data: { learning: { lessonCategories: [] } } } })
    }
    if (operationName !== 'CompletionBoard') {
      throw new Error(`Unexpected GraphQL operation: ${operationName}`)
    }
    return route.fulfill({ json: response })
  })
}

const hasNoPageOverflow = (page: Page) => page.locator('body').evaluate(
  (body) => document.documentElement.scrollWidth === body.clientWidth,
)

const expectFilterText = async (locator: Locator, value: string) => {
  await expect.poll(() => locator.evaluate((element) => element.textContent)).toBe(value)
}

const grantClipboardPermissions = async (page: Page) => {
  const origin = new URL(page.url()).origin
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
}

const installPasteRecorder = (page: Page) => page.evaluate(() => {
  const store = window as Window & { __completionPasteText?: string | null }
  store.__completionPasteText = null
  document.addEventListener('paste', (event) => {
    store.__completionPasteText =
      (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? null
  }, { capture: true })
})

const resetRecordedPaste = (page: Page) => page.evaluate(() => {
  const store = window as Window & { __completionPasteText?: string | null }
  store.__completionPasteText = null
})

const readRecordedPaste = (page: Page) => page.evaluate(() => {
  const store = window as Window & { __completionPasteText?: string | null }
  return store.__completionPasteText ?? null
})

test.describe('Completion Records Academic Register (#54)', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Geometry evidence runs in Chromium')

  test('keeps report contained on desktop and narrow mobile while matrix scrolls locally', async ({
    page,
  }, testInfo) => {
    await mockBoard(page, board)

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/completion')
    await expect(page.getByRole('heading', { name: 'Completion Records' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible()
    await expect(page.getByText(maxCourseRunId)).toBeVisible()
    expect(await hasNoPageOverflow(page)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('completion-records-desktop.png'), fullPage: true })

    await page.setViewportSize({ width: 390, height: 844 })
    const exportButton = page.getByRole('button', { name: 'Export CSV' })
    await expect(exportButton).toBeVisible()
    expect(await exportButton.evaluate((element) =>
      Math.abs(element.getBoundingClientRect().width - element.parentElement!.getBoundingClientRect().width) < 1,
    )).toBe(true)
    const matrix = page.getByRole('region', { name: 'Completion Records matrix' })
    await expect(matrix).toBeVisible()
    expect(await hasNoPageOverflow(page)).toBe(true)
    expect(await matrix.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)

    await expect(page.getByRole('columnheader', { name: maxLabId })).toBeVisible()
    const student = page.getByRole('rowheader', { name: maxStudentId })
    await student.scrollIntoViewIfNeeded()
    const before = await student.boundingBox()
    expect(before).not.toBeNull()
    await matrix.evaluate((element) => { element.scrollLeft = 160 })
    const after = await student.boundingBox()
    expect(after).not.toBeNull()
    if (before === null || after === null) {
      throw new Error('User ID geometry unavailable')
    }
    expect(Math.abs(before.x - after.x)).toBeLessThan(1)

    const studentHeader = page.getByRole('columnheader', { name: 'User ID' })
    const headerBox = await studentHeader.boundingBox()
    expect(headerBox).not.toBeNull()
    if (headerBox === null) {
      throw new Error('User ID header geometry unavailable')
    }
    expect(after.x + after.width).toBeGreaterThanOrEqual(headerBox.x + headerBox.width)
    expect(await student.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const painted = document.elementFromPoint(box.right - 4, box.top + box.height / 2)
      return painted === element || element.contains(painted)
    })).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('completion-records-mobile.png'), fullPage: true })
  })

  test('filters runtime-config cohort, marks per-Lab earliest cells, and downloads displayed CSV', async ({
    page,
  }) => {
    const copy = localeCopy['en-US']
    await setRuntimeConfig(page, '^2026\\d{4}$')
    await setPreferences(page, 'en-US', 'light')
    await mockBoard(page)
    await page.goto('/completion')

    await expect(page.getByRole('heading', { name: copy.title })).toBeVisible()
    const filter = page.getByRole('region', { name: copy.userFilter })
    await expect(filter).toBeVisible()
    await expect(filter.getByRole('button', { name: copy.showFilter }))
      .toHaveAttribute('aria-expanded', 'false')
    await expectFilterText(filter.getByLabel(copy.filterLabel), '^2026\\d{4}$')

    await expect(page.getByRole('rowheader', { name: '20261234' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: '20264567' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: '20267890' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: '99202612' })).toHaveCount(0)
    const totals = page.getByRole('group', { name: 'Completion Record totals' })
    await expect(totals.getByRole('group', { name: 'Users: 3' })).toBeVisible()
    await expect(totals.getByRole('group', { name: 'Observed Labs: 4' })).toBeVisible()
    await expect(totals.getByRole('group', { name: 'Completion Records: 9' })).toBeVisible()

    await expect(page.getByLabel(copy.earliest)).toHaveCount(5)
    await expect(page.getByText(copy.legend)).toBeVisible()
    const trigger = page.getByRole('button', { name: `${copy.highlightLabel} ${copy.quiet}` })
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export CSV' }).click(),
    ])
    expect(download.suggestedFilename()).toBe('completion-records-spring-2026.csv')
    const filePath = await download.path()
    if (!filePath) {
      throw new Error('download path unavailable')
    }
    const csv = readFileSync(filePath, 'utf8')
    expect(csv).toBe(
      '\uFEFFname,affine,caesar,rsa,vigenere,xor\r\n'
      + '20261234,2026-10-02 09:15:30,2026-10-06 11:20:00,,2026-10-04 14:00:00,\r\n'
      + '20264567,2026-10-02 09:15:30,2026-10-05 10:00:00,,,2026-10-05 12:00:00\r\n'
      + '20267890,2026-10-05 08:00:00,2026-10-04 10:00:00,,2026-10-05 14:00:00,\r\n',
    )
    expect(csv).not.toContain('99202612')
    expect(csv).not.toMatch(/rank|earliest/i)

    await filter.getByRole('button', { name: copy.showFilter }).click()
    const input = filter.getByLabel(copy.filterLabel)
    await input.fill('^missing$')
    await expect(page.getByText(copy.noMatches)).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    await expect(totals.getByRole('group', { name: 'Users: 0' })).toBeVisible()
    await expect(totals.getByRole('group', { name: 'Observed Labs: 0' })).toBeVisible()
    await expect(totals.getByRole('group', { name: 'Completion Records: 0' })).toBeVisible()

    await input.fill('^2026[')
    await expect(filter.getByRole('alert')).toHaveText(copy.invalidLater)
    await expect(page.getByText(copy.lastValidEmpty)).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    await filter.getByRole('button', { name: 'Clear' }).click()
    await expect(page.getByRole('rowheader', { name: '99202612' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
  })

  test('opens an invalid initial runtime default for correction and reapplies it on reload', async ({
    page,
  }) => {
    const copy = localeCopy['en-US']
    await setRuntimeConfig(page, '^2026[')
    await setPreferences(page, 'en-US', 'light')
    await mockBoard(page)
    await page.goto('/completion')

    const filter = page.getByRole('region', { name: copy.userFilter })
    await expect(filter.getByRole('button', { name: copy.hideFilter }))
      .toHaveAttribute('aria-expanded', 'true')
    await expectFilterText(filter.getByLabel(copy.filterLabel), '^2026[')
    await expect(filter.getByRole('alert')).toHaveText(copy.invalidInitial)
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Completion Record totals' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    const input = filter.getByLabel(copy.filterLabel)
    await input.fill('^2026\\d{4}$')
    await expect(page.getByRole('rowheader', { name: '20261234' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    await expect(filter.getByRole('alert')).toHaveCount(0)

    await filter.getByRole('button', { name: 'Clear' }).click()
    await expect(page.getByRole('rowheader', { name: '99202612' })).toBeVisible()
    await filter.getByRole('button', { name: 'Restore default' }).click()
    await expect(filter.getByRole('alert')).toHaveText(copy.invalidLater)
    await expect(page.getByRole('rowheader', { name: '99202612' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    await page.reload()
    await expect(filter.getByRole('button', { name: copy.hideFilter }))
      .toHaveAttribute('aria-expanded', 'true')
    await expectFilterText(filter.getByLabel(copy.filterLabel), '^2026[')
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  test('keeps literal carriage returns in the editable filter default', async ({ page }) => {
    const copy = localeCopy['en-US']
    const configured = '2026|[\r-\n]'
    await setRuntimeConfig(page, configured)
    await setPreferences(page, 'en-US', 'light')
    await mockBoard(page)
    await page.goto('/completion')

    const filter = page.getByRole('region', { name: copy.userFilter })
    await expect(filter.getByRole('button', { name: copy.hideFilter }))
      .toHaveAttribute('aria-expanded', 'true')
    await expect(filter.getByRole('alert')).toHaveText(copy.invalidInitial)
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Completion Record totals' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    const editor = filter.getByRole('textbox', { name: copy.filterLabel })
    await expectFilterText(editor, configured)
    const defaultNoteText = await filter.evaluate((region) => {
      const code = Array.from(region.querySelectorAll('code')).find((candidate) =>
        candidate.textContent === '2026|[\r-\n]'
        && candidate.parentElement?.textContent?.startsWith('Default: '))
      return code?.parentElement?.textContent ?? null
    })
    expect(defaultNoteText).toBe(`Default: ${configured}`)
    await expect(editor).toHaveAttribute('aria-invalid', 'true')

    await grantClipboardPermissions(page)
    await installPasteRecorder(page)
    await page.evaluate(async (value) => {
      await navigator.clipboard.writeText(value)
    }, configured)

    await filter.getByRole('button', { name: 'Clear' }).click()
    await expect(page.getByRole('rowheader', { name: '20261234' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: '20264567' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: '20267890' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: '99202612' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    await expectFilterText(editor, '')

    await editor.focus()
    await editor.evaluate((element) => {
      const selection = window.getSelection()
      if (!selection) throw new Error('selection unavailable')
      const range = document.createRange()
      range.setStart(element, 0)
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
    })
    await resetRecordedPaste(page)
    await page.keyboard.press('Control+V')
    await expectFilterText(editor, configured)
    expect(await readRecordedPaste(page)).toBe(configured)
    await expect(editor).toHaveAttribute('aria-invalid', 'true')
    await expect(filter.getByRole('alert')).toHaveText(copy.invalidLater)
    await expect(filter.getByText('Invalid expression')).toBeVisible()
    await expect(filter.getByText(copy.showingAll)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    for (const id of ['20261234', '20264567', '20267890', '99202612']) {
      await expect(page.getByRole('rowheader', { name: id })).toBeVisible()
    }

    await editor.fill('^missing$')
    await expect(page.getByText(copy.noMatches)).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    await expectFilterText(editor, '^missing$')
    await editor.focus()
    await editor.evaluate((element) => {
      const selection = window.getSelection()
      if (!selection) throw new Error('selection unavailable')
      const range = document.createRange()
      range.selectNodeContents(element)
      selection.removeAllRanges()
      selection.addRange(range)
    })
    await resetRecordedPaste(page)
    await page.keyboard.press('Control+V')
    await expectFilterText(editor, configured)
    expect(await readRecordedPaste(page)).toBe(configured)
    await expect(filter.getByRole('alert')).toHaveText(copy.invalidLater)
    await expect(page.getByText(copy.lastValidEmpty)).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByRole('rowheader')).toHaveCount(0)
    await expect(page.getByRole('columnheader')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  test('pastes non-ASCII multiline text at a partial selection and preserves the caret', async ({
    page,
  }) => {
    const copy = localeCopy['en-US']
    await setPreferences(page, 'en-US', 'light')
    await mockBoard(page)
    await page.goto('/completion')

    await expect(page.getByRole('rowheader', { name: '20261234' })).toBeVisible()
    const filter = page.getByRole('region', { name: copy.userFilter })
    await filter.getByRole('button', { name: copy.showFilter }).click()
    const editor = filter.getByRole('textbox', { name: copy.filterLabel })
    const payload = '中\r\nx🙂'
    await grantClipboardPermissions(page)
    await installPasteRecorder(page)
    await page.evaluate(async (value) => {
      await navigator.clipboard.writeText(value)
    }, payload)

    await editor.evaluate((element, value) => {
      element.textContent = value
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }, 'aa🙂bb')
    await expectFilterText(editor, 'aa🙂bb')
    await editor.evaluate((element) => {
      const selection = window.getSelection()
      if (!selection) throw new Error('selection unavailable')
      const textNode = element.firstChild
      if (!textNode) throw new Error('editor text missing')
      const range = document.createRange()
      range.setStart(textNode, 2)
      range.setEnd(textNode, 4)
      selection.removeAllRanges()
      selection.addRange(range)
    })
    await resetRecordedPaste(page)
    await page.keyboard.press('Control+V')
    await expectFilterText(editor, 'aa中\r\nx🙂bb')
    expect(await readRecordedPaste(page)).toBe(payload)
    const caretOffset = await editor.evaluate((element) => {
      const selection = window.getSelection()
      if (!selection || selection.rangeCount === 0) return -1
      const range = selection.getRangeAt(0)
      const prefix = document.createRange()
      prefix.selectNodeContents(element)
      prefix.setEnd(range.startContainer, range.startOffset)
      return prefix.toString().length
    })
    expect(caretOffset).toBe('aa'.length + payload.length)
    await page.keyboard.type('Z')
    await expectFilterText(editor, 'aa中\r\nx🙂Zbb')
  })

  test('shows all users when the runtime default is empty', async ({ page }) => {
    const copy = localeCopy['en-US']
    await setRuntimeConfig(page, '')
    await setPreferences(page, 'en-US', 'light')
    await mockBoard(page)
    await page.goto('/completion')

    await expect(page.getByRole('rowheader', { name: '99202612' })).toBeVisible()
    const filter = page.getByRole('region', { name: copy.userFilter })
    await expect(filter.getByRole('button', { name: copy.showFilter }))
      .toHaveAttribute('aria-expanded', 'false')
    await expect(filter.locator('[aria-label="Active filter: All users"]')).toBeVisible()
    await expect(filter.getByText(copy.showingAll)).toBeVisible()
    await filter.getByRole('button', { name: copy.showFilter }).click()
    await expectFilterText(filter.getByLabel(copy.filterLabel), '')
    await expect(filter.getByText(copy.noDefault)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
  })

  test('stacks header at the 861/860 boundary and contains the 320px option list', async ({
    page,
  }) => {
    const copy = localeCopy['en-US']
    await setRuntimeConfig(page, '^2026\\d{4}$')
    await setPreferences(page, 'en-US', 'light')
    await mockBoard(page, longCourseRunBoard)
    await page.setViewportSize({ width: 861, height: 900 })
    await page.goto('/completion')
    await expect(page.getByRole('rowheader', { name: '20261234' })).toBeVisible()
    await expect(page.getByText(maxCourseRunId)).toBeVisible()

    const heading = page.getByRole('heading', { name: copy.title })
    const trigger = page.getByRole('button', { name: `${copy.highlightLabel} ${copy.quiet}` })
    const boxes = async () => {
      const headingBox = await heading.boundingBox()
      const triggerBox = await trigger.boundingBox()
      if (!headingBox || !triggerBox) {
        throw new Error('Header control geometry unavailable')
      }
      return { headingBox, triggerBox }
    }

    let measured = await boxes()
    expect(measured.triggerBox.y).toBeLessThan(measured.headingBox.y + measured.headingBox.height)
    expect(await hasNoPageOverflow(page)).toBe(true)

    await page.setViewportSize({ width: 860, height: 900 })
    measured = await boxes()
    expect(measured.triggerBox.y)
      .toBeGreaterThanOrEqual(measured.headingBox.y + measured.headingBox.height)
    expect(await hasNoPageOverflow(page)).toBe(true)

    const dialog = page.getByRole('dialog', { name: copy.highlightLabel })
    for (const height of [400, 480, 568]) {
      await page.setViewportSize({ width: 320, height })
      await trigger.click()
      await expect(dialog).toBeVisible()
      const metrics = await dialog.evaluate((element) => {
        const box = element.getBoundingClientRect()
        const firstLabel = element.querySelector('button span:last-child')?.getBoundingClientRect()
        return {
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom,
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
          firstLabelTop: firstLabel?.top ?? null,
          firstLabelBottom: firstLabel?.bottom ?? null,
        }
      })
      expect(metrics.left).toBeGreaterThanOrEqual(0)
      expect(metrics.right).toBeLessThanOrEqual(320)
      expect(metrics.top).toBeGreaterThanOrEqual(0)
      expect(metrics.bottom).toBeLessThanOrEqual(height)
      expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight)
      expect(metrics.firstLabelTop).not.toBeNull()
      expect(metrics.firstLabelTop!).toBeGreaterThanOrEqual(0)
      expect(metrics.firstLabelBottom).not.toBeNull()
      expect(metrics.firstLabelBottom!).toBeLessThanOrEqual(height)
      expect(await hasNoPageOverflow(page)).toBe(true)
      const firstOption = dialog.getByRole('button', { name: 'Hide earliest completion', exact: true })
      await expect(firstOption).toBeEnabled()
      for (const name of copy.names) {
        await expect(dialog.getByRole('button', { name, exact: true })).toHaveCount(1)
      }
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }
    await trigger.click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Gilt Bracket Frame', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: `${copy.highlightLabel} Gilt Bracket Frame` }))
      .toBeVisible()
  })

  for (const locale of Object.keys(localeCopy) as Locale[]) {
    test(`renders localized filter and highlight copy in ${locale} with light/dark variables`, async ({
      page,
    }) => {
      const copy = localeCopy[locale]
      await setRuntimeConfig(page, '^2026\\d{4}$')
      await setPreferences(page, locale, 'light')
      await mockBoard(page)
      await page.goto('/completion')

      await expect(page.getByRole('heading', { name: copy.title })).toBeVisible()
      await expect(page.getByText(copy.disclaimer)).toBeVisible()
      const filter = page.getByRole('region', { name: copy.userFilter })
      await expect(filter).toBeVisible()
      await expectFilterText(filter.getByLabel(copy.filterLabel), '^2026\\d{4}$')
      await expect(filter.getByRole('button', { name: copy.showFilter }))
        .toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByRole('rowheader', { name: '20261234' })).toBeVisible()
      await expect(page.getByRole('button', { name: `${copy.highlightLabel} ${copy.quiet}` }))
        .toBeVisible()
      await expect(page.getByText(copy.legend)).toBeVisible()
      await expect(page.getByLabel(copy.earliest)).toHaveCount(5)

      const earliestCell = page.getByLabel(copy.earliest).first().locator('xpath=ancestor::td')
      expect(await earliestCell.evaluate((element) => getComputedStyle(element).boxShadow))
        .not.toBe('none')
      expect(await page.evaluate(() =>
        getComputedStyle(document.body).getPropertyValue('--completion-highlight-ink').trim()))
        .toBe('#1b6243')
      expect(await page.evaluate(() =>
        getComputedStyle(document.body).getPropertyValue('--completion-highlight-gold').trim()))
        .toBe('#8a5a00')

      await page.getByRole('button', { name: copy.dark, exact: true }).click()
      await expect(page.locator('body')).toHaveClass(/bp6-dark/)
      expect(await page.evaluate(() =>
        getComputedStyle(document.body).getPropertyValue('--completion-highlight-ink').trim()))
        .toBe('#a7f3d0')
      expect(await page.evaluate(() =>
        getComputedStyle(document.body).getPropertyValue('--completion-highlight-gold').trim()))
        .toBe('#f2c879')
      expect(await earliestCell.evaluate((element) => getComputedStyle(element).boxShadow))
        .not.toBe('none')

      const trigger = page.getByRole('button', { name: `${copy.highlightLabel} ${copy.quiet}` })
      await trigger.click()
      const dialog = page.getByRole('dialog', { name: copy.highlightLabel })
      const labels = await dialog.getByRole('button').evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('aria-label')))
      expect(labels).toEqual([...copy.names])
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    })
  }

  test('uses Quiet Inset for removed highlight links and supports keyboard, Escape and outside close', async ({
    page,
  }) => {
    const copy = localeCopy['en-US']
    await setPreferences(page, 'en-US', 'light')
    await mockBoard(page)
    await page.goto('/completion?highlight=round1-a')

    await expect(page.getByRole('rowheader', { name: '99202612' })).toBeVisible()
    const trigger = page.getByRole('button', { name: `${copy.highlightLabel} ${copy.quiet}` })
    await expect(trigger).toBeVisible()
    await trigger.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: copy.highlightLabel })
    await expect(dialog).toBeVisible()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(dialog.getByRole('button', { name: 'Quiet Inset', exact: true }))
      .toHaveAttribute('aria-pressed', 'true')

    const gold = dialog.getByRole('button', { name: 'Gold Underline', exact: true })
    await gold.focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    const updated = page.getByRole('button', { name: `${copy.highlightLabel} Gold Underline` })
    await expect(updated).toBeFocused()
    const earliestCell = page.getByLabel(copy.earliest).first().locator('xpath=ancestor::td')
    expect(await earliestCell.evaluate((element) => getComputedStyle(element).backgroundImage))
      .toContain('linear-gradient')

    await updated.click()
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(updated).toBeFocused()

    await updated.click()
    await expect(dialog).toBeVisible()
    await page.getByRole('heading', { name: copy.title }).click()
    await expect(dialog).toHaveCount(0)
    await expect(updated).toHaveAttribute('aria-expanded', 'false')

    await updated.click()
    await dialog.getByRole('button', { name: 'Hide earliest completion', exact: true }).click()
    await expect(page.getByRole('button', {
      name: `${copy.highlightLabel} Hide earliest completion`,
    })).toBeVisible()
    await expect(page.getByLabel(copy.earliest)).toHaveCount(0)
    await expect(page.getByText(/Marked cells show the earliest/)).toHaveCount(0)
    await expect(page.getByLabel(copy.recorded, { exact: true }).first()).toBeVisible()
  })
})
