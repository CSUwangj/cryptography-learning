import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { build, preview } from 'vite'

const courseRoot = '/resources/course-pages/'
const catalogPath = `${courseRoot}catalog.json`
const graphTypes: Record<string, string> = {
  labCategories: 'LabCategory', labs: 'Lab', name: 'Translation', resources: 'ResourceWithTranslation',
  wsEndpoints: 'Endpoint', tcpEndpoints: 'Endpoint',
}
const practice: unknown = JSON.parse(
  readFileSync(new URL('../../baseline/fixtures/graphql/practice.json', import.meta.url), 'utf8'),
  (key, value: unknown) => key === 'practice' && typeof value === 'object'
    ? { ...value, __typename: 'Practice' }
    : graphTypes[key] && Array.isArray(value)
      ? value.map((item) => ({ ...item, __typename: graphTypes[key] }))
      : value,
)
const coursePath = (id: string, category = 'classical') => `/practice/${category}/pages/${id}`
const registration = (id: string, en: string, zh: string, module = `test/${id}.js`, category = 'classical') =>
  ({ id, category, titles: { 'en-US': en, 'zh-CN': zh }, module })
const notes = registration('affine', 'Zebra notes', '斑马笔记')
const second = registration('apple', 'Apple notes', '苹果笔记')
const modulePath = (registration: { module: string }) => courseRoot + registration.module
const graphqlResponse = (operation: string) => {
  switch (operation) {
  case 'Practices': return practice
  case 'Lab': return { data: { lab: {
    __typename: 'LabInstance', lang: 'en-US', name: 'Synthetic Lab',
    content: '# Synthetic Lab', wsEndpoints: [], tcpEndpoints: [],
  } } }
  case 'CompletionBoard': return { data: { completionBoard: { courseRunId: 'test-run', students: [] } } }
  case 'LearningCatalog': return { data: { learning: { lessonCategories: [] } } }
  default: throw new Error(`Unexpected GraphQL operation: ${operation}`)
  }
}
const mockGraphQL = (page: Page, practices = practice) => page.route(url => url.pathname === '/query', (route) => {
  const { operationName } = route.request().postDataJSON()
  return route.fulfill({ json: operationName === 'Practices' ? practices : graphqlResponse(operationName) })
})
const mockCatalog = (page: Page, catalog: unknown) => page.route(`**${catalogPath}`, (route) =>
  route.fulfill({ json: catalog }))
const changeLanguage = async (page: Page, from: string, to: string) => {
  await page.getByRole('button', { name: from, exact: true }).click()
  await page.getByRole('option', { name: new RegExp(to) }).click()
}

const events = (page: Page) => page.evaluate(() => JSON.parse(document.documentElement.dataset.courseEvents ?? '[]') as string[])
const trackCourseEvents = (page: Page) => page.addInitScript(() => {
  const events: string[] = []
  window.addEventListener('course-test-event', (event) => {
    const detail = (event as CustomEvent<string>).detail
    events.push(detail)
    document.documentElement.dataset.courseEvents = JSON.stringify(events)
    if (detail.startsWith('destroy:')) {
      const exits = JSON.parse(sessionStorage.getItem('course-exits') ?? '[]') as string[]
      exits.push(detail)
      sessionStorage.setItem('course-exits', JSON.stringify(exits))
    }
  })
})
const emit = `const emit = (value) => window.dispatchEvent(new CustomEvent('course-test-event', { detail: value }));`
const syntheticModule = (id: string) => `
  ${emit}
  emit('evaluated:${id}');
  export function render({ root, prefs }) {
    emit('render:${id}:' + prefs.language + ':' + prefs.theme);
    const section = document.createElement('section');
    section.lang = 'zh-CN';
    section.innerHTML = '<p>笔记内容</p><label>Note <input></label><label>Colour <select><option value="blue">Blue</option><option value="green">Green</option></select></label><output></output>';
    root.append(section);
    const style = document.createElement('style');
    style.dataset.courseTestStyle = '${id}';
    document.head.append(style);
    const ping = () => emit('listener:${id}');
    window.addEventListener('course-test-ping', ping);
    const timer = setInterval(() => emit('timer:${id}'), 1000);
    const update = (next) => {
      section.querySelector('output').textContent = next.language + ':' + next.theme;
    };
    update(prefs);
    return { update, destroy() {
      emit('destroy:${id}');
      clearInterval(timer);
      window.removeEventListener('course-test-ping', ping);
      style.remove();
      section.remove();
    } };
  };
`
const script = (body: string) => ({ contentType: 'text/javascript', body })

test('keeps a native course instance across shell preference changes', async ({ page }) => {
  await mockGraphQL(page)
  await mockCatalog(page, [notes, second])
  await trackCourseEvents(page)
  await page.clock.install()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.route(url => url.pathname === modulePath(second), route => route.fulfill(script(syntheticModule('second'))))
  let importStarted = false
  const releaseImport = Promise.withResolvers<void>()
  await page.route(url => url.pathname === modulePath(notes), async (route) => {
    importStarted = true
    await releaseImport.promise
    await route.fulfill(script(syntheticModule('notes')))
  })
  try {
    await page.goto(`${coursePath(notes.id)}?lng=en-US`)
    await expect(page.getByRole('status')).toHaveText('Loading page…')
    await expect.poll(() => importStarted).toBe(true)
    await changeLanguage(page, 'Language', 'zh-CN')
    await page.getByRole('button', { name: '夜间模式', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('正在加载页面…')
    await expect(page.getByRole('status').getByRole('progressbar')).toHaveCount(0)
  } finally {
    releaseImport.resolve()
  }
  const note = page.getByRole('textbox', { name: 'Note' })
  const colour = page.getByRole('combobox', { name: 'Colour' })
  await expect(page.locator('output')).toHaveText('zh-CN:dark')
  await expect(page).toHaveTitle('实践 > 古典密码学 > 斑马笔记')
  expect(await events(page)).toContain('render:notes:zh-CN:dark')
  await note.fill('Keep this draft')
  await colour.selectOption('green')
  await changeLanguage(page, '语言', 'en-US')
  await page.getByRole('button', { name: 'Light', exact: true }).click()
  await expect(page).toHaveTitle('Practice > Classical > Zebra notes')
  await expect(page.locator('output')).toHaveText('en-US:light')
  await expect(note).toHaveValue('Keep this draft')
  await expect(colour).toHaveValue('green')
  await expect(page.locator('section').filter({ has: note })).toHaveAttribute('lang', 'zh-CN')
  expect((await events(page)).filter(event => event.startsWith('render:'))).toEqual(['render:notes:zh-CN:dark'])

  await page.evaluate(() => window.dispatchEvent(new Event('course-test-ping')))
  await page.clock.runFor(1100)
  expect(await events(page)).toEqual(expect.arrayContaining(['listener:notes', 'timer:notes']))
  await chooseCourse(page, second.titles['en-US'])
  await expect(page.getByRole('heading', { name: 'Apple notes' })).toBeVisible()
  await expect(note).toHaveValue('')
  await expect(colour).toHaveValue('blue')
  await expect(page.locator('[data-course-test-style="notes"]')).toHaveCount(0)
  const oldEffects = (await events(page)).filter(event => event.endsWith(':notes'))
  expect(oldEffects.filter(event => event === 'destroy:notes')).toHaveLength(1)
  await page.evaluate(() => window.dispatchEvent(new Event('course-test-ping')))
  await page.clock.runFor(1100)
  expect((await events(page)).filter(event => event.endsWith(':notes'))).toEqual(oldEffects)

  await note.fill('A separate draft')
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Zebra notes' })).toBeVisible()
  await expect(note).toHaveValue('')
  await expect(colour).toHaveValue('blue')
  await note.fill('Back draft')
  await page.goForward()
  await expect(page.getByRole('heading', { name: 'Apple notes' })).toBeVisible()
  await expect(note).toHaveValue('')
  await page.goBack()
  await expect(note).toHaveValue('')
  expect((await events(page)).filter(event => event.startsWith('destroy:'))).toEqual([
    'destroy:notes', 'destroy:second', 'destroy:notes', 'destroy:second',
  ])
  expect((await events(page)).filter(event => event === 'evaluated:notes')).toHaveLength(1)
  await note.fill('Refresh draft')
  await colour.selectOption('green')
  await page.reload()
  await expect(note).toHaveValue('')
  await expect(colour).toHaveValue('blue')
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('course-exits') ?? '[]'))).toEqual([
    'destroy:notes', 'destroy:second', 'destroy:notes', 'destroy:second', 'destroy:notes',
  ])
})

test('clears host-owned content on persisted document restoration', async ({ page }) => {
  await mockGraphQL(page)
  await mockCatalog(page, [notes])
  await trackCourseEvents(page)
  await page.clock.install()
  await page.route(url => url.pathname === modulePath(notes), route => route.fulfill(script(`
    ${emit}
    let mounts = 0;
    export function render({ root }) {
      const instance = ++mounts;
      emit('root:' + instance + ':' + root.childNodes.length);
      const note = document.createElement('input');
      note.setAttribute('aria-label', 'Retained root note');
      root.append(note);
      const ping = () => emit('listener:' + instance);
      window.addEventListener('course-test-ping', ping);
      const timer = setInterval(() => emit('timer:' + instance), 1000);
      return { update() {}, destroy() {
        clearInterval(timer);
        window.removeEventListener('course-test-ping', ping);
        emit('destroy:' + instance);
      } };
    }
  `)))
  await page.goto(`${coursePath(notes.id)}?lng=en-US`)
  const note = page.getByRole('textbox', { name: 'Retained root note' })
  await note.fill('Old document draft')
  await page.evaluate(() => window.dispatchEvent(new Event('course-test-ping')))
  await page.clock.runFor(1100)
  expect(await events(page)).toEqual(expect.arrayContaining(['root:1:0', 'listener:1', 'timer:1']))

  // Playwright disables native BFCache; exercise the real host with its public page transition events.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await expect(note).toHaveCount(0)
  const beforeRestore = await events(page)
  expect(beforeRestore.filter(event => event === 'destroy:1')).toHaveLength(1)
  await page.evaluate(() => window.dispatchEvent(new Event('course-test-ping')))
  await page.clock.runFor(1100)
  expect(await events(page)).toEqual(beforeRestore)

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await expect.poll(() => events(page)).toContain('root:2:0')
  await expect(note).toHaveCount(1)
  await expect(note).toHaveValue('')
  await page.evaluate(() => window.dispatchEvent(new Event('course-test-ping')))
  await page.clock.runFor(1100)
  const afterRestore = (await events(page)).slice(beforeRestore.length)
  expect(afterRestore).toEqual(expect.arrayContaining(['listener:2', 'timer:2']))
  expect(afterRestore.filter(event => event.endsWith(':1'))).toEqual([])
})

const practiceTrigger = (page: Page) => page.locator('[data-practice-navigation] button')
const practiceDialog = (page: Page) => page.getByRole('dialog', { name: /^(Practice Navigation|实践导航)$/ })

async function chooseCourse(page: Page, title: string) {
  await practiceTrigger(page).click()
  const nav = practiceDialog(page)
  const category = nav.getByRole('button', { name: 'Classical', exact: true })
  await category.click()
  await nav.getByRole('button', { name: title, exact: true }).click()
  await expect(nav).toBeHidden()
}

for (const labels of [
  {
    locale: 'en-US', width: 1280, theme: 'light', practice: 'Practice', category: 'Classical',
    labs: ['Affine Cipher', '凯撒加密'], pages: ['Zebra notes', 'Apple notes'],
    mixed: 'Practice items', completion: 'Completion Records', learning: 'Learning',
  },
  {
    locale: 'zh-CN', width: 320, theme: 'dark', practice: '实践', category: '古典密码学',
    labs: ['仿射加密', '凯撒加密'], pages: ['斑马笔记', '苹果笔记'],
    mixed: '实践内容', completion: '完成记录', learning: '学习',
  },
] as const) {
  test(`opens an ordered course page by keyboard and cold link in ${labels.locale}`, async ({ page }) => {
    const requests: string[] = []
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith(courseRoot) && pathname !== catalogPath) requests.push(pathname)
    })
    await page.setViewportSize({ width: labels.width, height: 850 })
    await page.emulateMedia({ colorScheme: labels.theme, reducedMotion: 'reduce' })
    await mockGraphQL(page)
    await mockCatalog(page, [notes, second])
    await page.route(url => url.pathname === modulePath(notes), route => route.fulfill(script(syntheticModule('notes'))))
    await page.goto(`/practice?lng=${labels.locale}`)
    const trigger = practiceTrigger(page)
    const nav = practiceDialog(page)
    await trigger.focus()
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(nav).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(nav).toBeHidden()
    await expect(trigger).toBeFocused()

    await trigger.press('Enter')
    await nav.getByRole('button', { name: labels.category, exact: true }).press('Enter')
    await expect(nav.getByRole('heading', { name: labels.mixed, exact: true })).toBeVisible()
    const itemNames = [...labels.labs, ...labels.pages]
    await expect(nav.getByRole('button', { name: new RegExp(`^(${itemNames.join('|')})$`) })).toHaveText(itemNames)
    const box = await nav.boundingBox()
    if (!box) throw new Error('Practice Navigation is not visible')
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(labels.width + 1)
    expect(requests).toEqual([])
    await nav.getByRole('button', { name: labels.pages[0], exact: true }).press('Enter')
    await expect(page).toHaveURL(coursePath(notes.id))
    const title = [labels.practice, labels.category, labels.pages[0]].join(' > ')
    await expect(page).toHaveTitle(title)
    await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: labels.practice, exact: true })).toContainText(labels.category)
    await expect(page.locator('[aria-current="page"]')).toHaveText(labels.pages[0])
    await expect(trigger).toHaveAccessibleName(title)
    await expect(page.locator(`[data-theme="${labels.theme}"]`).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(labels.width + 1)

    await page.goto(`${coursePath(notes.id)}?lng=${labels.locale}`)
    await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
    await expect(page).toHaveTitle(title)
    await trigger.click()
    await expect(nav.getByRole('button', { name: labels.category, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(nav.getByRole('button', { name: labels.pages[0], exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(nav.getByRole('button', { name: labels.labs[0], exact: true })).toHaveAttribute('aria-pressed', 'false')
    await nav.getByRole('button', { name: labels.labs[0], exact: true }).click()
    await expect(page).toHaveURL('/practice/classical/affine')
    await expect(page.getByRole('heading', { name: 'Synthetic Lab' })).toBeVisible()
    await expect(page.getByRole('button', { name: labels.learning, exact: true })).toBeVisible()
    await trigger.click()
    await nav.getByRole('button', { name: labels.completion, exact: true }).click()
    await expect(page).toHaveURL('/completion')
    await expect(page.getByRole('heading', { name: labels.completion, exact: true })).toBeVisible()
    expect(requests).toEqual([modulePath(notes), modulePath(notes)])
  })
}

test('opens distinct category IDs containing percent and hash from the menu and cold URLs', async ({ page }) => {
  const cases = [
    { id: 'week#2', category: 'Hash week', segment: '~7765656b2332', course: registration('hash-notes', 'Hash notes', '井号笔记', undefined, 'week#2') },
    { id: 'week%232', category: 'Percent week', segment: '~7765656b25323332', course: registration('percent-notes', 'Percent notes', '百分号笔记', undefined, 'week%232') },
  ]
  const labCategories = cases.map(({ id, category, course }) => ({
    __typename: 'LabCategory', id,
    name: [{ __typename: 'Translation', lang: 'en-US', text: category }],
    labs: [{
      __typename: 'Lab', id: `lab-${course.id}`,
      resources: [{ __typename: 'ResourceWithTranslation', lang: 'en-US', name: `${category} Lab` }],
      wsEndpoints: [], tcpEndpoints: [],
    }],
  }))
  await mockGraphQL(page, { data: { practice: { __typename: 'Practice', labCategories } } })
  await mockCatalog(page, cases.map(({ course }) => course))
  for (const { course } of cases) {
    await page.route(url => url.pathname === modulePath(course), route => route.fulfill(script(syntheticModule(course.id))))
  }
  await page.goto('/practice?lng=en-US')
  for (const { category, segment, course } of cases) {
    const title = course.titles['en-US']
    const path = coursePath(course.id, segment)
    const trigger = practiceTrigger(page)
    const nav = practiceDialog(page)
    await trigger.click()
    await nav.getByRole('button', { name: category, exact: true }).click()
    await expect(nav.getByRole('button', { name: `${category} Lab`, exact: true })).toBeVisible()
    await nav.getByRole('button', { name: title, exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
    await expect(page).toHaveURL(path)
    await expect(page).toHaveTitle(`Practice > ${category} > ${title}`)

    await page.goto(path)
    await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
    await expect(page).toHaveTitle(`Practice > ${category} > ${title}`)
    await trigger.click()
    await expect(nav.getByRole('button', { name: category, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(nav.getByRole('button', { name: title, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
  }
  await page.goto(coursePath(cases[0].course.id, cases[1].segment))
  await expect(page.getByRole('status')).toHaveText('This page is not available here.')
})

const badRows = [
  null,
  'not a registration',
  { ...registration('missing-title', 'Missing title', '缺少标题'), titles: { 'en-US': 'Missing title' } },
  registration('blank-title', 'Blank title', '    '),
  registration('unknown-category', 'Unknown category', '未知分类', 'bad/unknown.js', 'unlisted'),
  registration('duplicate', 'Duplicate first', '重复一', 'bad/first.js'),
  registration('duplicate', 'Duplicate second', '重复二', 'bad/second.js'),
  registration('partial-duplicate', 'Duplicate with malformed row', '无效的重复项', 'bad/partial.js'),
  { id: 'partial-duplicate' },
  registration('remote', 'Other origin', '其他来源', 'https://course-bypass.invalid/course-bypass.js'),
  registration('outside', 'Outside directory', '目录之外', '/course-bypass.js'),
  registration('traversal', 'Traversal', '路径跳转', 'test/../../course-bypass.js'),
  registration('encoded', 'Encoded traversal', '编码后的跳转', 'test/%2e%2e/example.js'),
  registration('query', 'Module query', '模块查询参数', 'test/affine.js?fault=1'),
]

test('resolves only approved registrations after Practice confirms placement', async ({ page }) => {
  const unblockPractice = Promise.withResolvers<void>()
  await page.route(url => url.pathname === '/query', async (route) => {
    await unblockPractice.promise
    await route.fulfill({ json: graphqlResponse(route.request().postDataJSON().operationName) })
  })
  await mockCatalog(page, [notes, ...badRows, second])
  await page.route(url => url.pathname === modulePath(notes), route => route.fulfill(script(syntheticModule('notes'))))
  await page.route(url => url.hostname === 'course-bypass.invalid' || url.pathname === '/course-bypass.js', route => route.abort())
  const requested: string[] = []
  page.on('request', (request) => requested.push(request.url()))
  const sensitiveRequests = () => requested.filter(url => {
    const { pathname, hostname } = new URL(url)
    return (pathname.startsWith(courseRoot) && pathname !== catalogPath) || pathname.includes('course-bypass') || hostname === 'course-bypass.invalid'
  })

  try {
    const override = new URLSearchParams({
      lng: 'en-US', catalog: '/course-bypass.json', module: '/course-bypass.js',
      origin: 'https://course-bypass.invalid', fault: 'throw',
    })
    const catalog = page.waitForResponse(response => new URL(response.url()).pathname === catalogPath, { timeout: 5000 })
    await page.goto(`${coursePath(notes.id)}?${override}`)
    await catalog
    await expect(page.getByRole('status')).toHaveText('Loading page…')
    expect(sensitiveRequests()).toEqual([])
  } finally {
    unblockPractice.resolve()
  }
  await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
  expect(sensitiveRequests().map(url => new URL(url).pathname)).toEqual([modulePath(notes)])
  expect(sensitiveRequests()[0]).not.toMatch(/[?&](catalog|origin|module|fault)=/)
  await practiceTrigger(page).click()
  await expect(practiceDialog(page).getByRole('button')).toHaveText([
    'Classical', 'Modern', 'Completion Records', 'Affine Cipher', '凯撒加密', 'Zebra notes', 'Apple notes',
  ])
  for (const [id, category] of [
    ['missing-title'], ['blank-title'], ['unknown-category', 'unlisted'], ['duplicate'], ['partial-duplicate'],
    ['remote'], ['outside'], ['traversal'], ['encoded'], ['query'], ['not-registered'], [notes.id, 'modern'],
  ]) {
    await page.goto(coursePath(id, category))
    await expect(page.getByRole('status')).toHaveText('This page is not available here.')
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
  }
  expect(sensitiveRequests().map(url => new URL(url).pathname)).toEqual([modulePath(notes)])
})

test('localizes course load failures and recovers on manual Retry', async ({ page }) => {
  await mockGraphQL(page)
  let catalog: { status?: number, body?: string, json?: unknown } = { status: 404 }
  await page.route(url => url.pathname === catalogPath, route => route.fulfill(catalog))
  const target = registration('fault', 'Failure example', '错误示例')
  let entry: { status?: number, body?: string, contentType?: string } = { status: 404 }
  const entryRequests: string[] = []
  await page.route(url => url.pathname === modulePath(target), (route) => {
    entryRequests.push(route.request().url())
    return route.fulfill(entry)
  })
  await page.route(url => url.pathname === `${courseRoot}test/missing.js`, route => route.fulfill({ status: 404 }))
  const link = `${coursePath(target.id)}?lng=zh-CN`
  const error = page.getByRole('alert')
  const retry = page.getByRole('button', { name: '重试', exact: true })
  for (const failure of [catalog, { status: 500 }, { body: '{broken JSON' }, { json: { pages: [] } }]) {
    catalog = failure
    await page.goto(link)
    await expect(error).toContainText('无法加载此页面。')
    await expect(retry).toBeEnabled()
  }
  expect(entryRequests).toEqual([])
  await practiceTrigger(page).click()
  await expect(practiceDialog(page).getByRole('button', { name: '完成记录' })).toBeEnabled()
  await page.keyboard.press('Escape')

  catalog = { json: [target] }
  for (const failure of [
    script("import './missing.js'; export function render() {}"),
    script('export const render = 3;'),
    script('export function render({ root }) { root.textContent = "Partial startup"; return { update() {} }; }'),
    script('export async function render() { return { update() {}, destroy() {} }; }'),
    script('export function render({ root }) { root.textContent = "Partial startup"; throw new Error("startup"); }'),
    { status: 404 },
  ]) {
    entry = failure
    const before = entryRequests.length
    await page.goto(link)
    await expect(error).toContainText('无法加载此页面。')
    await expect(page.getByText('Partial startup')).toHaveCount(0)
    await expect(retry).toBeEnabled()
    expect(entryRequests).toHaveLength(before + 1)
  }
  entry = script(syntheticModule('restored'))
  await retry.click()
  await expect(page).toHaveURL(link)
  await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
  await expect(page).toHaveTitle('实践 > 古典密码学 > 错误示例')
  await expect(error).toHaveCount(0)
  expect(entryRequests).toHaveLength(7)
})

for (const outcome of ['success', 'failure'] as const) {
  test(`ignores a late import ${outcome} after leaving the page`, async ({ page }) => {
    await mockGraphQL(page)
    await mockCatalog(page, [notes, second])
    await trackCourseEvents(page)
    const release = Promise.withResolvers<void>()
    let requested = false
    await page.route(url => url.pathname === modulePath(notes), async (route) => {
      requested = true
      await release.promise
      await route.fulfill(script(outcome === 'success'
        ? syntheticModule('late')
        : `${emit} emit('evaluated:late'); throw new Error('late failure');`))
    })
    await page.route(url => url.pathname === modulePath(second), route => route.fulfill(script(syntheticModule('second'))))
    try {
      await page.goto(`${coursePath(notes.id)}?lng=en-US`)
      await expect.poll(() => requested).toBe(true)
      await chooseCourse(page, 'Apple notes')
      await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
    } finally {
      release.resolve()
    }
    await expect.poll(() => events(page)).toContain('evaluated:late')
    await expect(page.getByRole('heading', { name: 'Apple notes' })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect((await events(page)).filter(event => event.startsWith('render:')))
      .toEqual([expect.stringMatching(/^render:second:/)])
  })
}

function builtFiles(dir: string) {
  const hash = createHash('sha256')
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(dir, join(entry.parentPath, entry.name))).sort()
  const forbidden = ['notes-v1/entry.js', 'data-example-course-notes', 'Sample editor', 'A note about colour', 'The sample starts with a blue notebook.']
  for (const path of paths) {
    const contents = readFileSync(join(dir, path))
    expect(path).not.toContain('course-pages/')
    for (const value of forbidden) expect(contents.includes(value), `${path} must not bundle ${value}`).toBe(false)
    hash.update(`${path}\0${contents.length}\0`).update(contents)
  }
  return { paths, sha256: hash.digest('hex') }
}

test('refreshes independently published notes with normal caching and one unchanged Public build', async ({ page, browserName }, testInfo) => {
  const guide = readFileSync(new URL('../../docs/course-pages.md', import.meta.url), 'utf8')
  const documented = new Map([...guide.matchAll(/^### `([^`]+)`\n\n```\w+\n([\s\S]*?)\n```$/gm)]
    .map(([, path, body]) => [courseRoot + path, body]))
  const entryA = documented.get(`${courseRoot}notes-v1/entry.js`)
  const catalogA = documented.get(catalogPath)
  expect(entryA && catalogA).toBeTruthy()
  if (!entryA || !catalogA) throw new Error('Missing module or catalog in the publication guide')
  const movable = registration('movable', 'Moving notes', '移动笔记', 'notes-v2/moved.js', 'modern')
  const added = registration('added', 'Added notes', '新增笔记', 'notes-v2/added.js')
  const retained = registration('sample-notes', 'Updated notes', '新版笔记', 'notes-v2/entry.js')
  const link = coursePath(retained.id)
  documented.set(catalogPath, JSON.stringify([...JSON.parse(catalogA), { ...movable, category: 'classical', module: 'notes-v1/entry.js' }]))
  const updated = new Map([
    [catalogPath, JSON.stringify([retained, added, movable])],
    [modulePath(retained), entryA.replace('Sample editor', 'Revised editor')],
    [`${courseRoot}notes-v2/labels.js`, 'export const sampleLabel = "A revised note about colour"'],
    [`${courseRoot}notes-v2/sample.txt`, 'The replacement has a green notebook.'],
    [modulePath(movable), 'export function render({ root }) { root.textContent = "Notes at the new location"; return { update() {}, destroy() { root.replaceChildren() } } }'],
    [modulePath(added), entryA],
  ])

  const dir = await mkdtemp(join(tmpdir(), 'public-course-build-'))
  const configFile = fileURLToPath(new URL('../vite.config.mts', import.meta.url))
  type StaticHit = { path: string, status: number, cacheControl?: string, ifNoneMatch?: string }
  const serverHits: StaticHit[] = []
  const browserRequests: string[] = []
  let files = new Map<string, string>()
  let server: Awaited<ReturnType<typeof preview>> | undefined
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith(courseRoot)) browserRequests.push(pathname)
  })
  try {
    await build({ configFile, mode: 'production', logLevel: 'warn', build: { outDir: dir, emptyOutDir: true } })
    const before = builtFiles(dir)
    server = await preview({
      configFile, mode: 'production', logLevel: 'warn', build: { outDir: dir },
      preview: { host: '127.0.0.1', port: 0, strictPort: true },
      plugins: [{
        name: 'public-course-check-fixture',
        configurePreviewServer({ middlewares }) {
          middlewares.use((req, res, next) => {
            const path = new URL(req.url ?? '/', 'http://localhost').pathname
            if (path === '/query') {
              const chunks: Buffer[] = []
              req.on('data', chunk => chunks.push(chunk))
              req.on('end', () => {
                try {
                  const request = JSON.parse(Buffer.concat(chunks).toString())
                  res.setHeader('Content-Type', 'application/json')
                  res.end(JSON.stringify(graphqlResponse(request.operationName)))
                } catch (error) {
                  res.statusCode = 500
                  res.end(String(error))
                }
              })
              return
            }
            if (!path.startsWith(courseRoot)) return next()
            const body = files.get(path)
            const cacheControl = path === catalogPath ? 'no-cache' : 'public, max-age=3600, immutable'
            const ifNoneMatch = req.headers['if-none-match']
            if (body === undefined) {
              res.statusCode = 404
              serverHits.push({ path, status: 404 })
              res.end()
              return
            }
            res.setHeader('Cache-Control', cacheControl)
            res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path === catalogPath ? 'application/json' : 'text/plain')
            if (path === catalogPath) {
              const etag = `"${createHash('sha256').update(body).digest('hex')}"`
              res.setHeader('ETag', etag)
              if (etag === ifNoneMatch) res.statusCode = 304
            }
            serverHits.push({ path, status: res.statusCode, cacheControl, ifNoneMatch })
            res.end(body)
          })
        },
      }],
    })
    const address = server.httpServer.address()
    if (!address || typeof address === 'string') throw new Error('Local production preview address unavailable')
    const origin = `http://127.0.0.1:${address.port}`
    await page.emulateMedia({ colorScheme: 'light' })
    const openPractice = async (status: number) => {
      const received = page.waitForResponse(response => new URL(response.url()).pathname === catalogPath, { timeout: 5000 })
      await practiceTrigger(page).click()
      await practiceDialog(page).getByRole('button', { name: 'Classical', exact: true }).click()
      expect((await received).status()).toBe(status)
      await expect(practiceDialog(page).getByRole('button')).toHaveText([
        'Classical', 'Modern', 'Completion Records', 'Affine Cipher', '凯撒加密',
      ])
      await expect(practiceDialog(page).getByRole('heading', { name: 'Labs', exact: true })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
    await page.goto(`${origin}/practice?lng=en-US`)
    await openPractice(404)
    files = new Map([[catalogPath, '[]']])
    await page.reload()
    await openPractice(200)
    expect(browserRequests).toEqual([catalogPath, catalogPath])

    files = documented
    await page.reload()
    await chooseCourse(page, 'Sample notes')
    const note = page.getByRole('textbox', { name: 'Note' })
    const colour = page.getByRole('combobox', { name: 'Colour' })
    const entry = page.locator('[data-entry]')
    const dependency = page.locator('[data-dependency]')
    const sample = page.locator('[data-sample]')
    await expect(page).toHaveURL(`${origin}${link}`)
    await expect(page).toHaveTitle('Practice > Classical > Sample notes')
    await expect(entry).toHaveText('Sample editor')
    await expect(dependency).toHaveText('A note about colour')
    await expect(sample).toHaveText('The sample starts with a blue notebook.')
    await practiceTrigger(page).click()
    await expect(practiceDialog(page).getByRole('button', { name: 'Moving notes', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    const assetA = `${courseRoot}notes-v1/sample.txt`
    const cacheWitness = await page.evaluate(async path => {
      const body = await (await fetch(path)).text()
      const entries = performance.getEntriesByName(new URL(path, location.origin).href) as PerformanceResourceTiming[]
      return { body, transferSize: entries.at(-1)?.transferSize }
    }, assetA)
    expect(cacheWitness.body).toBe('The sample starts with a blue notebook.')
    const assetHits = serverHits.filter(hit => hit.path === assetA)
    expect(assetHits.every(hit => hit.cacheControl === 'public, max-age=3600, immutable')).toBe(true)
    // Playwright WebKit refetches fetch() responses even with immutable Cache-Control.
    expect(assetHits).toHaveLength(browserName === 'webkit' ? 2 : 1)
    await note.fill('Version A draft')
    await colour.selectOption('Green')
    await changeLanguage(page, 'Language', 'zh-CN')
    await page.getByRole('button', { name: '夜间模式', exact: true }).click()
    await expect(page).toHaveTitle('实践 > 古典密码学 > 示例笔记')
    await expect(page.locator('[data-prefs]')).toHaveText('zh-CN / dark')
    await expect(page.locator('[data-example-course-notes]')).toHaveAttribute('lang', 'en-US')
    await expect(note).toHaveValue('Version A draft')
    await expect(colour).toHaveValue('Green')

    files = updated
    const requestsBeforeRefresh = browserRequests.length
    await page.reload()
    await expect(page).toHaveURL(`${origin}${link}`)
    await expect(page).toHaveTitle('实践 > 古典密码学 > 新版笔记')
    await expect(entry).toHaveText('Revised editor')
    await expect(dependency).toHaveText('A revised note about colour')
    await expect(sample).toHaveText('The replacement has a green notebook.')
    await expect(note).toHaveValue('')
    await expect(colour).toHaveValue('Blue')
    expect(browserRequests.slice(requestsBeforeRefresh)).toEqual([
      catalogPath, modulePath(retained), `${courseRoot}notes-v2/labels.js`, `${courseRoot}notes-v2/sample.txt`,
    ])
    await practiceTrigger(page).click()
    const nav = practiceDialog(page)
    await expect(nav.getByRole('button', { name: '古典密码学', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(nav.getByRole('button', { name: '新版笔记', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(nav.getByRole('button', { name: '新增笔记', exact: true })).toBeVisible()
    await expect(nav.getByRole('button', { name: '示例笔记', exact: true })).toHaveCount(0)
    await expect(nav.getByRole('button', { name: '移动笔记', exact: true })).toHaveCount(0)
    await nav.getByRole('button', { name: '现代密码学', exact: true }).click()
    await expect(nav.getByRole('button', { name: '移动笔记', exact: true })).toBeVisible()

    const requestsBeforeOldPlacement = browserRequests.length
    await page.goto(`${origin}${coursePath(movable.id)}`)
    await expect(page.getByRole('status')).toHaveText('此处没有可用的页面。')
    expect(browserRequests.slice(requestsBeforeOldPlacement)).toEqual([catalogPath])
    await page.goto(`${origin}${coursePath(movable.id, 'modern')}`)
    await expect(page.getByText('Notes at the new location')).toBeVisible()
    await expect(page).toHaveTitle('实践 > 现代密码学 > 移动笔记')
    expect(browserRequests.slice(requestsBeforeOldPlacement)).toEqual([catalogPath, catalogPath, modulePath(movable)])
    if (browserName === 'webkit') {
      // Playwright WebKit bypasses the HTTP cache for fetch(), so no-cache catalog
      // requests reach the server without conditional If-None-Match revalidation.
      const catalogHits = serverHits.filter(hit => hit.path === catalogPath && hit.status === 200)
      expect(catalogHits.length).toBeGreaterThan(0)
      expect(catalogHits.every(hit => hit.cacheControl === 'no-cache')).toBe(true)
    } else {
      expect(serverHits.find(hit => hit.path === catalogPath && hit.status === 304)?.ifNoneMatch).toBeTruthy()
    }
    expect(builtFiles(dir)).toEqual(before)
    const evidence = testInfo.outputPath('public-course-publication.json')
    await writeFile(evidence, JSON.stringify({
      ...before, mode: 'production', builds: 1, server: 'Vite preview with synthetic static and GraphQL middleware',
      cacheWitness, browserRequests, serverHits,
    }, null, 2))
    await testInfo.attach('public-course-publication.json', { path: evidence, contentType: 'application/json' })
    console.log(`Public course publication build sha256: ${before.sha256}`)
  } finally {
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  }
})
