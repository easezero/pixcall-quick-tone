import assert from 'node:assert/strict'
import { releaseKernel } from './release-kernel.js'
import { chromium } from 'playwright-core'
import { processPixels, straight } from './filters.js'
const browser = await chromium.launch({
  executablePath: process.env.TEST_CHROME,
  channel: process.env.TEST_CHROME ? undefined : 'chrome',
  headless: true,
  timeout: 60000,
})
try {
  console.log('browser ready')
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => console.log(m.text()))
  let release
  const gate = new Promise((r) => (release = r))
  await page.route('http://127.0.0.1/**', async (route) => {
    let path = new URL(route.request().url()).pathname.slice(1)
    if (path === 'masters/1') {
      await gate
      path = 'icon.png'
    }
    if (
      !['index.html', 'app.js', 'style.css', 'icon.png', 'worker.js'].includes(
        path,
      )
    )
      return route.abort()
    await route.fulfill({ path: 'dist/' + path })
  })
  await page.addInitScript(() => {
    window.parentFolder = 'nested'
    window.writes = 0
    window.showOpenFilePicker = async () => [window.testHandle]
    window.mockFile = (file) => {
      let source = file
      return {
        name: file.name,
        kind: 'file',
        getFile: async () => source,
        requestPermission: async () => (window.deny ? 'denied' : 'granted'),
        createWritable: async () => {
          let blob
          return {
            write: async (data) => (blob = data),
            close: async () => {
              window.writes++
              source = new File([blob], file.name, { type: blob.type })
              window.outputType = blob.type
            },
            abort: async () => {},
          }
        },
      }
    }
    window.showSaveFilePicker = async (options) => {
      window.copyName = options.suggestedName
      window.copyStart = options.startIn?.name
      return {
        name: options.suggestedName,
        isSameEntry: async () => false,
        createWritable: async () => ({
          write: async (blob) => (window.savedMime = blob.type),
          close: async () => (window.localClosed = true),
        }),
      }
    }
    window.__PIXCALL_PRELOAD_API__ = {
      window: {
        close: () => {
          window.calls.push('window.close')
          return { type: 'ok' }
        },
      },
      getContext: async () => ({
        library: { fileServer: location.origin },
        invocation: { selection: { entryIds: [1] } },
      }),
      request: async (method, args) => {
        ;(window.calls ??= []).push(method)
        if (method === 'window.showMessageBox')
          return {
            type: 'ok',
            result: { response: window.confirmOverwrite ? 0 : 1 },
          }
        if (method === 'library.entries.create' && window.failSave)
          return { type: 'error', message: '模拟保存失败' }
        if (method === 'library.entries.getParentIds')
          return { type: 'ok', result: ['ancestor', 'nested'] }
        if (method === 'library.entries.create') {
          window.created = args
          return { type: 'ok', result: [{ id: 2 }] }
        }
        return {
          type: 'ok',
          result: {
            entries: [
              {
                id: 1,
                name: 'test',
                parentId: window.parentFolder,
                contentType: 'image/png',
              },
            ],
          },
        }
      },
    }
  })
  await page.goto('http://127.0.0.1/index.html', {
    waitUntil: 'domcontentloaded',
  })
  console.log(
    'DOM ready',
    await page.evaluate(
      () => performance.getEntriesByType('navigation')[0].responseEnd,
    ),
  )
  await page.getByText('正在读取原图…', { exact: true }).first().waitFor()
  assert(await page.locator('#loading').isVisible())
  await page.waitForTimeout(250)
  console.log(
    'Before image:',
    await page.evaluate(() =>
      performance.getEntriesByType('paint').map((p) => [p.name, p.startTime]),
    ),
  )
  release()
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 820, height: 650 })
  await page.screenshot({ path: 'node_modules/preview-test.png' })
  const overflow = await page
    .locator('aside')
    .evaluate((e) => e.scrollHeight - e.clientHeight)
  assert.equal(overflow, 0)
  const region = (selector) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) =>
        getComputedStyle(el).getPropertyValue('-webkit-app-region'),
      )
  assert.equal(await region('header'), 'drag')
  for (const selector of ['#close', '#open', '.doc button'])
    assert.equal(await region(selector), 'no-drag')
  await page.locator('#preset').selectOption({ index: 1 })
  await page.locator('nav button').last().click()
  await page.locator('article:visible input[type=number]').first().fill('110')
  await page.keyboard.press('Tab')
  await page.waitForSelector('#photo[data-engine=Rust][data-amount="110"]')
  const amount = page.locator('article:visible input[type=number]').first()
  await amount.fill('220')
  await page.keyboard.press('Tab')
  await page.waitForSelector('#photo[data-cached=true][data-amount="220"]')
  await page.locator('nav button').first().click()
  await page.locator('#black').press('End')
  assert.equal(await page.locator('#black').getAttribute('aria-valuenow'), '63')
  await page.locator('#white').press('Home')
  assert.equal(
    await page.locator('#white').getAttribute('aria-valuenow'),
    '193',
  )
  await page.locator('#enabled').uncheck()
  const drop = async (bad = false) =>
    page.evaluate(async (bad) => {
      const dt = new DataTransfer()
      const blob = bad
        ? new Blob(['bad'])
        : await (await fetch('icon.png')).blob()
      dt.items.add(
        new File([blob], bad ? 'bad.png' : 'new.png', { type: 'image/png' }),
      )
      window.testHandle = window.mockFile(dt.files[0])
      Object.defineProperty(
        DataTransferItem.prototype,
        'getAsFileSystemHandle',
        {
          configurable: true,
          value:
            bad || window.noHandle ? undefined : async () => window.testHandle,
        },
      )
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt }))
    }, bad)
  await drop(true)
  await page.waitForFunction(() =>
    document.querySelector('#status').textContent.includes('bad.png'),
  )
  await drop()
  await page.waitForSelector('.doc:nth-child(2)')
  const overwrite = async (text) => {
    assert(await page.locator('#replace').isEnabled())
    await page.locator('#replace').click()
    await page.waitForFunction(
      (text) => document.querySelector('#status').textContent.includes(text),
      text,
    )
  }
  await overwrite('已取消覆盖')
  await page.evaluate(() => (window.deny = true))
  await overwrite('未获原图写入权限')
  assert.equal(await page.evaluate(() => window.writes), 0)
  await page.evaluate(() => {
    window.deny = false
    window.confirmOverwrite = true
  })
  await overwrite('已覆盖原图')
  assert.deepEqual(
    await page.evaluate(() => [window.writes, window.outputType]),
    [1, 'image/png'],
  )
  await page.evaluate(
    () =>
      (window.testHandle.getFile = async () =>
        new File(['changed'], 'new.png')),
  )
  await overwrite('原图已变化')
  assert.equal(await page.evaluate(() => window.writes), 1)
  await page.locator('#save').click()
  await page.waitForFunction(() => window.localClosed)
  assert.deepEqual(
    await page.evaluate(() => [
      window.copyName,
      window.copyStart,
      window.savedMime,
      window.created,
    ]),
    ['new-调色.png', 'new.png', 'image/png', undefined],
  )
  assert(await page.locator('#enabled').isChecked())
  assert.equal(await page.locator('#black').getAttribute('aria-valuenow'), '0')
  await page.evaluate(() => {
    window.localClosed = false
    window.noHandle = true
  })
  await drop()
  await page.waitForSelector('.doc:nth-child(3)')
  await overwrite('已覆盖原图')
  assert.equal(await page.evaluate(() => window.writes), 2)
  await page.locator('#open').click()
  await page.waitForSelector('.doc:nth-child(4)')
  await overwrite('已覆盖原图')
  assert.equal(await page.evaluate(() => window.writes), 3)
  await page.locator('.doc:last-child button').last().click()
  await page.locator('#save').click()
  await page.waitForFunction(() => window.localClosed)
  assert.equal(await page.evaluate(() => window.copyStart), 'new.png')
  assert.equal(await page.evaluate(() => window.created), undefined)
  await page.locator('.doc:last-child button').last().click()
  await page.locator('.doc:first-child button').first().click()
  assert.equal(await page.locator('#black').getAttribute('aria-valuenow'), '63')
  assert(!(await page.locator('#enabled').isChecked()))
  await page.locator('.doc:last-child button').last().click()
  await page.locator('#close').click()
  await page.locator('[value=cancel]').click()
  assert.equal(await page.locator('.doc').count(), 1)
  await page.evaluate(() => (window.failSave = true))
  await page.locator('#save').click()
  await page.waitForFunction(() =>
    document.querySelector('#status').textContent.includes('处理失败'),
  )
  assert((await page.locator('.doc').textContent()).includes('●'))
  await page.evaluate(() => {
    window.failSave = false
    window.parentFolder = 'moved'
  })
  await page.locator('#save').click()
  await page.waitForFunction(() =>
    document.querySelector('#status').textContent.includes('已保存副本'),
  )
  assert(!(await page.locator('.doc').textContent()).includes('●'))
  const saved = await page.evaluate(() => window.created.sources[0])
  assert.equal(saved.parentId, 'moved')
  assert(saved.url.startsWith('data:image/png'))
  await page.locator('#close').click()
  assert((await page.evaluate(() => window.calls)).includes('window.close'))
  assert.deepEqual(errors, [])

  await page.locator('#reset').click()
  await page.locator('#black').press('ArrowRight')
  await page.keyboard.press('Escape')
  await page.locator('[value=discard]').click()
  await page.waitForFunction(
    () => window.calls.filter((m) => m === 'window.close').length === 2,
  )
  console.log('UI checks passed')
  assert.equal(
    (await page.evaluate(() => window.calls)).filter(
      (m) => m === 'window.close',
    ).length,
    2,
  )
  const settings = {
    curves: [
      [
        [0, 0],
        [64, 48],
        [192, 208],
        [255, 255],
      ],
      straight(),
      straight(),
      straight(),
    ],
    amount: 110,
    radius: 3,
    threshold: 0,
    brightness: 10,
    contrast: 20,
  }
  const width = 1024,
    height = 768
  const data = Uint8ClampedArray.from(
    { length: width * height * 4 },
    (_, i) => (i * 73 + (i >> 12)) % 256,
  )
  const wasm = new WebAssembly.Instance(new WebAssembly.Module(releaseKernel()))
    .exports
  const { lookup } = await import('./filters.js')
  for (const radius of [1, 3, 10]) {
    settings.radius = radius
    const js = { data: data.slice(), width, height }
    const start = performance.now()
    processPixels(js, settings)
    const mid = performance.now()
    const ptr = wasm.reserve(data.length + 768)
    const buf = new Uint8Array(wasm.memory.buffer, ptr, 768 + data.length)
    lookup(settings).forEach((t, i) => buf.set(t, i * 256))
    buf.set(data, 768)
    wasm.filter(width, height, 1.1, radius, 0)
    const result = new Uint8Array(
      wasm.memory.buffer,
      ptr + 768,
      data.length,
    ).slice()
    const end = performance.now()
    let max = 0
    for (let i = 0; i < data.length; i++)
      max = Math.max(max, Math.abs(js.data[i] - result[i]))
    console.log({ radius, js: mid - start, rust: end - mid, max })
    assert(max <= 1)
  }
} catch (e) {
  console.error(e)
  throw e
} finally {
  await browser.close()
}
