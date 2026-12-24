import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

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
