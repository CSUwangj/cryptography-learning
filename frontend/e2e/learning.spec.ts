import { expect, test, type Locator } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

const lesson = readFileSync(new URL('../src/lesson_runtime/fixture/lesson.yaml', import.meta.url), 'utf8')
const locales = {
  'en-US': readFileSync(new URL('../src/lesson_runtime/fixture/locales/en-US.yaml', import.meta.url), 'utf8'),
  'zh-CN': readFileSync(new URL('../src/lesson_runtime/fixture/locales/zh-CN.yaml', import.meta.url), 'utf8'),
}

const caesarLesson = `version: 1
id: caesar
default_locale: en-US
inputs:
  plaintext: {type: {family: alphabet-text, mapping: latin}, encoding: text, default: "Ab C!"}
  shift: {type: {family: integer, signed: true, safe: true}, encoding: integer, default: 3}
  policy: {type: {family: alphabet-policy}, encoding: policy, default: preserve}
constants: {}
graphs:
  caesar:
    alphabetMappings: [{id: latin, symbols: [A, B, C, D, E, F, G, H, I, J, K, L, M, N, O, P, Q, R, S, T, U, V, W, X, Y, Z]}]
    nodes:
      - {id: text, operation: core.source@1, parameters: {type: {family: alphabet-text, mapping: latin}}}
      - {id: shift, operation: core.source@1, parameters: {type: {family: integer, signed: true, safe: true}}}
      - {id: policy, operation: core.source@1, parameters: {type: {family: alphabet-policy}}}
      - {id: cipher, operation: classical.caesar@1, inputs: {text: {node: text, port: value}, shift: {node: shift, port: value}, policy: {node: policy, port: value}}}
    outputs: [{node: cipher, port: text}]
steps:
  - id: inputs
    inputs:
      - {input: plaintext, prompt: plaintext}
      - {input: shift, prompt: shift}
      - {input: policy, prompt: policy}
  - id: execute
    execute:
      graph: caesar
      bindings:
        text.value: {input: plaintext}
        shift.value: {input: shift}
        policy.value: {input: policy}
`

const caesarLocales = {
  'en-US': `title: Caesar
summary: Encrypt text.
texts: {plaintext: Plaintext, shift: Shift, policy: Policy}
`,
  'zh-CN': `title: 凯撒
summary: 加密文本。
texts: {plaintext: 明文, shift: 位移, policy: 策略}
`,
}

type DisclosureDirection = 'right' | 'down'

const measureCalloutDisclosure = async (button: Locator) => button.evaluate((element) => {
  const title = element.querySelector(':scope > span:not(.bp6-icon)') as HTMLElement | null
  const icon = element.querySelector(':scope > .bp6-icon') as HTMLElement | null
  const svg = icon?.querySelector('svg') as SVGSVGElement | null
  const path = svg?.querySelector('path') as SVGPathElement | null
  const callout = element.closest('.bp6-callout') as HTMLElement | null
  if (!title || !icon || !svg || !path || !callout) throw new Error('Callout disclosure structure unavailable')
  const buttonRect = element.getBoundingClientRect()
  const titleRect = title.getBoundingClientRect()
  const iconRect = icon.getBoundingClientRect()
  const svgRect = svg.getBoundingClientRect()
  const calloutRect = callout.getBoundingClientRect()
  const titleStyle = getComputedStyle(title)
  const iconStyle = getComputedStyle(icon)
  const lineHeight = parseFloat(titleStyle.lineHeight)
  const range = document.createRange()
  range.selectNodeContents(title)
  const lineRects = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 0.5 && rect.height > 0.5)
    .sort((first, second) => first.top - second.top)
  const firstLine = lineRects[0]
  const firstLineCenterY = firstLine ? (firstLine.top + firstLine.bottom) / 2 : titleRect.top + lineHeight / 2
  const pathLength = path.getTotalLength()
  const points = Array.from({ length: 96 }, (_, index) => path.getPointAtLength(pathLength * index / 95))
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const xRange = maxX - minX
  const yRange = maxY - minY
  const midX = (minX + maxX) / 2
  const midY = (minY + maxY) / 2
  const meanAbs = (values: number[]) => values.reduce((sum, value) => sum + Math.abs(value), 0) / Math.max(1, values.length)
  let direction: DisclosureDirection | 'other' = 'other'
  if (yRange > xRange) {
    const nearMaxX = points.filter((point) => point.x >= maxX - xRange * 0.05).map((point) => point.y - midY)
    const nearMinX = points.filter((point) => point.x <= minX + xRange * 0.05).map((point) => point.y - midY)
    if (meanAbs(nearMaxX) < meanAbs(nearMinX)) direction = 'right'
  } else if (xRange > yRange) {
    const nearMaxY = points.filter((point) => point.y >= maxY - yRange * 0.05).map((point) => point.x - midX)
    const nearMinY = points.filter((point) => point.y <= minY + yRange * 0.05).map((point) => point.x - midX)
    if (meanAbs(nearMaxY) < meanAbs(nearMinY)) direction = 'down'
  }
  const borderWidths = [iconStyle.borderTopWidth, iconStyle.borderRightWidth, iconStyle.borderBottomWidth, iconStyle.borderLeftWidth]
    .map((width) => parseFloat(width))
  const framed = borderWidths.some((width) => width > 0)
    || iconStyle.boxShadow !== 'none'
    || iconStyle.backgroundImage !== 'none'
    || !['rgba(0, 0, 0, 0)', 'transparent'].includes(iconStyle.backgroundColor)
  let clipped = false
  for (let ancestor = svg.parentElement; ancestor && ancestor !== callout; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor)
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
    const rect = ancestor.getBoundingClientRect()
    if (svgRect.left < rect.left - 0.5 || svgRect.right > rect.right + 0.5 ||
        svgRect.top < rect.top - 0.5 || svgRect.bottom > rect.bottom + 0.5) clipped = true
  }
  return {
    lineCount: new Set(lineRects.map((rect) => Math.round(rect.top))).size,
    lineHeight,
    titleHeight: titleRect.height,
    firstLineCenterY,
    titleBlockCenterY: (titleRect.top + titleRect.bottom) / 2,
    chevronCenterY: (svgRect.top + svgRect.bottom) / 2,
    iconCenterY: (iconRect.top + iconRect.bottom) / 2,
    chevronWidth: svgRect.width,
    chevronHeight: svgRect.height,
    iconLeft: svgRect.left,
    iconRight: svgRect.right,
    titleRight: titleRect.right,
    buttonLeft: buttonRect.left,
    buttonRight: buttonRect.right,
    direction,
    titleColor: titleStyle.color,
    buttonColor: getComputedStyle(element).color,
    glyphColor: getComputedStyle(path).fill,
    framed,
    clipped,
    withinCallout: svgRect.left >= calloutRect.left && svgRect.right <= calloutRect.right &&
      svgRect.top >= calloutRect.top && svgRect.bottom <= calloutRect.bottom,
  }
})

const expectCalloutDisclosure = async (
  button: Locator,
  { direction, wrapped }: { direction: DisclosureDirection, wrapped: boolean },
) => {
  await expect(button.locator('svg[data-icon]')).toHaveAttribute(
    'data-icon',
    direction === 'right' ? 'chevron-right' : 'chevron-down',
  )
  const disclosure = await measureCalloutDisclosure(button)
  expect(disclosure.direction).toBe(direction)
  expect(disclosure.chevronWidth).toBeCloseTo(20, 0)
  expect(disclosure.chevronHeight).toBeCloseTo(20, 0)
  expect(disclosure.framed).toBe(false)
  expect(disclosure.clipped).toBe(false)
  expect(disclosure.withinCallout).toBe(true)
  expect(disclosure.glyphColor).toBe(disclosure.titleColor)
  expect(disclosure.buttonColor).toBe(disclosure.titleColor)
  expect(Math.abs(disclosure.chevronCenterY - disclosure.firstLineCenterY)).toBeLessThanOrEqual(1.5)
  expect(Math.abs(disclosure.iconCenterY - disclosure.firstLineCenterY)).toBeLessThanOrEqual(1.5)
  expect(disclosure.iconLeft).toBeGreaterThanOrEqual(disclosure.titleRight - 0.5)
  expect(disclosure.iconLeft).toBeGreaterThanOrEqual(disclosure.buttonLeft - 0.5)
  expect(disclosure.iconRight).toBeLessThanOrEqual(disclosure.buttonRight + 0.5)
  if (wrapped) {
    expect(disclosure.lineCount).toBeGreaterThan(1)
    expect(disclosure.titleHeight).toBeGreaterThan(disclosure.lineHeight * 1.5)
    expect(disclosure.chevronCenterY).toBeLessThan(disclosure.titleBlockCenterY - 3)
  } else {
    expect(disclosure.lineCount).toBe(1)
    expect(Math.abs(disclosure.chevronCenterY - disclosure.titleBlockCenterY)).toBeLessThanOrEqual(1.5)
  }
}

const expectLeadingCalloutIcon = async (callout: Locator, iconName: string) => {
  await expect(callout.locator(`[data-icon="${iconName}"]`).first()).toBeVisible()
  expect(await callout.evaluate((element, name) => {
    const first = element.firstElementChild
    if (!(first instanceof HTMLElement) || !first.classList.contains('bp6-icon')) return false
    if (first.getAttribute('aria-hidden') !== 'true' || first.closest('button') !== null) return false
    return first.matches(`[data-icon="${name}"]`) || first.querySelector(`[data-icon="${name}"]`) !== null
  }, iconName)).toBe(true)
}

test.describe('Learning Lesson (#30)', () => {
  test('loads catalog and deep link, retains input, and executes the XOR Step', async ({ page }) => {
    const progressRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/query') && /completion|progress|practice/i.test(request.postDataJSON()?.query ?? '')) {
        progressRequests.push(request.postDataJSON()?.query ?? '')
      }
    })
    if (!process.env.PLAYWRIGHT_BASE_URL) {
      await page.route('**/query', async (route) => {
        const variables = route.request().postDataJSON()?.variables
        if (variables?.lessonId) {
          await route.fulfill({
            json: {
              data: {
                lessonDocuments: {
                  lesson,
                  locale: locales[variables.language as keyof typeof locales] ?? null,
                },
              },
            },
          })
          return
        }
        await route.fulfill({
          json: {
            data: {
              learning: {
                lessonCategories: [{
                  id: 'fundamentals',
                  name: [
                    { lang: 'en-US', text: 'Fundamentals' },
                    { lang: 'zh-CN', text: '基础' },
                  ],
                  lessons: [{ id: 'xor-intro', title: variables?.language === 'zh-CN' ? '探索异或' : 'Explore XOR' }, { id: 'malformed-yaml', title: null }],
                }],
              },
            },
          },
        })
      })
    }

    await page.goto('/learning')
    await expect(page.getByText('Fundamentals')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Title unavailable (malformed-yaml)' })).toBeVisible()
    await page.getByRole('link', { name: 'Explore XOR' }).click()
    await expect(page.getByRole('navigation', { name: 'Lesson breadcrumb' })).toContainText('Explore XOR')
    await expect(page.getByRole('navigation', { name: 'Lesson breadcrumb' }).locator('[aria-current="page"]')).toContainText('Explore XOR')
    await expect(page.getByRole('navigation', { name: 'Lesson breadcrumb' }).getByRole('link', { name: 'Back to Lessons' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Explore XOR' })).toBeVisible()

    await page.getByRole('button', { name: 'Next' }).click()
    const input = page.getByRole('textbox')
    await expect(input).toHaveValue('0x0f0f')
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByText('0x0ff0 (bits<16>)')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Execution trace' })).toContainText('0x0ff0')
    await expect(page.getByText('Correct output.')).toBeVisible()
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'XOR', exact: true }).click()
    await expect(page.getByText('This graph applies XOR.')).toBeVisible()

    await page.getByRole('button', { name: 'Previous' }).click()
    await page.getByRole('button', { name: 'Previous' }).click()
    await input.fill('0x0000')
    await page.getByRole('button', { name: 'Language' }).click()
    await page.getByRole('option', { name: 'Chinese(Simplified)' }).click()
    await expect(input).toHaveValue('0x0000')
    await expect(page.getByRole('navigation', { name: '课程导航路径' })).toContainText('探索异或')
    await expect(page.getByText('请输入以 0x 开头的四位十六进制数。')).toBeVisible()
    await page.getByRole('button', { name: '下一步' }).click()
    await expect(page.getByText('0x00ff (bits<16>)')).toBeVisible()

    await Promise.all([
      ...['zh-CN', 'en-US'].map((language) => page.waitForResponse((response) => {
        if (!response.url().endsWith('/query')) return false
        const request = response.request().postDataJSON()
        return request?.operationName === 'LessonDocuments'
          && request.variables?.lessonId === 'xor-intro'
          && request.variables?.language === language
      })),
      page.goto('/learning/xor-intro'),
    ])
    await expect(page.getByRole('heading', { name: '探索异或' })).toBeVisible()
    expect(progressRequests).toEqual([])
  })

  test('selects Preserve or Strict policy in Learning', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the synthetic Lesson fixture')
    await page.route('**/query', async (route) => {
      const request = route.request().postDataJSON()
      if (request?.operationName === 'LearningCatalog') {
        return route.fulfill({ json: { data: { learning: { lessonCategories: [] } } } })
      }
      if (request?.operationName !== 'LessonDocuments') {
        throw new Error(`Unexpected Learning GraphQL operation: ${request?.operationName}`)
      }
      const variables = request.variables
      await route.fulfill({
        json: {
          data: {
            lessonDocuments: {
              lesson: caesarLesson,
              locale: caesarLocales[variables.language as keyof typeof caesarLocales] ?? null,
            },
          },
        },
      })
    })

    await page.goto('/learning/caesar')
    await page.getByRole('button', { name: 'Next' }).click()
    const policy = page.getByLabel('Policy')
    await expect(policy).toHaveValue('preserve')
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByText('Db F! (alphabet-text<latin>)')).toBeVisible()
    await page.getByRole('button', { name: 'Previous' }).click()
    await policy.selectOption('strict')
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByText(/cipher\.unmapped-symbol/)).toBeVisible()
  })

  test('keeps navigation available after an accepted operation diagnostic', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the synthetic Worker fixture')
    const acceptedLesson = lesson.replace(
      '    check:\n      kind: equal',
      '    accepted_error_codes: [operation-failed]\n    check:\n      kind: equal',
    )
    await page.addInitScript(() => {
      class WorkerStub {
        private listeners: Array<(event: MessageEvent<unknown>) => void> = []

        addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void): void {
          if (type === 'message') this.listeners.push(listener)
        }

        postMessage(request: { requestId: string }): void {
          queueMicrotask(() => this.listeners.forEach((listener) => listener({
            data: {
              requestId: request.requestId,
              kind: 'diagnostic',
              diagnostics: [{ code: 'operation-failed', message: 'Operation execution failed.', path: 'mixed', details: {} }],
            },
          } as MessageEvent<unknown>)))
        }

        terminate(): void {}
      }
      Object.defineProperty(window, 'Worker', { value: WorkerStub })
    })
    await page.route('**/query', async (route) => {
      const request = route.request().postDataJSON()
      if (request?.operationName === 'LearningCatalog') {
        return route.fulfill({ json: { data: { learning: { lessonCategories: [] } } } })
      }
      if (request?.operationName !== 'LessonDocuments') {
        throw new Error(`Unexpected Learning GraphQL operation: ${request?.operationName}`)
      }
      const variables = request.variables
      await route.fulfill({
        json: {
          data: {
            lessonDocuments: {
              lesson: acceptedLesson,
              locale: locales[variables.language as keyof typeof locales] ?? null,
            },
          },
        },
      })
    })

    await page.goto('/learning/xor-intro')
    await page.getByRole('button', { name: /Next|下一步/ }).click()
    await page.getByRole('button', { name: /Next|下一步/ }).click()
    await expect(page.getByText('operation-failed: Operation execution failed. (mixed)')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled()
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByRole('button', { name: 'XOR', exact: true })).toBeVisible()
  })

  test('keeps navigation available after a bounded execution failure', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the synthetic Lesson fixture')
    const boundedLesson = lesson.replace('steps:\n', 'limits: {inputBytes: 1}\nsteps:\n')
    await page.route('**/query', async (route) => {
      const request = route.request().postDataJSON()
      if (request?.operationName === 'LearningCatalog') {
        return route.fulfill({ json: { data: { learning: { lessonCategories: [] } } } })
      }
      if (request?.operationName !== 'LessonDocuments') {
        throw new Error(`Unexpected Learning GraphQL operation: ${request?.operationName}`)
      }
      const variables = request.variables
      await route.fulfill({
        json: {
          data: {
            lessonDocuments: {
              lesson: boundedLesson,
              locale: locales[variables.language as keyof typeof locales] ?? null,
            },
          },
        },
      })
    })

    await page.goto('/learning/xor-intro')
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByText(/execution\.input-limit/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled()
  })

  test('renders the static profile and contained assets on the Learning route', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the synthetic document profile fixture')
    const fixture = (file: string) =>
      readFileSync(new URL(`../src/document_profile/fixtures/lesson-valid/${file}`, import.meta.url), 'utf8')
    const requests: string[] = []
    await page.route('**/query', (route) => {
      const { operationName, variables } = route.request().postDataJSON()
      if (operationName === 'LessonDocuments') {
        requests.push(variables.language)
        const language = variables.language === 'zh-CN' ? 'zh-CN' : 'en-US'
        return route.fulfill({ json: { data: { lessonDocuments: {
          lesson: fixture('lesson.yaml'), locale: fixture(`locales/${language}.yaml`),
        } } } })
      }
      return route.fulfill({ json: { data: { learning: { lessonCategories: [] } } } })
    })
    await page.route('**/learning-assets/document-profile/diagram.png', (route) => route.fulfill({
      contentType: 'image/png',
      body: readFileSync(new URL('../src/document_profile/fixtures/diagram.png', import.meta.url)),
    }))

    for (const sample of [
      {
        locale: 'en-US', title: 'Document profile', links: ['Lesson diagram', 'diagram reference'],
        images: ['Lesson image', 'Reference image'], callout: 'Compare the examples',
        next: 'Next', nextCallout: 'Review your notes', nextBody: 'Check that your notes include both formulas.',
      },
      {
        locale: 'zh-CN', title: '文档示例', links: ['课程插图', '插图引用'],
        images: ['课程图片', '引用图片'], callout: '比较示例',
        next: '下一步', nextCallout: '检查笔记', nextBody: '确认笔记记下了两个公式。',
      },
    ]) {
      await page.goto(`/learning/document-profile?lng=${sample.locale}`)
      await expect(page.getByRole('heading', { name: sample.title })).toBeVisible()
      const prose = page.locator('[data-markdown-root]')
      await expect(prose.locator('pre code.language-python')).toContainText('print(')
      await expect(prose.getByRole('table')).toBeVisible()
      await expect(prose.locator('[data-markdown-inline-math] .katex')).toBeVisible()
      await expect(prose.locator('.katex-display .katex')).toBeVisible()
      await expect(prose.getByText(/\$x\^2\$/)).toBeVisible()
      for (const name of sample.links) {
        await expect(prose.getByRole('link', { name, exact: true })).toHaveAttribute('href', '/learning-assets/document-profile/diagram.png')
      }
      for (const name of sample.images) {
        const image = prose.getByRole('img', { name, exact: true })
        await expect(image).toHaveAttribute('src', '/learning-assets/document-profile/diagram.png')
        await expect(image).toHaveJSProperty('naturalWidth', 156)
      }
      const button = prose.getByRole('button', { name: sample.callout })
      await expect(button).toHaveAttribute('aria-expanded', 'false')
      await button.press('Enter')
      await expect(button).toHaveAttribute('aria-expanded', 'true')
      await expect(prose.locator('p code')).toHaveText('{% math tex="x^2" /%}')

      await page.getByRole('button', { name: sample.next, exact: true }).click()
      const nextCallout = prose.getByRole('button', { name: sample.nextCallout })
      await expect(nextCallout).toHaveAttribute('aria-expanded', 'false')
      await expect(prose.getByText(sample.nextBody, { exact: true })).toBeHidden()
      await nextCallout.press('Enter')
      await expect(prose.getByText(sample.nextBody, { exact: true })).toBeVisible()
    }
    expect(requests).toContain('en-US')
    expect(requests).toContain('zh-CN')
  })

  for (const theme of ['light', 'dark']) {
    test(`renders shared callout disclosure in Lesson prose in ${theme} theme`, async ({ page }) => {
      test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the synthetic callout fixture')
      const fixture = (file: string) =>
        readFileSync(new URL(`../src/lesson_runtime/fixture/callout-disclosure/${file}`, import.meta.url), 'utf8')
      await page.route('**/query', (route) => {
        const { operationName, variables } = route.request().postDataJSON()
        if (operationName === 'LessonDocuments') {
          const language = variables.language === 'zh-CN' ? 'zh-CN' : 'en-US'
          return route.fulfill({ json: { data: { lessonDocuments: {
            lesson: fixture('lesson.yaml'), locale: fixture(`locales/${language}.yaml`),
          } } } })
        }
        return route.fulfill({ json: { data: { learning: { lessonCategories: [] } } } })
      })
      await page.addInitScript((value) => localStorage.setItem('cryptography-learning-theme', value), theme)
      await page.setViewportSize({ width: 390, height: 844 })

      for (const locale of ['en-US', 'zh-CN'] as const) {
        const source = fixture(`locales/${locale}.yaml`)
        const lessonTitle = parse(source).title
        const titles = [...source.matchAll(/\{%\s*callout\s+title="([^"]+)"/g)].map((match) => match[1])
        expect(titles).toHaveLength(2)
        await page.goto(`/learning/callout-disclosure?lng=${locale}`)
        await expect(page.locator('body')).toHaveClass(theme === 'dark' ? /bp6-dark/ : /^(?!.*bp6-dark)/)
        await expect(page.getByRole('heading', { name: lessonTitle })).toBeVisible()
        const prose = page.locator('[data-markdown-root]')
        await expect(prose.getByRole('button')).toHaveCount(2)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

        for (const scenario of [
          { title: titles[0], leadingIcon: 'info-sign', wrapped: false },
          { title: titles[1], leadingIcon: 'book', wrapped: true },
        ]) {
          const button = prose.getByRole('button', { name: scenario.title, exact: true })
          const callout = button.locator('xpath=ancestor::*[contains(@class, "bp6-callout")][1]')
          await expect(callout.getByRole('button')).toHaveCount(1)
          await expect(button).toHaveAccessibleName(scenario.title)
          await expect(button.locator(`[data-icon="${scenario.leadingIcon}"]`)).toHaveCount(0)
          await expect(button).toHaveAttribute('aria-expanded', 'false')
          await expect(callout.locator('p')).toHaveCount(0)
          await expectLeadingCalloutIcon(callout, scenario.leadingIcon)
          await expectCalloutDisclosure(button, { direction: 'right', wrapped: scenario.wrapped })

          await button.click()
          await expect(button).toHaveAttribute('aria-expanded', 'true')
          await expect(button).toHaveAccessibleName(scenario.title)
          await expect(callout.locator('p')).toHaveCount(1)
          await expect(callout.locator('p')).toBeVisible()
          await expectCalloutDisclosure(button, { direction: 'down', wrapped: scenario.wrapped })
          await button.click()
          await expect(button).toHaveAttribute('aria-expanded', 'false')
          await expect(callout.locator('p')).toHaveCount(0)
          await expectCalloutDisclosure(button, { direction: 'right', wrapped: scenario.wrapped })

          await button.focus()
          await page.keyboard.press('Enter')
          await expect(button).toHaveAttribute('aria-expanded', 'true')
          await expect(callout.locator('p')).toHaveCount(1)
          await expectCalloutDisclosure(button, { direction: 'down', wrapped: scenario.wrapped })
          await page.keyboard.press('Space')
          await expect(button).toHaveAttribute('aria-expanded', 'false')
          await expect(callout.locator('p')).toHaveCount(0)
          await expectCalloutDisclosure(button, { direction: 'right', wrapped: scenario.wrapped })
        }
      }
    })
  }

  test('shows the existing Learning document error for an invalid profile reference', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the synthetic invalid Lesson')
    const fixture = (file: string) =>
      readFileSync(new URL(`../src/document_profile/fixtures/lesson-invalid/${file}`, import.meta.url), 'utf8')
    await page.route('**/query', (route) => route.fulfill({ json: { data: {
      lessonDocuments: { lesson: fixture('lesson.yaml'), locale: fixture('locales/en-US.yaml') },
      learning: { lessonCategories: [] },
    } } }))
    await page.goto('/learning/invalid-profile?lng=en-US')
    await expect(page.getByText(/lesson\.unsafe-markdown.*texts\.examples/)).toBeVisible()
    await expect(page.locator('[data-markdown-root]')).toHaveCount(0)
  })

  test('container handles locale fallback, malformed content, and unknown Lessons', async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'requires the mounted container fixture')
    await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh-CN'))

    await page.goto('/learning/fallback-xor')
    await expect(page.getByRole('heading', { name: 'Fallback XOR' })).toBeVisible()
    await page.screenshot({ path: 'test-results/served-locale-fallback.png', fullPage: true })

    await page.goto('/learning/classical-substitution')
    await expect(page.getByRole('heading', { name: '替换密码' })).toBeVisible()
    await page.getByRole('button', { name: /Next|下一步/ }).click()
    await page.getByRole('button', { name: /Next|下一步/ }).click()
    await expect(page.getByRole('cell', { name: 'QWE BNM!', exact: true })).toBeVisible()
    await page.screenshot({ path: 'test-results/served-classical-substitution.png', fullPage: true })

    await page.goto('/learning/malformed-yaml')
    await expect(page.getByText(/lesson\.yaml-syntax/)).toBeVisible()
    await page.screenshot({ path: 'test-results/served-malformed-recovery.png', fullPage: true })

    await page.goto('/learning/unknown-lesson')
    await expect(page.getByRole('heading', { name: '未找到' })).toBeVisible()
    await page.screenshot({ path: 'test-results/served-unknown-recovery.png', fullPage: true })
  })
})
