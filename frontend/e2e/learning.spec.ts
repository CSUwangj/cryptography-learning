import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

const lesson = readFileSync(new URL('../src/lesson_runtime/fixture/lesson.yaml', import.meta.url), 'utf8')
const locales = {
  'en-US': readFileSync(new URL('../src/lesson_runtime/fixture/locales/en-US.yaml', import.meta.url), 'utf8'),
  'zh-CN': readFileSync(new URL('../src/lesson_runtime/fixture/locales/zh-CN.yaml', import.meta.url), 'utf8'),
}

const dependentLesson = `version: 2
id: dependent-output
default_locale: en-US
inputs: {}
constants:
  original: {type: {family: bits, size: 16}, encoding: hex, value: "0x1200"}
  mask: {type: {family: bits, size: 16}, encoding: hex, value: "0x0034"}
graphs:
  original:
    nodes:
      - {id: original, operation: core.source@1, parameters: {type: {family: bits, size: 16}}}
    outputs: [{node: original, port: value}]
  mix:
    nodes:
      - {id: data, operation: core.source@1, parameters: {type: {family: bits, size: 16}}}
      - {id: mask, operation: core.source@1, parameters: {type: {family: bits, size: 16}}}
      - {id: mixed, operation: core.xor@1, inputs: {left: {node: data, port: value}, right: {node: mask, port: value}}}
    outputs: [{node: mixed, port: value}]
steps:
  - {id: start, prose: start}
  - id: prepare
    prose: prepare
    execute: {graph: original, bindings: {original.value: {constant: original}}}
  - id: calculate
    prose: calculate
    execute: {graph: mix, bindings: {data.value: {step: prepare, output: original.value}, mask.value: {constant: mask}}}
`

const dependentLocales = {
  'en-US': readFileSync(new URL('../src/lesson_runtime/fixture/dependent-output/locales/en-US.yaml', import.meta.url), 'utf8'),
  'zh-CN': readFileSync(new URL('../src/lesson_runtime/fixture/dependent-output/locales/zh-CN.yaml', import.meta.url), 'utf8'),
}

const boundedExecutionLesson = dependentLesson.replace('inputs: {}', 'inputs: {}\nlimits: {inputBytes: 1}')
const boundedCheck = `    check:
      kind: equal
      actual: {step: prepare, output: original.value}
      expected: {input: expected}
      feedback: {match: match, mismatch: mismatch}
`
const boundedCheckLesson = `version: 2
id: dependent-output
default_locale: en-US
limits: {inputBytes: 1}
inputs:
  expected: {type: {family: bits, size: 16}, encoding: hex, default: "0x1200"}
constants:
  original: {type: {family: bits, size: 16}, encoding: hex, value: "0x1200"}
  small: {type: {family: bits, size: 8}, encoding: hex, value: "0x42"}
graphs:
  original:
    nodes: [{id: original, operation: core.source@1, parameters: {type: {family: bits, size: 16}}}]
    outputs: [{node: original, port: value}]
  small:
    nodes: [{id: small, operation: core.source@1, parameters: {type: {family: bits, size: 8}}}]
    outputs: [{node: small, port: value}]
steps:
  - id: prepare
    prose: prepare
    execute: {graph: original, bindings: {original.value: {constant: original}}}
  - id: calculate
    prose: calculate
    execute: {graph: small, bindings: {small.value: {constant: small}}}
${boundedCheck}  - id: verify
    prose: verify
    inputs: [{input: expected, prompt: expected}]
${boundedCheck}`

const pairedCheckLesson = `version: 2
id: dependent-output
default_locale: en-US
inputs: {}
constants:
  data: {type: {family: bits, size: 8}, encoding: hex, value: "0x42"}
graphs:
  source:
    nodes: [{id: value, operation: core.source@1, parameters: {type: {family: bits, size: 8}}}]
    outputs: [{node: value, port: value}]
steps:
  - id: prepare
    execute: {graph: source, bindings: {value.value: {constant: data}}}
  - id: second
    execute: {graph: source, bindings: {value.value: {constant: data}}}
  - {id: start, prose: start}
  - id: verify
    prose: verify
    check:
      kind: equal
      actual: {step: prepare, output: value.value}
      expected: {step: second, output: value.value}
      feedback: {match: match, mismatch: mismatch}
`

async function holdLessonWorker(page: Page) {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(/\/src\/crypto_graph\/worker\.ts\?.*worker_file/, async (route) => {
    started.resolve()
    await release.promise
    await route.continue()
  }, { times: 1 })
  return { started: started.promise, release: release.resolve }
}

const caesarLesson = `version: 2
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
  test('loads catalog and deep link, retains input, and executes the XOR Step', async ({ page, context }) => {
    const progressRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/query') && /completion|progress|practice/i.test(request.postDataJSON()?.query ?? '')) {
        progressRequests.push(request.postDataJSON()?.query ?? '')
      }
    })
    if (!process.env.PLAYWRIGHT_BASE_URL) {
      await context.route('**/query', async (route) => {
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

    const next = page.getByRole('button', { name: 'Next', exact: true })
    await next.focus()
    await page.keyboard.press('Enter')
    const input = page.getByRole('textbox')
    await expect(input).toHaveValue('0x0f0f')
    await expect(next).toBeFocused()
    const worker = process.env.PLAYWRIGHT_BASE_URL ? undefined : await holdLessonWorker(page)
    try {
      await page.keyboard.press('Enter')
      if (worker) {
        await worker.started
        await expect(next).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page).toHaveURL(/\/learning\/xor-intro\?step=calculate$/)
      }
    } finally {
      worker?.release()
    }
    await expect(page.getByText('0x0ff0 (bits<16>)')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Execution trace' })).toContainText('0x0ff0')
    await expect(page).toHaveURL(/\/learning\/xor-intro\?step=calculate$/)
    await expect(page.getByText('Correct output.')).toBeVisible()
    await expect(next).toBeFocused()
    await page.keyboard.press('Enter')
    const choice = page.getByRole('button', { name: 'XOR', exact: true })
    await expect(choice).toBeVisible()
    await choice.click()
    await expect(page.getByText('This graph applies XOR.')).toBeVisible()
    await expect(page).toHaveURL(/\/learning\/xor-intro\?step=identify-operation$/)
    const choiceAddress = page.url()
    const recipient = await context.newPage()
    await recipient.goto(choiceAddress)
    await expect(recipient.getByRole('button', { name: 'XOR', exact: true })).toBeVisible()
    await expect(recipient.getByText(/This graph (applies XOR|does not apply AND)/)).toHaveCount(0)
    await expect(recipient.getByRole('table', { name: 'Graph outputs' })).toHaveCount(0)

    await page.goBack()
    await expect(page.getByText('0x0ff0 (bits<16>)')).toBeVisible()
    await page.goForward()
    await expect(page.getByText('This graph applies XOR.')).toBeVisible()
    await page.getByRole('button', { name: 'Previous' }).press('Enter')
    await page.getByRole('button', { name: 'Previous' }).click()
    await input.fill('0x0000')
    const localeRequest = Promise.withResolvers<void>()
    const releaseLocale = Promise.withResolvers<void>()
    await page.route('**/query', async (route) => {
      const { operationName, variables } = route.request().postDataJSON()
      if (operationName === 'LessonDocuments' && variables.language === 'zh-CN') {
        localeRequest.resolve()
        await releaseLocale.promise
      }
      await route.fallback()
    })
    try {
      await page.getByRole('button', { name: 'Language' }).click()
      await page.getByRole('option', { name: 'Chinese(Simplified)' }).click()
      await localeRequest.promise
      await page.goBack()
      await expect(page).toHaveURL(/step=calculate$/)
      await page.goForward()
      await expect(page).toHaveURL(/step=enter-input$/)
    } finally {
      releaseLocale.resolve()
    }
    await expect(input).toHaveValue('0x0000')
    await expect(page.getByRole('navigation', { name: '课程导航路径' })).toContainText('探索异或')
    await expect(page.getByText('请输入以 0x 开头的四位十六进制数。')).toBeVisible()
    await page.getByRole('button', { name: '下一步' }).click()
    await expect(page.getByText('0x00ff (bits<16>)')).toBeVisible()
    const editedAddress = page.url()
    expect(new URL(editedAddress).search).toBe('?step=calculate')
    await recipient.goto(editedAddress)
    await expect(recipient.getByText('0x0ff0 (bits<16>)')).toBeVisible()
    await recipient.close()
    await page.reload()
    await expect(page.getByText('0x0ff0 (bits<16>)')).toBeVisible()
    await expect(page.getByText('0x00ff (bits<16>)')).toHaveCount(0)

    await page.getByRole('navigation', { name: '课程导航路径' }).getByRole('link').click()
    await page.getByRole('link', { name: '探索异或' }).click()
    await page.getByRole('button', { name: '下一步' }).click()
    await expect(input).toHaveValue('0x0f0f')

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

  test('opens copied Lesson-scoped Steps with their own outputs', async ({ page, context }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses public synthetic documents in production Learning')
    await context.route('**/query', async (route) => {
      const { operationName, variables } = route.request().postDataJSON()
      const locale = variables.language === 'zh-CN' ? 'zh-CN' : 'en-US'
      if (operationName === 'LessonDocuments') {
        if (variables.lessonId === 'unknown-lesson') {
          return route.fulfill({ json: { errors: [{ message: 'Unknown Lesson', extensions: { code: 'lesson not found' } }] } })
        }
        const dependent = variables.lessonId === 'dependent-output'
        return route.fulfill({ json: { data: { lessonDocuments: {
          lesson: dependent ? dependentLesson : lesson,
          locale: dependent ? dependentLocales[locale] : locales[locale],
        } } } })
      }
      return route.fulfill({ json: { data: { learning: { lessonCategories: [{
        id: 'fundamentals', name: [{ lang: 'en-US', text: 'Fundamentals' }],
        lessons: [{ id: 'xor-intro', title: 'Explore XOR' }, { id: 'dependent-output', title: 'Reuse an earlier result' }],
      }] } } } })
    })
    const output = (tab: typeof page) => tab.getByRole('table', { name: /Graph outputs|图输出/ }).getByRole('cell')
    for (const [id, title, localized, value] of [
      ['xor-intro', 'Explore XOR', '探索异或', '0x0ff0 (bits<16>)'],
      ['dependent-output', 'Reuse an earlier result', '复用先前结果', '0x1234 (bits<16>)'],
    ]) {
      await page.goto('/learning?lng=en-US')
      await page.getByRole('link', { name: title, exact: true }).click()
      const next = page.getByRole('button', { name: 'Next', exact: true })
      for (let step = 0; step < 2; step += 1) {
        await expect(next).toBeEnabled()
        await next.press('Enter')
      }
      await expect(output(page)).toHaveText(value)
      const copied = page.url()
      expect(new URL(copied).pathname).toBe(`/learning/${id}`)
      expect(new URL(copied).search).toBe('?step=calculate')

      const recipient = await context.newPage()
      try {
        if (id === 'dependent-output') {
          await recipient.emulateMedia({ colorScheme: 'dark' })
          await recipient.addInitScript(() => {
            const observer = new MutationObserver(() => {
              if (/Start of the guarded example\.|Prepare the first value\./.test(
                document.querySelector('[data-learning-page]')?.textContent ?? '',
              )) performance.mark('earlier-step-mounted')
            })
            observer.observe(document, { childList: true, subtree: true, characterData: true })
          })
          const worker = await holdLessonWorker(recipient)
          try {
            await recipient.goto(copied, { waitUntil: 'domcontentloaded' })
            await worker.started
            await expect(recipient.locator('[data-theme="dark"]')).toBeVisible()
            await expect(recipient.getByLabel('Loading Lesson')).toBeVisible()
            await expect(recipient.getByText('Inspect the combined value.')).toHaveCount(0)
          } finally {
            worker.release()
          }
          await expect(recipient.getByText('Inspect the combined value.')).toBeVisible()
          expect(await recipient.evaluate(() => performance.getEntriesByName('earlier-step-mounted').length)).toBe(0)
        } else {
          await recipient.goto(copied)
        }
        await expect(recipient.getByRole('heading', { name: title })).toBeVisible()
        await expect(output(recipient)).toHaveText(value)
        await expect(recipient.getByText(/lesson\.missing-step-result/)).toHaveCount(0)
        await recipient.reload()
        await expect(output(recipient)).toHaveText(value)
        if (id !== 'dependent-output') continue
        const chinese = new URL(copied)
        chinese.searchParams.set('lng', 'zh-CN')
        await recipient.goto(chinese.href)
        await expect(recipient.getByRole('heading', { name: localized })).toBeVisible()
        await expect(output(recipient)).toHaveText(value)
        await recipient.reload()
        await expect(recipient.getByRole('heading', { name: localized })).toBeVisible()
        await expect(output(recipient)).toHaveText(value)

        await recipient.goto('/learning/dependent-output?lng=zh-CN&step=stale')
        await expect(recipient).toHaveURL(/\/learning\/dependent-output\?lng=zh-CN$/)
        await expect(recipient.getByText('从示例开头开始。')).toBeVisible()
        await recipient.goBack()
        await expect(recipient).toHaveURL(chinese.href)
        await expect(output(recipient)).toHaveText(value)

        await recipient.goto('/learning/unknown-lesson?lng=zh-CN&step=calculate')
        await expect(recipient.getByRole('heading', { name: '未找到' })).toBeVisible()
        await expect(recipient).toHaveURL(/step=calculate$/)
      } finally {
        await recipient.close()
      }
    }
  })

  test('shows the original execution diagnostic when a copied Step needs a failed result', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses a public synthetic Lesson with an authored input limit')
    await page.route('**/query', (route) => {
      const { operationName } = route.request().postDataJSON()
      return route.fulfill({ json: { data: operationName === 'LessonDocuments'
        ? { lessonDocuments: { lesson: boundedExecutionLesson, locale: dependentLocales['en-US'] } }
        : { learning: { lessonCategories: [] } } } })
    })
    await page.goto('/learning/dependent-output?lng=en-US&step=calculate')
    await expect(page.getByText('Inspect the combined value.')).toBeVisible()
    await expect(page.getByText('execution.input-limit: Execution inputs exceed the allowed size. (inputs)')).toBeVisible()
    await expect(page.getByText(/lesson\.missing-step-result|Prepare the first value\./)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled()
  })

  test('keeps independent results and Step navigation when an earlier check input fails', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses public synthetic Steps with an authored input limit')
    await page.route('**/query', (route) => {
      const { operationName } = route.request().postDataJSON()
      return route.fulfill({ json: { data: operationName === 'LessonDocuments'
        ? { lessonDocuments: { lesson: boundedCheckLesson, locale: dependentLocales['en-US'] } }
        : { learning: { lessonCategories: [] } } } })
    })
    const diagnostic = page.getByText('execution.input-limit: Execution inputs exceed the allowed size. (inputs)')
    const noCheckFeedback = page.getByText(/The values (match|differ)\./)
    const output = page.getByRole('table', { name: 'Graph outputs' }).getByRole('cell', { name: '0x42 (bits<8>)', exact: true })
    await page.goto('/learning/dependent-output?lng=en-US')
    await expect(diagnostic).toBeVisible()
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(page).toHaveURL(/step=calculate$/)
    await expect(output).toBeVisible()
    await expect(diagnostic).toBeVisible()
    await expect(noCheckFeedback).toHaveCount(0)
    await page.reload()
    await expect(output).toBeVisible()
    await expect(diagnostic).toBeVisible()
    await expect(noCheckFeedback).toHaveCount(0)

    await page.goto('/learning/dependent-output?lng=en-US&step=verify')
    await expect(diagnostic).toBeVisible()
    await expect(page.getByText('Prepare the first value.')).toHaveCount(0)
    await page.getByRole('textbox', { name: 'Expected value' }).fill('0x1234')
    await expect(diagnostic).toHaveCount(0)
    await page.getByRole('button', { name: 'Check your answer', exact: true }).click()
    await expect(diagnostic).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Reuse an earlier result' })).toBeVisible()
    await expect(page.getByText('Check the earlier result.')).toBeVisible()
    await expect(noCheckFeedback).toHaveCount(0)
    await page.getByRole('button', { name: 'Previous', exact: true }).click()
    await expect(page).toHaveURL(/step=calculate$/)
    await expect(output).toBeVisible()
    await expect(diagnostic).toBeVisible()
  })

  test('waits for both earlier operands before allowing a terminal check', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'holds the real local Worker while entering a public synthetic Step')
    await page.route('**/query', (route) => {
      const { operationName } = route.request().postDataJSON()
      return route.fulfill({ json: { data: operationName === 'LessonDocuments'
        ? { lessonDocuments: { lesson: pairedCheckLesson, locale: dependentLocales['en-US'] } }
        : { learning: { lessonCategories: [] } } } })
    })
    await page.goto('/learning/dependent-output?lng=en-US&step=start')
    await expect(page.getByText('Start of the guarded example.')).toBeVisible()
    const worker = await holdLessonWorker(page)
    const check = page.getByRole('button', { name: 'Check your answer', exact: true })
    const previous = page.getByRole('button', { name: 'Previous', exact: true })
    const feedback = page.getByText('The values match.', { exact: true })
    try {
      await page.getByRole('button', { name: 'Next', exact: true }).click()
      await worker.started
      await expect(page).toHaveURL(/step=verify$/)
      await expect(page.getByText('Check the earlier result.')).toBeVisible()
      await expect(previous).toBeEnabled()
      await expect(check).toBeDisabled()
      await check.click({ force: true, clickCount: 2 })
      await expect(feedback).toHaveCount(0)
    } finally {
      worker.release()
    }
    await expect(feedback).toBeVisible()
    await expect(check).toHaveCount(0)
    await expect(previous).toBeEnabled()
    await expect(page.getByText(/lesson\.(execution-cancelled|missing-step-result)/)).toHaveCount(0)
  })

  test('reopens the registered Learning demo at its paired comparison and overlay', async ({ page, context }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the unmocked Learning demo catalog and Worker')
    const title = 'AES-128 密钥变化与加密叠加'
    await page.goto(new URL('/learning?lang=zh-CN', process.env.PLAYWRIGHT_DEMO_BASE_URL).href)
    await page.getByRole('link', { name: title, exact: true }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    const lessonOnly = new URL(page.url())
    lessonOnly.searchParams.set('lang', 'zh-CN')
    await page.goto(lessonOnly.href)
    const next = page.getByRole('button', { name: '下一步', exact: true })
    await next.click()
    await next.click()
    const cipherRow = (tab: typeof page) => tab.getByRole('table', { name: '比较摘要', exact: true })
      .locator('[data-row-id="add-round-key-10.value"]').getByRole('cell')
    const pair = ['0x69c4e0d86a7b0430d8cdb78070b4c55a', '0xae175e68d1e005092e0bf7a4d354c485']
    await expect(cipherRow(page).first()).toHaveText(pair[0])
    await expect(cipherRow(page).nth(1)).toHaveText(pair[1])
    const copied = page.url()
    expect(new URL(copied).search).toBe('?lang=zh-CN&step=compare-cipher')
    const recipient = await context.newPage()
    await recipient.addInitScript(() => localStorage.setItem('i18nextLng', 'en-US'))
    await recipient.goto(copied)
    await expect(recipient.getByRole('heading', { name: title })).toBeVisible()
    await expect(cipherRow(recipient).first()).toHaveText(pair[0])
    await expect(cipherRow(recipient).nth(1)).toHaveText(pair[1])
    await recipient.getByRole('toolbar').getByRole('button', { name: '显示密钥编排', exact: true }).click()
    await expect(recipient.locator('[data-lane-row^="schedule:round-key-"]')).toHaveCount(11)
    await expect(recipient.getByRole('textbox', { name: '原始密钥' })).toHaveCount(0)
    await recipient.close()
  })

  test('rejects explicit v1 Lesson documents with retirement guidance and no execution', async ({ page }) => {
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'uses the synthetic Lesson fixture')
    let executionRequests = 0
    page.on('request', (request) => {
      if (request.url().includes('/src/crypto_graph/worker.ts')) executionRequests += 1
    })
    await page.route('**/query', async (route) => {
      const request = route.request().postDataJSON()
      if (request?.operationName === 'LearningCatalog') {
        return route.fulfill({ json: { data: { learning: { lessonCategories: [] } } } })
      }
      if (request?.operationName !== 'LessonDocuments') {
        throw new Error(`Unexpected Learning GraphQL operation: ${request?.operationName}`)
      }
      await route.fulfill({
        json: {
          data: {
            lessonDocuments: {
              lesson: lesson.replace(/^version: 2\n/, 'version: 1\n'),
              locale: locales['en-US'],
            },
          },
        },
      })
    })

    await page.goto('/learning/xor-intro')
    const row = page.getByText(/lesson\.unsupported-version:/)
    await expect(row).toContainText('Lesson schema v1 has retired. See docs/MIGRATION-v2.md to migrate to version 2.')
    await expect(page.getByRole('table', { name: 'Graph outputs' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: /Execution trace|执行轨迹/ })).toHaveCount(0)
    expect(executionRequests).toBe(0)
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
    const next = page.getByRole('button', { name: /Next|下一步/ })
    await next.click()
    await expect(page).toHaveURL(/\/learning\/classical-substitution\?step=execute$/)
    await expect(next).toBeDisabled()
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
