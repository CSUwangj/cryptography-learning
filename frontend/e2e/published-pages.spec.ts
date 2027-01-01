import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { build, preview } from 'vite'

const publishedPageRoot = '/resources/published-pages/'
const catalogPath = `${publishedPageRoot}catalog.json`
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
const practicePagePath = (id: string, category = 'classical') => `/practice/${category}/pages/${id}`
const registration = (id: string, en: string, zh: string, module = `test/${id}.js`, category = 'classical') =>
  ({ id, category, titles: { 'en-US': en, 'zh-CN': zh }, module })
const notes = registration('affine', 'Zebra notes', '斑马笔记')
const second = registration('apple', 'Apple notes', '苹果笔记')
const modulePath = (registration: { module: string }) => publishedPageRoot + registration.module
const learningPath = (id: string, category = 'classical') => `/learning/${category}/pages/${id}`
const learningRegistration = (id: string, en: string, zh: string, module = `learning-v1/${id}.js`, category = 'classical') =>
  ({ ...registration(id, en, zh, module, category), destination: 'learning' })
const learningNotes = learningRegistration('shared-notes', 'Zebra reading', '斑马阅读')
const learningSecond = learningRegistration('apple-reading', 'Apple reading', '苹果阅读')
const lessonTitles = { 'en-US': 'Sample Lesson', 'zh-CN': '示例课程' }
const graphqlResponse = (operation: string, language = 'en-US') => {
  const title = lessonTitles[language === 'zh-CN' ? 'zh-CN' : 'en-US']
  switch (operation) {
  case 'Practices': return practice
  case 'Lab': return { data: { lab: {
    __typename: 'LabInstance', lang: 'en-US', name: 'Synthetic Lab',
    content: '# Synthetic Lab', wsEndpoints: [], tcpEndpoints: [],
  } } }
  case 'CompletionBoard': return { data: { completionBoard: { courseRunId: 'test-run', students: [] } } }
  case 'LearningCatalog': return { data: { learning: { lessonCategories: [
    {
      id: 'classical',
      name: [{ lang: 'en-US', text: 'Reading' }, { lang: 'zh-CN', text: '阅读' }],
      lessons: [{ id: learningNotes.id, title }],
    },
    {
      id: 'fundamentals',
      name: [{ lang: 'en-US', text: 'Foundations' }, { lang: 'zh-CN', text: '基础知识' }],
      lessons: [],
    },
  ] } } }
  case 'LessonDocuments': return { data: { lessonDocuments: {
    lesson: `version: 2\nid: ${learningNotes.id}\ndefault_locale: en-US\ninputs: {}\nconstants: {}\ngraphs: {}\nsteps: [{ id: start, prose: start }]`,
    locale: JSON.stringify({ title, summary: 'Read the sample.', texts: { start: 'Ordinary Lesson content.' } }),
  } } }
  default: throw new Error(`Unexpected GraphQL operation: ${operation}`)
  }
}
const mockGraphQL = (page: Page, practices = practice) => page.route(url => url.pathname === '/query', (route) => {
  const { operationName, variables } = route.request().postDataJSON()
  return route.fulfill({ json: operationName === 'Practices' ? practices : graphqlResponse(operationName, variables?.language) })
})
const mockCatalog = (page: Page, catalog: unknown) => page.route(`**${catalogPath}`, (route) =>
  route.fulfill({ json: catalog }))
const changeLanguage = async (page: Page, from: string, to: string) => {
  await page.getByRole('button', { name: from, exact: true }).click()
  await page.getByRole('option', { name: new RegExp(to) }).click()
}

const events = (page: Page) => page.evaluate(() => JSON.parse(document.documentElement.dataset.pageEvents ?? '[]') as string[])
const trackPageEvents = (page: Page) => page.addInitScript(() => {
  const events: string[] = []
  window.addEventListener('published-page-test-event', (event) => {
    const detail = (event as CustomEvent<string>).detail
    events.push(detail)
    document.documentElement.dataset.pageEvents = JSON.stringify(events)
    if (detail.startsWith('destroy:')) {
      const exits = JSON.parse(sessionStorage.getItem('page-exits') ?? '[]') as string[]
      exits.push(detail)
      sessionStorage.setItem('page-exits', JSON.stringify(exits))
    }
  })
})
const emit = `const emit = (value) => window.dispatchEvent(new CustomEvent('published-page-test-event', { detail: value }));`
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
    style.dataset.publishedPageTestStyle = '${id}';
    document.head.append(style);
    const ping = () => emit('listener:${id}');
    window.addEventListener('published-page-test-ping', ping);
    const timer = setInterval(() => emit('timer:${id}'), 1000);
    const update = (next) => {
      section.querySelector('output').textContent = next.language + ':' + next.theme;
    };
    update(prefs);
    return { update, destroy() {
      emit('destroy:${id}');
      clearInterval(timer);
      window.removeEventListener('published-page-test-ping', ping);
      style.remove();
      section.remove();
    } };
  };
`
const locationModule = `
  ${emit}
  export function render({ root, prefs, location, setLocation }) {
    emit('render:location:' + prefs.language + ':' + prefs.theme);
    const section = document.createElement('section');
    section.innerHTML = '<label>Note <input></label><button>Overview</button><button>Notebook detail</button><p data-position></p><output></output>';
    const position = section.querySelector('[data-position]');
    const [overview, detail] = section.querySelectorAll('button');
    function show(value) {
      position.textContent = value === null || value === 'overview' ? 'Overview is displayed'
        : value === 'notebook/detail' ? 'Notebook detail is displayed' : 'Unknown notebook location: ' + value;
    }
    function go(value) { show(value); setLocation(value); }
    overview.onclick = () => go('overview');
    detail.onclick = () => go('notebook/detail');
    const update = next => { section.querySelector('output').textContent = next.language + ':' + next.theme; };
    show(location);
    update(prefs);
    root.append(section);
    return { update, destroy() {
      emit('destroy:location');
      window.disposedPageSetter = setLocation;
      section.remove();
    } };
  }
`

const script = (body: string) => ({ contentType: 'text/javascript', body })

test('keeps a native published page instance across shell preference changes', async ({ page }) => {
  await mockGraphQL(page)
  await mockCatalog(page, [notes, second])
  await trackPageEvents(page)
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
    await page.goto(`${practicePagePath(notes.id)}?lng=en-US`)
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

  await page.evaluate(() => window.dispatchEvent(new Event('published-page-test-ping')))
  await page.clock.runFor(1100)
  expect(await events(page)).toEqual(expect.arrayContaining(['listener:notes', 'timer:notes']))
  await choosePracticePage(page, second.titles['en-US'])
  await expect(page.getByRole('heading', { name: 'Apple notes' })).toBeVisible()
  await expect(note).toHaveValue('')
  await expect(colour).toHaveValue('blue')
  await expect(page.locator('[data-published-page-test-style="notes"]')).toHaveCount(0)
  const oldEffects = (await events(page)).filter(event => event.endsWith(':notes'))
  expect(oldEffects.filter(event => event === 'destroy:notes')).toHaveLength(1)
  await page.evaluate(() => window.dispatchEvent(new Event('published-page-test-ping')))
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
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('page-exits') ?? '[]'))).toEqual([
    'destroy:notes', 'destroy:second', 'destroy:notes', 'destroy:second', 'destroy:notes',
  ])
})

test('clears host-owned content on persisted document restoration', async ({ page }) => {
  await mockGraphQL(page)
  await mockCatalog(page, [notes])
  await trackPageEvents(page)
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
      window.addEventListener('published-page-test-ping', ping);
      const timer = setInterval(() => emit('timer:' + instance), 1000);
      return { update() {}, destroy() {
        clearInterval(timer);
        window.removeEventListener('published-page-test-ping', ping);
        emit('destroy:' + instance);
      } };
    }
  `)))
  await page.goto(`${practicePagePath(notes.id)}?lng=en-US`)
  const note = page.getByRole('textbox', { name: 'Retained root note' })
  await note.fill('Old document draft')
  await page.evaluate(() => window.dispatchEvent(new Event('published-page-test-ping')))
  await page.clock.runFor(1100)
  expect(await events(page)).toEqual(expect.arrayContaining(['root:1:0', 'listener:1', 'timer:1']))

  // Playwright disables native BFCache; exercise the real host with its public page transition events.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await expect(note).toHaveCount(0)
  const beforeRestore = await events(page)
  expect(beforeRestore.filter(event => event === 'destroy:1')).toHaveLength(1)
  await page.evaluate(() => window.dispatchEvent(new Event('published-page-test-ping')))
  await page.clock.runFor(1100)
  expect(await events(page)).toEqual(beforeRestore)

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await expect.poll(() => events(page)).toContain('root:2:0')
  await expect(note).toHaveCount(1)
  await expect(note).toHaveValue('')
  await page.evaluate(() => window.dispatchEvent(new Event('published-page-test-ping')))
  await page.clock.runFor(1100)
  const afterRestore = (await events(page)).slice(beforeRestore.length)
  expect(afterRestore).toEqual(expect.arrayContaining(['listener:2', 'timer:2']))
  expect(afterRestore.filter(event => event.endsWith(':1'))).toEqual([])
})

const practiceTrigger = (page: Page) => page.locator('[data-practice-navigation] button')
const practiceDialog = (page: Page) => page.getByRole('dialog', { name: /^(Practice Navigation|实践导航)$/ })
const learningTrigger = (page: Page) => page.locator('[data-learning-navigation] button')
const learningDialog = (page: Page) => page.getByRole('dialog', { name: /^(Learning Navigation|学习导航)$/ })

async function choosePracticePage(page: Page, title: string) {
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
  test(`opens an ordered published page by keyboard and cold link in ${labels.locale}`, async ({ page }) => {
    const requests: string[] = []
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith(publishedPageRoot) && pathname !== catalogPath) requests.push(pathname)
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
    await expect(page).toHaveURL(practicePagePath(notes.id))
    const title = [labels.practice, labels.category, labels.pages[0]].join(' > ')
    await expect(page).toHaveTitle(title)
    await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: labels.practice, exact: true })).toContainText(labels.category)
    await expect(page.locator('[aria-current="page"]')).toHaveText(labels.pages[0])
    await expect(trigger).toHaveAccessibleName(title)
    await expect(page.locator(`[data-theme="${labels.theme}"]`).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(labels.width + 1)

    await page.goto(`${practicePagePath(notes.id)}?lng=${labels.locale}`)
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
    { id: 'week#2', category: 'Hash week', segment: '~7765656b2332', entry: registration('hash-notes', 'Hash notes', '井号笔记', undefined, 'week#2') },
    { id: 'week%232', category: 'Percent week', segment: '~7765656b25323332', entry: registration('percent-notes', 'Percent notes', '百分号笔记', undefined, 'week%232') },
  ]
  const labCategories = cases.map(({ id, category, entry }) => ({
    __typename: 'LabCategory', id,
    name: [{ __typename: 'Translation', lang: 'en-US', text: category }],
    labs: [{
      __typename: 'Lab', id: `lab-${entry.id}`,
      resources: [{ __typename: 'ResourceWithTranslation', lang: 'en-US', name: `${category} Lab` }],
      wsEndpoints: [], tcpEndpoints: [],
    }],
  }))
  await mockGraphQL(page, { data: { practice: { __typename: 'Practice', labCategories } } })
  await mockCatalog(page, cases.map(({ entry }) => entry))
  for (const { entry } of cases) {
    await page.route(url => url.pathname === modulePath(entry), route => route.fulfill(script(syntheticModule(entry.id))))
  }
  await page.goto('/practice?lng=en-US')
  for (const { category, segment, entry } of cases) {
    const title = entry.titles['en-US']
    const path = practicePagePath(entry.id, segment)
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
  await page.goto(practicePagePath(cases[0].entry.id, cases[1].segment))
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
  registration('remote', 'Other origin', '其他来源', 'https://page-bypass.invalid/page-bypass.js'),
  registration('outside', 'Outside directory', '目录之外', '/page-bypass.js'),
  registration('traversal', 'Traversal', '路径跳转', 'test/../../page-bypass.js'),
  registration('encoded', 'Encoded traversal', '编码后的跳转', 'test/%2e%2e/example.js'),
  registration('query', 'Module query', '模块查询参数', 'test/affine.js?fault=1'),
]

test('resolves only approved registrations after Practice confirms placement', async ({ page }) => {
  test.setTimeout(90_000)
  const unblockPractice = Promise.withResolvers<void>()
  await page.route(url => url.pathname === '/query', async (route) => {
    await unblockPractice.promise
    await route.fulfill({ json: graphqlResponse(route.request().postDataJSON().operationName) })
  })
  await mockCatalog(page, [notes, ...badRows, second])
  await page.route(url => url.pathname === modulePath(notes), route => route.fulfill(script(syntheticModule('notes'))))
  await page.route(url => url.hostname === 'page-bypass.invalid' || url.pathname === '/page-bypass.js', route => route.abort())
  const requested: string[] = []
  page.on('request', (request) => requested.push(request.url()))
  const sensitiveRequests = () => requested.filter(url => {
    const { pathname, hostname } = new URL(url)
    return (pathname.startsWith(publishedPageRoot) && pathname !== catalogPath) || pathname.includes('page-bypass') || hostname === 'page-bypass.invalid'
  })

  try {
    const override = new URLSearchParams({
      lng: 'en-US', catalog: '/page-bypass.json', module: '/page-bypass.js',
      origin: 'https://page-bypass.invalid', fault: 'throw',
    })
    const catalog = page.waitForResponse(response => new URL(response.url()).pathname === catalogPath, { timeout: 5000 })
    await page.goto(`${practicePagePath(notes.id)}?${override}`)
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
    await page.goto(practicePagePath(id, category))
    await expect(page.getByRole('status')).toHaveText('This page is not available here.', { timeout: 10_000 })
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
  }
  expect(sensitiveRequests().map(url => new URL(url).pathname)).toEqual([modulePath(notes)])
})

test('localizes published page load failures and recovers on manual Retry', async ({ page }) => {
  await mockGraphQL(page)
  test.setTimeout(90_000)
  let catalog: { status?: number, body?: string, json?: unknown } = { status: 404 }
  await page.route(url => url.pathname === catalogPath, route => route.fulfill(catalog))
  const target = registration('fault', 'Failure example', '错误示例')
  let entry: { status?: number, body?: string, contentType?: string } = { status: 404 }
  const entryRequests: string[] = []
  await page.route(url => url.pathname === modulePath(target), (route) => {
    entryRequests.push(route.request().url())
    return route.fulfill(entry)
  })
  await page.route(url => url.pathname === `${publishedPageRoot}test/missing.js`, route => route.fulfill({ status: 404 }))
  const link = `${practicePagePath(target.id)}?lng=zh-CN`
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
  await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible({ timeout: 10_000 })
  await expect(page).toHaveTitle('实践 > 古典密码学 > 错误示例')
  await expect(error).toHaveCount(0)
  expect(entryRequests).toHaveLength(7)
})

for (const outcome of ['success', 'failure'] as const) {
  test(`ignores a late import ${outcome} after leaving the page`, async ({ page }) => {
    await mockGraphQL(page)
    await mockCatalog(page, [notes, second])
    await trackPageEvents(page)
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
      await page.goto(`${practicePagePath(notes.id)}?lng=en-US`)
      await expect.poll(() => requested).toBe(true)
      await choosePracticePage(page, 'Apple notes')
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

for (const locale of ['en-US', 'zh-CN'] as const) {
  for (const width of [1280, 320]) {
    test(`opens ordered Learning pages by keyboard and cold link in ${locale} at ${width}px`, async ({ page }) => {
      const chinese = locale === 'zh-CN'
      const root = chinese ? '学习' : 'Learning'
      const category = chinese ? '阅读' : 'Reading'
      const lesson = lessonTitles[locale]
      const first = learningNotes.titles[locale]
      const secondTitle = learningSecond.titles[locale]
      const title = `${root} > ${category} > ${first}`
      const trigger = learningTrigger(page)
      const menu = learningDialog(page)
      const link = learningPath(learningNotes.id)
      const requests: string[] = []
      page.on('request', request => {
        const { pathname } = new URL(request.url())
        if (pathname.startsWith(publishedPageRoot) && pathname !== catalogPath) requests.push(pathname)
      })
      await page.setViewportSize({ width, height: 850 })
      await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light', reducedMotion: 'reduce' })
      await mockGraphQL(page)
      await mockCatalog(page, [learningNotes, notes, learningSecond])
      await page.route(url => url.pathname === modulePath(learningNotes), route => route.fulfill(script(locationModule)))
      await page.goto(`/learning?lng=${locale}`)
      await trigger.press('Enter')
      await menu.getByRole('button', { name: category, exact: true }).press('Enter')
      await expect(menu.getByRole('heading', { name: chinese ? '课程与页面' : 'Lessons and pages' })).toBeVisible()
      await expect(menu.getByRole('button', { name: new RegExp(`^(${lesson}|${first}|${secondTitle})$`) }))
        .toHaveText([lesson, first, secondTitle])
      await expect(menu.getByRole('button', { name: notes.titles[locale], exact: true })).toHaveCount(0)
      const box = await menu.boundingBox()
      if (!box) throw new Error('Learning Navigation is not visible')
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
      expect(requests).toEqual([])
      await menu.getByRole('button', { name: first, exact: true }).press('Enter')
      await expect(page).toHaveURL(link)

      for (const entry of ['keyboard', 'cold']) {
        if (entry === 'cold') await page.goto(`${link}?lng=${locale}`)
        await expect(page.getByText('Overview is displayed')).toBeVisible()
        await expect(page).toHaveTitle(title)
        const breadcrumb = page.getByRole('navigation', { name: root, exact: true })
        await expect(breadcrumb).toContainText(category)
        await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(first)
        await expect(trigger).toHaveAccessibleName(title)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1)
        await trigger.press('Enter')
        await expect(menu.getByRole('button', { name: category, exact: true })).toHaveAttribute('aria-pressed', 'true')
        await expect(menu.getByRole('button', { name: first, exact: true })).toHaveAttribute('aria-pressed', 'true')
        await expect(menu.getByRole('button', { name: lesson, exact: true })).toHaveAttribute('aria-pressed', 'false')
        if (entry === 'keyboard') await page.keyboard.press('Escape')
      }
      await menu.getByRole('button', { name: lesson, exact: true }).press('Enter')
      await expect(page).toHaveURL(`/learning/${learningNotes.id}`)
      await expect(page.getByRole('heading', { name: lesson, exact: true })).toBeVisible()
      await expect(page.getByText('Ordinary Lesson content.')).toBeVisible()
      expect(requests).toEqual([modulePath(learningNotes), modulePath(learningNotes)])
    })
  }
}

for (const [name, catalog] of [
  ['missing', { status: 404 }], ['empty', { json: [] }], ['Practice only', { json: [notes] }],
] as const) {
  test(`keeps the ordinary Learning menu with a ${name} publication`, async ({ page }) => {
    await mockGraphQL(page)
    await page.route(url => url.pathname === catalogPath, route => route.fulfill(catalog))
    await page.goto('/learning?lng=en-US')
    const received = page.waitForResponse(response => new URL(response.url()).pathname === catalogPath)
    await learningTrigger(page).click()
    const menu = learningDialog(page)
    await menu.getByRole('button', { name: 'Reading', exact: true }).click()
    expect((await received).status()).toBe(name === 'missing' ? 404 : 200)
    await expect(menu.getByRole('heading', { name: 'Lessons', exact: true })).toBeVisible()
    await expect(menu.getByRole('button')).toHaveText(['Reading', 'Foundations', 'Learning', 'Sample Lesson'])
    await expect(menu.getByRole('alert')).toHaveCount(0)
  })
}

test('waits for the Learning category and requests only the destination-approved module', async ({ page }) => {
  const badSource = learningRegistration('bad-source', 'Bad source', '错误来源', '/page-bypass.js')
  const wrongCategory = learningRegistration('wrong-category', 'Wrong category', '错误分类', undefined, 'modern')
  const duplicate = learningRegistration('duplicate', 'Duplicate', '重复')
  const learningOnlyInPractice = registration('wrong-practice-category', 'Wrong Practice category', '错误实践分类', undefined, 'fundamentals')
  await mockCatalog(page, [learningNotes, notes, duplicate, registration('duplicate', 'Other duplicate', '另一个重复项'),
    { ...learningSecond, titles: { 'en-US': 'Blank translation', 'zh-CN': ' ' } }, badSource, wrongCategory, learningOnlyInPractice])
  const release = Promise.withResolvers<void>()
  await page.route(url => url.pathname === '/query', async route => {
    const { operationName, variables } = route.request().postDataJSON()
    if (operationName === 'LearningCatalog') await release.promise
    await route.fulfill({ json: graphqlResponse(operationName, variables?.language) })
  })
  await page.route(url => url.pathname === modulePath(learningNotes), route => route.fulfill(script(locationModule)))
  await page.route(url => url.hostname === 'page-bypass.invalid' || url.pathname === '/page-bypass.js', route => route.abort())
  const requested: URL[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if ((url.pathname.startsWith(publishedPageRoot) && url.pathname !== catalogPath) ||
      url.hostname === 'page-bypass.invalid' || url.pathname.includes('page-bypass')) requested.push(url)
  })
  const query = new URLSearchParams({ lng: 'en-US', location: modulePath(learningSecond), module: '/page-bypass.js',
    catalog: '/page-bypass.json', origin: 'https://page-bypass.invalid' })
  try {
    const loaded = page.waitForResponse(response => new URL(response.url()).pathname === catalogPath)
    await page.goto(`${learningPath(learningNotes.id)}?${query}`)
    await loaded
    await expect(page.getByText('Loading page…', { exact: true })).toBeVisible()
    expect(requested).toEqual([])
  } finally {
    release.resolve()
  }
  await expect(page.getByText(`Unknown notebook location: ${modulePath(learningSecond)}`, { exact: true })).toBeVisible()
  await learningTrigger(page).click()
  await expect(learningDialog(page).getByRole('button')).toHaveText(['Reading', 'Foundations', 'Learning', 'Sample Lesson', 'Zebra reading'])
  for (const invalid of [
    learningPath(notes.id), practicePagePath(learningNotes.id), learningPath(learningNotes.id, 'fundamentals'),
    learningPath('wrong-category', 'modern'), practicePagePath(learningOnlyInPractice.id, 'fundamentals'),
    learningPath(badSource.id), learningPath(duplicate.id), practicePagePath(duplicate.id), learningPath(learningSecond.id),
    learningPath('missing'),
  ]) {
    await page.goto(invalid)
    await expect(page.getByText('This page is not available here.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
  }
  const approved = new URL(modulePath(learningNotes), page.url()).href
  expect(requested).toHaveLength(1)
  // Vite adds a bare import marker in development; no other query is permitted.
  expect([approved, `${approved}?import`]).toContain(requested[0].href)
})

test('copies Learning positions and preserves the live instance across a pending locale query', async ({ page, context }) => {
  const link = learningPath(learningNotes.id)
  const setupFiles = async (tab: Page) => {
    await mockCatalog(tab, [learningNotes])
    await tab.route(url => url.pathname === modulePath(learningNotes), route => route.fulfill(script(locationModule)))
  }
  await setupFiles(page)
  await trackPageEvents(page)
  await page.emulateMedia({ colorScheme: 'light' })
  const releaseLocale = Promise.withResolvers<void>()
  const releaseImport = Promise.withResolvers<void>()
  let localeRequested = false
  let importRequested = false
  await page.route(url => url.pathname === '/query', async route => {
    const { operationName, variables } = route.request().postDataJSON()
    if (operationName === 'LearningCatalog' && variables.language === 'zh-CN') {
      localeRequested = true
      await releaseLocale.promise
    }
    await route.fulfill({ json: graphqlResponse(operationName, variables?.language) })
  })
  await page.route(url => url.pathname === modulePath(learningNotes), async route => {
    importRequested = true
    await releaseImport.promise
    await route.fulfill(script(locationModule))
  })
  const note = page.getByRole('textbox', { name: 'Note' })
  const position = page.locator('[data-position]')
  const copies: { url: string, displayed: string }[] = []
  try {
    await page.goto(`${link}?lng=en-US&ref=handout#section`)
    await expect.poll(() => importRequested).toBe(true)
    await page.getByRole('button', { name: 'Dark', exact: true }).click()
    await expect(page.getByText('Loading page…', { exact: true })).toBeVisible()
    releaseImport.resolve()
    await expect(page.locator('output')).toHaveText('en-US:dark')
    await note.fill('Keep the draft')
    for (const [button, value, displayed] of [
      ['Overview', 'overview', 'Overview is displayed'],
      ['Notebook detail', 'notebook/detail', 'Notebook detail is displayed'],
    ]) {
      await page.getByRole('button', { name: button, exact: true }).click()
      await expect(position).toHaveText(displayed)
      await expect(page).toHaveURL(url => url.searchParams.get('location') === value)
      const address = new URL(page.url())
      expect(address.searchParams.get('ref')).toBe('handout')
      expect(address.hash).toBe('#section')
      expect([...address.searchParams.keys()].sort()).toEqual(['lng', 'location', 'ref'])
      copies.push({ url: address.href, displayed })
    }

    await changeLanguage(page, 'Language', 'zh-CN')
    await expect.poll(() => localeRequested).toBe(true)
    await page.getByRole('button', { name: '日间模式', exact: true }).click()
    await expect(page.locator('output')).toHaveText('zh-CN:light')
    await expect(note).toHaveValue('Keep the draft')
    await expect(position).toHaveText('Notebook detail is displayed')
    await expect(page).toHaveURL(copies[1].url)
  } finally {
    releaseImport.resolve()
    releaseLocale.resolve()
  }
  await expect(page).toHaveTitle('学习 > 阅读 > 斑马阅读')
  expect(await events(page)).toEqual(['render:location:en-US:dark'])

  for (const copy of copies) {
    const recipient = await context.newPage()
    try {
      await mockGraphQL(recipient)
      await setupFiles(recipient)
      await recipient.goto(copy.url)
      await expect(recipient.locator('[data-position]')).toHaveText(copy.displayed)
      await expect(recipient.getByRole('textbox', { name: 'Note' })).toHaveValue('')
      await recipient.reload()
      await expect(recipient.locator('[data-position]')).toHaveText(copy.displayed)
    } finally {
      await recipient.close()
    }
  }

  await page.getByRole('navigation', { name: '学习', exact: true }).getByRole('link', { name: '学习' }).click()
  await expect(page).toHaveURL('/learning')
  await expect(note).toHaveCount(0)
  expect(await events(page)).toEqual(['render:location:en-US:dark', 'destroy:location'])
  const invokeDisposedSetter = () => page.evaluate(() => Reflect.get(window, 'disposedPageSetter')('overview'))
  await invokeDisposedSetter()
  await expect(page).toHaveURL('/learning')
  await page.goBack()
  await expect(page).toHaveURL(copies[1].url)
  await expect(note).toHaveValue('')
  await expect(position).toHaveText('Notebook detail is displayed')
  await invokeDisposedSetter()
  await expect(page).toHaveURL(copies[1].url)
  expect((await events(page)).filter(event => event.startsWith('destroy:'))).toEqual(['destroy:location'])
})

test('recovers a missing Learning module manually without blocking navigation', async ({ page }) => {
  await mockGraphQL(page)
  await mockCatalog(page, [learningNotes])
  let restored = false
  await page.route(url => url.pathname === modulePath(learningNotes), route =>
    route.fulfill(restored ? script(locationModule) : { status: 404 }))
  const link = `${learningPath(learningNotes.id)}?lng=zh-CN&location=retired`
  await page.goto(link)
  await expect(page.getByRole('alert')).toContainText('无法加载此页面。')
  await learningTrigger(page).click()
  await expect(learningDialog(page).getByRole('button', { name: '示例课程', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  restored = true
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page).toHaveURL(link)
  await expect(page.getByText('Unknown notebook location: retired', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

function builtFiles(dir: string) {
  const hash = createHash('sha256')
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(dir, join(entry.parentPath, entry.name))).sort()
  const forbidden = ['notes-v1/entry.js', 'data-example-published-notes', 'Sample editor', 'A note about colour', 'The sample starts with a blue notebook.', 'Notebook unavailable. Choose a colour.']
  for (const path of paths) {
    const contents = readFileSync(join(dir, path))
    expect(path).not.toContain('published-pages/')
    for (const value of forbidden) expect(contents.includes(value), `${path} must not bundle ${value}`).toBe(false)
    hash.update(`${path}\0${contents.length}\0`).update(contents)
  }
  return { paths, sha256: hash.digest('hex') }
}

test('refreshes independently published notes with normal caching and one unchanged Public build', async ({ page, browserName }, testInfo) => {
  const guide = readFileSync(new URL('../../docs/published-pages.md', import.meta.url), 'utf8')
  const documented = new Map([...guide.matchAll(/^### `([^`]+)`\n\n```\w+\n([\s\S]*?)\n```$/gm)]
    .map(([, path, body]) => [publishedPageRoot + path, body]))
  const entryA = documented.get(`${publishedPageRoot}notes-v1/entry.js`)
  const catalogA = documented.get(catalogPath)
  expect(entryA && catalogA).toBeTruthy()
  if (!entryA || !catalogA) throw new Error('Missing module or catalog in the publication guide')
  const movable = registration('sample-notes', 'Moving notes', '移动笔记', 'notes-v2/moved.js', 'modern')
  const added = learningRegistration('added', 'Added notes', '新增笔记', 'notes-v2/added.js', 'fundamentals')
  const retained = learningRegistration('learning-notes', 'Updated notes', '新版笔记', 'notes-v2/entry.js', 'fundamentals')
  const link = '/learning/fundamentals/pages/learning-notes?location=notebook%2Fgreen'
  const updated = new Map([
    [catalogPath, JSON.stringify([retained, added, movable])],
    [modulePath(retained), entryA.replace('Sample editor', 'Revised editor')],
    [`${publishedPageRoot}notes-v2/labels.js`, 'export const sampleLabel = "A revised note about colour"'],
    [`${publishedPageRoot}notes-v2/sample.txt`, 'The replacement has a green notebook.'],
    [modulePath(movable), 'export function render({ root }) { root.textContent = "Notes at the new location"; return { update() {}, destroy() { root.replaceChildren() } } }'],
    [modulePath(added), entryA],
  ])

  const dir = await mkdtemp(join(tmpdir(), 'public-published-pages-build-'))
  const configFile = fileURLToPath(new URL('../vite.config.mts', import.meta.url))
  type StaticHit = { path: string, status: number, cacheControl?: string, ifNoneMatch?: string }
  const serverHits: StaticHit[] = []
  const browserRequests: string[] = []
  let files = new Map<string, string>()
  let server: Awaited<ReturnType<typeof preview>> | undefined
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith(publishedPageRoot)) browserRequests.push(pathname)
  })
  try {
    await build({ configFile, mode: 'production', logLevel: 'warn', build: { outDir: dir, emptyOutDir: true } })
    const before = builtFiles(dir)
    server = await preview({
      configFile, mode: 'production', logLevel: 'warn', build: { outDir: dir },
      preview: { host: '127.0.0.1', port: 0, strictPort: true },
      plugins: [{
        name: 'published-pages-check-fixture',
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
                  res.end(JSON.stringify(graphqlResponse(request.operationName, request.variables?.language)))
                } catch (error) {
                  res.statusCode = 500
                  res.end(String(error))
                }
              })
              return
            }
            if (!path.startsWith(publishedPageRoot)) return next()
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
    await choosePracticePage(page, 'Sample notes')
    const note = page.getByRole('textbox', { name: 'Note' })
    const colour = page.getByRole('combobox', { name: 'Colour' })
    const entry = page.locator('[data-entry]')
    const dependency = page.locator('[data-dependency]')
    const sample = page.locator('[data-sample]')
    await expect(page).toHaveURL(`${origin}${practicePagePath(movable.id)}`)
    await expect(page).toHaveTitle('Practice > Classical > Sample notes')
    await expect(sample).toHaveText('The sample starts with a blue notebook.')
    await page.goto(`${origin}${link}`)
    await expect(page).toHaveTitle('Learning > Foundations > Learning notes')
    await expect(entry).toHaveText('Sample editor')
    await expect(dependency).toHaveText('A note about colour')
    await expect(sample).toHaveText('The sample starts with a blue notebook.')
    await expect(colour).toHaveValue('Green')
    await expect(page.locator('[data-location]')).toHaveText('Green notebook')
    await learningTrigger(page).click()
    await expect(learningDialog(page).getByRole('button', { name: 'Learning notes', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    const assetA = `${publishedPageRoot}notes-v1/sample.txt`
    const assetHitsBeforeWitness = serverHits.filter(hit => hit.path === assetA).length
    const cacheWitness = await page.evaluate(async path => {
      const body = await (await fetch(path)).text()
      const entries = performance.getEntriesByName(new URL(path, location.origin).href) as PerformanceResourceTiming[]
      return { body, transferSize: entries.at(-1)?.transferSize }
    }, assetA)
    expect(cacheWitness.body).toBe('The sample starts with a blue notebook.')
    const assetHits = serverHits.filter(hit => hit.path === assetA)
    expect(assetHits.every(hit => hit.cacheControl === 'public, max-age=3600, immutable')).toBe(true)
    // Playwright WebKit refetches fetch() responses even with immutable Cache-Control.
    expect(assetHits.length - assetHitsBeforeWitness).toBe(browserName === 'webkit' ? 1 : 0)
    await note.fill('Version A draft')
    await colour.selectOption('Blue')
    await expect(page).toHaveURL(`${origin}/learning/fundamentals/pages/learning-notes?location=notebook%2Fblue`)
    await colour.selectOption('Green')
    await changeLanguage(page, 'Language', 'zh-CN')
    await page.getByRole('button', { name: '夜间模式', exact: true }).click()
    await expect(page).toHaveTitle('学习 > 基础知识 > 学习笔记')
    await expect(page.locator('[data-prefs]')).toHaveText('zh-CN / dark')
    await expect(page.locator('[data-example-published-notes]')).toHaveAttribute('lang', 'en-US')
    await expect(note).toHaveValue('Version A draft')
    await expect(colour).toHaveValue('Green')

    files = updated
    const requestsBeforeRefresh = browserRequests.length
    await page.reload()
    await expect(page).toHaveURL(`${origin}${link}`)
    await expect(page).toHaveTitle('学习 > 基础知识 > 新版笔记')
    await expect(entry).toHaveText('Revised editor')
    await expect(dependency).toHaveText('A revised note about colour')
    await expect(sample).toHaveText('The replacement has a green notebook.')
    await expect(note).toHaveValue('')
    await expect(colour).toHaveValue('Green')
    await expect(page.locator('[data-location]')).toHaveText('Green notebook')
    expect(browserRequests.slice(requestsBeforeRefresh)).toEqual([
      catalogPath, modulePath(retained), `${publishedPageRoot}notes-v2/labels.js`, `${publishedPageRoot}notes-v2/sample.txt`,
    ])
    await learningTrigger(page).click()
    const nav = learningDialog(page)
    await expect(nav.getByRole('button', { name: '基础知识', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(nav.getByRole('button', { name: '新版笔记', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(nav.getByRole('button', { name: '新增笔记', exact: true })).toBeVisible()
    await expect(nav.getByRole('button', { name: '学习笔记', exact: true })).toHaveCount(0)
    await expect(nav.getByRole('button', { name: '移动笔记', exact: true })).toHaveCount(0)

    const requestsBeforeOldPlacement = browserRequests.length
    await page.goto(`${origin}${practicePagePath(movable.id)}`)
    await expect(page.getByRole('status')).toHaveText('此处没有可用的页面。')
    expect(browserRequests.slice(requestsBeforeOldPlacement)).toEqual([catalogPath])
    await page.goto(`${origin}${practicePagePath(movable.id, 'modern')}`)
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
    const evidence = testInfo.outputPath('published-page-publication.json')
    await writeFile(evidence, JSON.stringify({
      ...before, mode: 'production', builds: 1, server: 'Vite preview with synthetic static and GraphQL middleware',
      cacheWitness, browserRequests, serverHits,
    }, null, 2))
    await testInfo.attach('published-page-publication.json', { path: evidence, contentType: 'application/json' })
    console.log(`Published page production build sha256: ${before.sha256}`)
  } finally {
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  }
})
