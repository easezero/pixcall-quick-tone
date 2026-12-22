import { authorizeOriginal, canReplace, writeLocalFile } from './local-file.js'
import pixcall from 'pixcall'
import { Preview, exportImage } from './engine.js'
import { curve, straight, clamp } from './filters.js'
const $ = (id) => document.getElementById(id)
const tabs = [...document.querySelectorAll('nav button')],
  panels = [...document.querySelectorAll('article')]
const defaults = {
  brightness: 0,
  contrast: 0,
  amount: 0,
  radius: 1,
  threshold: 0,
}
const fresh = () => ({
  ...defaults,
  curves: Array.from({ length: 4 }, straight),
  enabled: [true, true, true],
})
let state = fresh(),
  original
const preview = new Preview()
const graph = $('graph'),
  ctx = graph.getContext('2d')
const photo = $('photo'),
  stage = $('stage'),
  display = photo.getContext('2d')
const hist = Array.from({ length: 4 }, () => new Uint32Array(256))
let channel = 0,
  selected = 0,
  tab = 0,
  drag = false,
  ready = false,
  actual = false,
  holding = false,
  busy = false
let entry,
  width,
  height,
  offsetX = 0,
  offsetY = 0,
  frame
const status = (msg) => ($('status').textContent = msg)
function draw() {
  const pts = state.curves[channel],
    color = ['#88e5cb', '#ff8282', '#86df89', '#72baff'][channel]
  ctx.setTransform(540 / 255, 0, 0, -540 / 255, 0, 540)
  ctx.fillStyle = '#181a1e'
  ctx.fillRect(0, 0, 255, 255)
  ctx.fillStyle = '#474b52'
  const peak = Math.max(1, ...hist[channel])
  hist[channel].forEach((v, i) =>
    ctx.fillRect(i, 0, 1.1, 230 * Math.sqrt(v / peak)),
  )
  ctx.lineWidth = 0.7
  ctx.strokeStyle = '#5a5e64'
  ctx.beginPath()
  for (let i = 1; i <= 3; i++) {
    const x = (255 * i) / 4
    ctx.moveTo(x, 0)
    ctx.lineTo(x, 255)
    ctx.moveTo(0, x)
    ctx.lineTo(255, x)
  }
  ctx.moveTo(0, 0)
  ctx.lineTo(255, 255)
  ctx.stroke()
  ctx.beginPath()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.7
  curve(pts).forEach((v, i) => ctx.lineTo(i, v))
  ctx.stroke()
  pts.forEach(([x, y], i) => {
    ctx.beginPath()
    ctx.arc(x, y, 4, 0, 7)
    ctx.fillStyle = i === selected ? color : '#181a1e'
    ctx.fill()
    ctx.stroke()
  })
  $('input').value = pts[selected][0]
  $('output').value = pts[selected][1]
  $('input').min = selected ? pts[selected - 1][0] + 1 : 0
  $('input').max = selected === pts.length - 1 ? 255 : pts[selected + 1][0] - 1
  for (const [el, i] of [
    [$('black'), 0],
    [$('white'), pts.length - 1],
  ]) {
    const value = pts[i][0]
    el.style.left = value / 2.55 + '%'
    el.style.zIndex = i === selected ? '1' : '0'
    el.setAttribute('aria-valuenow', value)
    el.setAttribute('aria-valuemin', i ? pts[i - 1][0] + 1 : 0)
    el.setAttribute('aria-valuemax', i ? 255 : pts[1][0] - 1)
    el.title = el.getAttribute('aria-label') + ' ' + value
  }
  $('preset').selectedIndex = presets.findIndex(
    (a) => JSON.stringify(a) === JSON.stringify(pts),
  )
  if ($('preset').selectedIndex < 0) $('preset').selectedIndex = 4
}
const presets = [
  straight(),
  [
    [0, 0],
    [64, 48],
    [192, 208],
    [255, 255],
  ],
  [
    [0, 0],
    [65, 95],
    [190, 195],
    [255, 255],
  ],
  [
    [0, 0],
    [70, 70],
    [192, 166],
    [255, 255],
  ],
]
$('preset').onchange = (e) => {
  state.curves[channel] = structuredClone(presets[e.target.selectedIndex])
  selected = 0
  update()
}
$('channel').onchange = (e) => {
  channel = e.target.selectedIndex
  selected = 0
  draw()
}
function move(x, y) {
  const a = state.curves[channel]
  a[selected][0] = clamp(
    x,
    selected ? a[selected - 1][0] + 1 : 0,
    selected < a.length - 1 ? a[selected + 1][0] - 1 : 255,
  )
  a[selected][1] = clamp(y)
  update()
}
for (const id of ['input', 'output'])
  $(id).onchange = () => {
    if (!$(id).value) return draw()
    move(Math.round(+$('input').value), Math.round(+$('output').value))
  }
const levels = $('levels')
function setLevel(el, x) {
  const points = state.curves[channel]
  selected = el === $('black') ? 0 : points.length - 1
  move(x, points[selected][1])
}
for (const el of [$('black'), $('white')]) {
  el.ondblclick = () => setLevel(el, el === $('black') ? 0 : 255)
  el.onkeydown = (e) => {
    const d = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      Home: -255,
      End: 255,
    }[e.key]
    if (!d) return
    e.preventDefault()
    setLevel(el, +el.getAttribute('aria-valuenow') + d * (e.shiftKey ? 10 : 1))
  }
}
let handle
function levelX(e) {
  const rect = levels.getBoundingClientRect()
  return Math.round(((e.clientX - rect.left) * 255) / rect.width)
}
levels.onpointerdown = (e) => {
  if (e.button || !e.isPrimary) return
  const pts = state.curves[channel]
  handle =
    e.target === levels
      ? $(levelX(e) < (pts[0][0] + pts.at(-1)[0]) / 2 ? 'black' : 'white')
      : e.target
  handle.focus()
  handle.setPointerCapture(e.pointerId)
  setLevel(
    handle,
    e.target === levels ? levelX(e) : +handle.getAttribute('aria-valuenow'),
  )
}
levels.onpointermove = (e) => {
  if (handle?.hasPointerCapture(e.pointerId)) setLevel(handle, levelX(e))
}
levels.onlostpointercapture = () => (handle = null)
function coords(e) {
  const r = graph.getBoundingClientRect()
  return [
    clamp(Math.round((255 * (e.clientX - r.left)) / r.width)),
    clamp(Math.round((255 * (r.bottom - e.clientY)) / r.height)),
  ]
}
graph.oncontextmenu = (e) => e.preventDefault()
graph.onpointerdown = (e) => {
  const [x, y] = coords(e),
    a = state.curves[channel]
  if (!e.isPrimary || e.button === 1) return
  let i = -1,
    distance = 9
  a.forEach(([u, v], index) => {
    const d = Math.hypot(u - x, v - y)
    if (d < distance) {
      i = index
      distance = d
    }
  })
  if (e.button === 2) {
    if (i > 0 && i < a.length - 1) {
      a.splice(i, 1)
      selected = i - 1
      update()
    }
    return
  }
  if (i < 0) {
    if (x < a[0][0] || x > a.at(-1)[0]) return
    i = a.findIndex((p) => p[0] >= x)
    if (a[i][0] !== x) a.splice(i, 0, [x, y])
    else a[i][1] = y
  }
  selected = i
  drag = true
  graph.setPointerCapture(e.pointerId)
  update()
}
graph.onpointermove = (e) => {
  if (drag) move(...coords(e))
}
graph.onlostpointercapture = () => (drag = false)
tabs.forEach(
  (b, i) =>
    (b.onclick = () => {
      tab = i
      $('enabled').checked = state.enabled[i]
      tabs.forEach((t, j) => {
        t.classList.toggle('active', i === j)
        panels[j].hidden = i !== j
      })
    }),
)
const controls = []
for (const [key, label, min, max, step, group] of [
  ['brightness', '亮度', -150, 150, 1, 1],
  ['contrast', '对比度', -50, 100, 1, 1],
  ['amount', '数量 (%)', 0, 500, 1, 2],
  ['radius', '半径 (像素)', 0.1, 20, 0.1, 2],
  ['threshold', '阈值 (色阶)', 0, 255, 1, 2],
]) {
  const box = document.createElement('div')
  box.innerHTML =
    '<div class="line">' +
    label +
    '<input type="number"></div><input type="range">'
  panels[group].append(box)
  const [num, slider] = box.querySelectorAll('input')
  for (const el of [num, slider])
    Object.assign(el, { min, max, step, value: state[key], ariaLabel: label })
  const set = (v) => {
    slider.value = v
    num.value = slider.value
    state[key] = +slider.value
    update()
  }
  slider.oninput = () => set(slider.value)
  num.onchange = () => set(num.value || defaults[key])
  slider.ondblclick = () => set(defaults[key])
  controls.push({
    key,
    group,
    set,
    sync: () => (num.value = slider.value = state[key]),
  })
}
panels[2].insertAdjacentHTML(
  'beforeend',
  '<p>建议在 100% 视图检查锐化细节。拖动图像可平移。双击滑块恢复默认值。</p>',
)
$('enabled').onchange = () => {
  state.enabled[tab] = $('enabled').checked
  update()
}
function reset(all) {
  if (all) state.enabled.fill(true)
  else state.enabled[tab] = true
  if (all || !tab) {
    state.curves = Array.from({ length: 4 }, straight)
    selected = 0
  }
  controls
    .filter((c) => all || c.group === tab)
    .forEach((c) => c.set(defaults[c.key]))
  update()
}
$('reset').onclick = () => reset(true)
$('clear').onclick = () => reset(false)
function effective() {
  const s = structuredClone(state)
  if (!s.enabled[0]) s.curves = Array.from({ length: 4 }, straight)
  if (!s.enabled[1]) s.brightness = s.contrast = 0
  if (!s.enabled[2]) s.amount = 0
  return s
}
function update() {
  preview.invalidate()
  draw()
  $('enabled').checked = state.enabled[tab]
  tabs.forEach((b, i) => b.classList.toggle('off', !state.enabled[i]))
  if (active) labelDoc(active)
  const flags = [
    changedCurves(state),
    state.brightness || state.contrast,
    state.amount,
  ]
  tabs.forEach((t, i) => t.classList.toggle('on', !!flags[i]))
  cancelAnimationFrame(frame)
  if (ready) frame = requestAnimationFrame(render)
}
function changedCurves(s) {
  return s.curves.some(
    (a) => a[0][0] !== 0 || a.at(-1)[0] !== 255 || a.some(([x, y]) => x !== y),
  )
}
function render() {
  const settings = effective()
  const W = stage.clientWidth,
    H = stage.clientHeight
  if (W <= 32 || H <= 32) return
  const scale = actual ? 1 : Math.min(1, (W - 32) / width, (H - 32) / height)
  const w = Math.max(1, Math.min(W, Math.round(width * scale))),
    h = Math.max(1, Math.min(H, Math.round(height * scale)))
  const sx = actual
    ? Math.round(clamp((width - w) / 2 + offsetX, 0, width - w))
    : 0
  const sy = actual
    ? Math.round(clamp((height - h) / 2 + offsetY, 0, height - h))
    : 0
  const pad =
    actual && settings.amount
      ? Math.ceil(Math.fround(Math.fround(Math.max(0.4, settings.radius)) * 3))
      : 0
  const x = Math.max(0, sx - pad),
    y = Math.max(0, sy - pad)
  if (
    holding ||
    !$('preview').checked ||
    (!settings.amount &&
      !settings.brightness &&
      !settings.contrast &&
      !changedCurves(settings))
  ) {
    photo.width = w
    photo.height = h
    if (actual) display.drawImage(original, -sx, -sy)
    else display.drawImage(original, 0, 0, w, h)
    return
  }
  const key = [w, h, x, y, pad, actual, sx, sy, scale].join()
  function read() {
    const buffer = document.createElement('canvas')
    buffer.width = actual ? Math.min(width, sx + w + pad) - x : w
    buffer.height = actual ? Math.min(height, sy + h + pad) - y : h
    const c = buffer.getContext('2d')
    if (actual) c.drawImage(original, -x, -y)
    else c.drawImage(original, 0, 0, w, h)
    return c.getImageData(0, 0, buffer.width, buffer.height)
  }
  function show({ pixels, engine, reused }) {
    photo.dataset.amount = String(settings.amount)
    photo.dataset.engine = engine
    photo.dataset.cached = String(reused ?? false)
    if (photo.width !== w || photo.height !== h) {
      photo.width = w
      photo.height = h
    }
    display.putImageData(pixels, x - sx, y - sy)
  }
  preview.submit(key, read, settings, scale, show, (e) =>
    status('预览失败 · ' + e.message),
  )
}
$('preview').onchange = update
$('compare').onpointerdown = (e) => {
  holding = true
  e.target.setPointerCapture(e.pointerId)
  update()
}
$('compare').onlostpointercapture = () => {
  holding = false
  update()
}
for (const id of ['fit', 'actual'])
  $(id).onclick = () => {
    actual = id === 'actual'
    offsetX = offsetY = 0
    $('fit').classList.toggle('active', !actual)
    $('actual').classList.toggle('active', actual)
    photo.style.cursor = actual ? 'grab' : 'default'
    update()
  }
photo.onpointerdown = (e) => {
  if (e.button === 0) photo.setPointerCapture(e.pointerId)
}
photo.onpointermove = (e) => {
  if (!actual || !photo.hasPointerCapture(e.pointerId)) return
  const dx = Math.max(0, (width - photo.width) / 2),
    dy = Math.max(0, (height - photo.height) / 2)
  offsetX = clamp(offsetX - e.movementX, -dx, dx)
  offsetY = clamp(offsetY - e.movementY, -dy, dy)
  update()
}
new ResizeObserver(update).observe(stage)
const actions = ['save', 'replace', 'copy']
function lock(value) {
  busy = value
  for (const id of actions)
    $(id).disabled =
      value || opening || !ready || (id === 'replace' && !canReplace(entry))
  $('replace').title = !ready
    ? '请先打开图片'
    : !canReplace(entry)
      ? '当前窗口不支持写回本地文件，请保存副本'
      : entry.id == null && !entry.handle
        ? '重新选择同一原图以授权写入'
        : '确认后覆盖原图'
  for (const id of ['open', 'close']) $(id).disabled = value || opening
  $('documents').inert = value
  document.querySelector('aside').inert = value || !ready
}
// getParentIds can include ancestors. Resolve the direct parent at save time
// so a move in Pixcall while the editor is open is respected.
async function currentFolder(id) {
  const [source] = await waitForHost(pixcall.entries.getByIds([id]))
  if (!source || source.id !== id) throw Error('找不到原图，请重新打开图片')
  if (source.parentId !== undefined) return source.parentId
  const ids = await waitForHost(pixcall.entries.getParentIds(id))
  if (ids.length === 1) return ids[0]
  throw Error('无法确认原图所在目录，未保存副本')
}

async function chooseLocalCopy(item, name) {
  if (!window.showSaveFilePicker)
    throw Error('此窗口不支持本地另存，请使用「复制图像」')
  const options = {
    suggestedName: name,
    types: [{ description: 'PNG 图片', accept: { 'image/png': ['.png'] } }],
    excludeAcceptAllOption: true,
  }
  if (item.handle) options.startIn = item.handle
  const target = await window.showSaveFilePicker(options)
  if (
    item.handle
      ? await target.isSameEntry(item.handle)
      : target.name.toLowerCase() === item.name.toLowerCase()
  )
    throw Error('不能用副本覆盖原图，请更换文件名')
  if (!/\.png$/i.test(target.name)) throw Error('请选择 PNG 文件名')
  return target
}

async function save(action) {
  if (!ready || busy || opening || (action === 'replace' && !canReplace(entry)))
    return
  lock(true)
  try {
    let localOriginal
    if (action === 'replace' && entry.id == null) {
      if (!entry.handle) status('请重新选择原图以授权写入 · ' + entry.name)
      localOriginal = await authorizeOriginal(entry)
    }
    const name = entry.name.replace(/\.(png|jpe?g|webp)$/i, '') + '-调色.png'
    const target =
      action === 'save' && entry.id == null
        ? await chooseLocalCopy(entry, name)
        : null
    if (action === 'replace') {
      const res = await pixcall.window.showMessageBox({
        type: 'warning',
        title: '覆盖原图',
        message:
          '将替换「' +
          entry.name +
          '」的文件内容，可能丢失元数据和动画。此操作无法在插件中撤销。',
        buttons: ['覆盖', '取消'],
        defaultId: 1,
        cancelId: 1,
      })
      if (res.response !== 0) {
        status('已取消覆盖，原图未修改')
        return
      }
    }
    status('正在处理原尺寸图像…')
    await new Promise((r) => setTimeout(r, 40))
    const out = await exportImage(original, width, height, effective(), (p) =>
      status('正在处理原图 · ' + p + '%'),
    )
    if (action === 'replace') {
      const blob = await new Promise((r) =>
        out.toBlob(r, entry.contentType, 0.96),
      )
      if (!blob || blob.type !== entry.contentType || blob.size > 104857600)
        throw Error('格式不支持或结果超过 100 MB')
      if (localOriginal) await writeLocalFile(localOriginal, blob, entry)
      else
        await pixcall.entries.updateContent(
          entry.id,
          new Uint8Array(await blob.arrayBuffer()),
        )
      status('已覆盖原图，当前编辑仍以打开时的图像为基准')
    } else {
      const blob = await new Promise((resolve) =>
        out.toBlob(resolve, 'image/png'),
      )
      out.width = 0
      if (!blob || blob.size > 104857600)
        throw Error('PNG 编码失败或超过 100 MB')
      if (target) {
        await writeLocalFile(target, blob)
        status('已保存副本 · ' + target.name)
      } else {
        const url = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result)
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(blob)
        })
        if (!url.startsWith('data:image/png')) throw Error('编码失败')
        if (action === 'copy') {
          await pixcall.clipboard.copyImage(url)
          status('图像已复制，可粘贴到素材库')
        } else {
          const parentId = await currentFolder(entry.id)
          await pixcall.entries.create({ name, url, parentId })
          status('已保存副本到原图目录 · ' + name)
        }
      }
    }
    if (action !== 'copy') {
      active.saved = signature(state)
      labelDoc(active)
    }
  } catch (e) {
    if (e.name === 'AbortError') status('已取消保存')
    else if (e.name === 'SecurityError')
      status('此窗口不支持本地文件写入，请使用「复制图像」')
    else if (e.name === 'NotAllowedError')
      status('未获得写入权限，请检查文件权限或保存副本')
    else status('处理失败 · ' + String(e).slice(0, 75))
  } finally {
    lock(false)
  }
}
actions.forEach((id) => ($(id).onclick = () => save(id)))
function phase(message) {
  $('phase').textContent = message
  status(message)
  performance.mark(message)
}
const docs = []
const docStrip = $('documents')
const checkTabs = () =>
  docStrip.classList.toggle(
    'overflowing',
    docStrip.scrollWidth > docStrip.clientWidth,
  )
new ResizeObserver(checkTabs).observe(docStrip)
new MutationObserver(checkTabs).observe(docStrip, {
  childList: true,
  subtree: true,
})
let active,
  opening = false,
  connecting = false
function signature(s) {
  return JSON.stringify([
    s.curves,
    s.brightness,
    s.contrast,
    s.amount,
    s.radius,
    s.threshold,
    s.enabled,
  ])
}
function labelDoc(doc) {
  const dirty = doc.saved !== signature(doc.state)
  const label = (dirty ? '●  ' : '') + doc.entry.name
  if (doc.title.textContent !== label) doc.title.textContent = label
  doc.node.classList.toggle('current', doc === active)
}
function activate(doc) {
  if (busy || doc === active) return
  if (active)
    Object.assign(active, {
      tab,
      channel,
      selected,
      offsetX,
      offsetY,
      actual,
      preview: $('preview').checked,
    })
  preview.clear()
  cancelAnimationFrame(frame)
  holding = drag = false
  handle = null
  active = doc
  ;({
    state,
    entry,
    original,
    width,
    height,
    tab,
    channel,
    selected,
    actual,
    offsetX,
    offsetY,
  } = doc)
  ready = true
  $('preview').checked = doc.preview
  $('channel').selectedIndex = channel
  $('fit').classList.toggle('active', !actual)
  $('actual').classList.toggle('active', actual)
  photo.style.cursor = actual ? 'grab' : 'default'
  $('size').textContent = width + ' × ' + height
  controls.forEach((c) => c.sync())
  for (let i = 0; i < 4; i++) hist[i].set(doc.hist[i])
  tabs[tab].click()
  docs.forEach(labelDoc)
  doc.node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  $('loading').hidden = true
  lock(false)
  status(
    entry.id == null
      ? !canReplace(entry)
        ? '此窗口未提供原图写入权限 · 可保存副本或复制图像'
        : entry.handle
          ? '外部图片 · 覆盖前会请求确认'
          : '外部图片 · 覆盖时请重新选择同一文件授权'
      : '副本保存到原图所在目录 · 可拖入图片另开标签',
  )
  photo.width = 0
  update()
}
function addDocument(item, image) {
  const w = image.naturalWidth || image.width,
    h = image.naturalHeight || image.height
  if (!w || !h) throw Error('图片尺寸无效')
  if (
    w * h > 64000000 ||
    docs.reduce((sum, d) => sum + d.width * d.height, 0) + w * h > 96000000
  )
    throw Error('图片占用过大，请缩小图片或关闭其他标签')
  const node = document.createElement('div'),
    title = document.createElement('button'),
    close = document.createElement('button')
  const doc = {
    original: image,
    width: w,
    height: h,
    entry: item,
    node,
    title,
    state: fresh(),
    channel: 0,
    tab: 0,
    selected: 0,
    actual: false,
    preview: true,
    offsetX: 0,
    offsetY: 0,
    hist: hist.map(() => new Uint32Array(256)),
  }
  doc.saved = signature(doc.state)
  title.title = item.name
  title.onclick = () => activate(doc)
  close.textContent = '×'
  close.ariaLabel = '关闭 ' + item.name
  close.onclick = () => requestClose(doc)
  node.className = 'doc'
  node.append(title, close)
  $('documents').append(node)
  docs.push(doc)
  activate(doc)
  requestAnimationFrame(() =>
    setTimeout(() => {
      if (!docs.includes(doc)) return
      try {
        const sample = document.createElement('canvas'),
          s = Math.min(1, 600 / Math.max(w, h))
        sample.width = Math.max(1, w * s)
        sample.height = Math.max(1, h * s)
        const c = sample.getContext('2d')
        c.drawImage(image, 0, 0, sample.width, sample.height)
        const { data } = c.getImageData(0, 0, sample.width, sample.height)
        for (let i = 0; i < data.length; i += 4)
          if (data[i + 3]) {
            doc.hist[0][
              Math.round(
                0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2],
              )
            ]++
            for (let j = 0; j < 3; j++) doc.hist[j + 1][data[i + j]]++
          }
        if (doc === active) {
          hist.forEach((a, i) => a.set(doc.hist[i]))
          draw()
        }
      } catch {
        if (doc === active) status('无法读取图片直方图')
      }
    }, 0),
  )
}
async function requestClose(doc) {
  const dialog = $('discard')
  if (busy || dialog.open) return
  if (opening) {
    status('请等待图片读取完成')
    return
  }
  const dirty = (doc ? [doc] : docs).filter(
    (d) => signature(d.state) !== d.saved,
  )
  if (dirty.length) {
    $('warning').textContent =
      dirty.map((d) => d.entry.name).join('、') + ' 的调整尚未保存。'
    dialog.returnValue = 'cancel'
    dialog.showModal()
    await new Promise((resolve) => (dialog.onclose = resolve))
    if (dialog.returnValue !== 'discard') return
  }
  if (!doc) {
    lock(true)
    try {
      await pixcall.window.close()
    } catch {
      status('无法关闭，请使用 Pixcall 窗口关闭按钮')
    } finally {
      lock(false)
    }
    return
  }
  const i = docs.indexOf(doc)
  if (i < 0) return
  docs.splice(i, 1)
  doc.node.remove()
  doc.original.close?.()
  if (active === doc) {
    active = null
    if (docs.length) activate(docs[Math.min(i, docs.length - 1)])
    else {
      ready = false
      original = entry = null
      preview.clear()
      cancelAnimationFrame(frame)
      state = fresh()
      selected = channel = 0
      hist.forEach((h) => h.fill(0))
      photo.width = 0
      $('size').textContent = ''
      $('loading').hidden = false
      $('retry').hidden = false
      phase('拖入图片或点击「＋ 打开」')
      lock(false)
      update()
    }
  }
}
$('close').onclick = () => requestClose()
$('open').onclick = async () => {
  if (!window.showOpenFilePicker) return $('files').click()
  try {
    const handles = await window.showOpenFilePicker({
      multiple: true,
      types: [
        {
          description: '图片',
          accept: {
            'image/png': ['.png'],
            'image/jpeg': ['.jpeg', '.jpg'],
            'image/webp': ['.webp'],
          },
        },
      ],
    })
    await openFiles(await Promise.all(handles.map((h) => h.getFile())), handles)
  } catch (e) {
    if (e.name === 'AbortError') return
    $('files').click()
  }
}
window.addEventListener('keydown', (e) => {
  if ($('discard').open || busy) return
  if (e.key === 'Escape') {
    e.preventDefault()
    requestClose()
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'o') {
    e.preventDefault()
    $('open').click()
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'w') {
    e.preventDefault()
    requestClose(active)
  }
})
window.addEventListener('blur', () => {
  if (holding) {
    holding = false
    update()
  }
})
async function openFiles(files, handles = []) {
  if (busy || opening || $('discard').open) {
    status('请等待当前操作完成后再打开图片')
    return
  }
  if (!files.length) {
    status('未获取到图片文件，请从资源管理器拖入文件或点击「＋ 打开」')
    return
  }
  opening = true
  lock(false)
  const errors = []
  try {
    for (const [index, file] of files.entries()) {
      if (docs.length >= 12) {
        errors.push('最多同时打开 12 张图片')
        break
      }
      let image
      try {
        if (
          !/^image\/(png|jpeg|webp)$/i.test(file.type) &&
          !(file.type === '' && /\.(png|jpe?g|webp)$/i.test(file.name))
        )
          throw Error('仅支持 PNG、JPEG、WebP')
        if (!file.size || file.size > 104857600)
          throw Error('文件为空或超过 100 MB')
        status('正在读取 ' + file.name)
        image = await createImageBitmap(file)
        const handle = await handles[index]
        addDocument(
          {
            name: file.name,
            file,
            contentType:
              file.type ||
              (/\.png$/i.test(file.name)
                ? 'image/png'
                : /\.webp$/i.test(file.name)
                  ? 'image/webp'
                  : 'image/jpeg'),
            handle: handle?.kind === 'file' ? handle : null,
          },
          image,
        )
      } catch (e) {
        image?.close()
        errors.push(file.name + ' · ' + e.message)
      }
    }
  } finally {
    opening = false
    lock(false)
    if (errors.length)
      status(
        errors[0] +
          (errors.length > 1 ? ' 等 ' + errors.length + ' 项未打开' : ''),
      )
  }
}
$('files').onchange = (e) => {
  openFiles([...e.target.files])
  e.target.value = ''
}
window.addEventListener('dragover', (e) => {
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  $('drop').hidden = false
})
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('drop').hidden = true
})
window.addEventListener('drop', (e) => {
  e.preventDefault()
  $('drop').hidden = true
  const items = [...e.dataTransfer.items].filter((i) => i.kind === 'file')
  const handles = items.map(async (item) => {
    try {
      return await item.getAsFileSystemHandle?.()
    } catch {
      return null
    }
  })
  openFiles([...e.dataTransfer.files], handles)
})
async function waitForHost(request) {
  let timer
  try {
    return await Promise.race([
      request,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error('Pixcall 连接超时，请重试')),
          12000,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
async function init() {
  if (connecting || active) return
  connecting = true
  $('retry').hidden = true
  const slow = setTimeout(() => {
    if (!active) status('仍在等待 Pixcall，可以先拖入本地图片')
  }, 5000)
  try {
    phase('正在连接 Pixcall…')
    const context = await waitForHost(pixcall.getContext())
    if (active) return
    phase('正在获取所选图片…')
    const ids = context.invocation?.selection?.entryIds
    const [item] = ids?.length
      ? await waitForHost(pixcall.entries.getByIds([ids[0]]))
      : (await waitForHost(pixcall.entries.listSelected())).entries
    if (active) return
    if (
      !item ||
      !['image/png', 'image/jpeg', 'image/webp'].includes(item.contentType)
    )
      throw Error('请选择 JPEG、PNG 或 WebP 图片')
    phase('正在读取原图…')
    const image = new Image()
    image.decoding = 'async'
    image.crossOrigin = 'anonymous'
    image.src = context.library.fileServer + '/masters/' + item.id
    let timer
    try {
      await Promise.race([
        image.decode(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('原图加载超时')), 30000)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
    if (!active) addDocument(item, image)
  } catch (e) {
    if (!active) {
      phase('无法打开图片 · ' + e.message)
      $('retry').hidden = false
    }
  } finally {
    connecting = false
    clearTimeout(slow)
  }
}
$('retry').onclick = init
lock(false)
update()
window.addEventListener('load', () => setTimeout(init, 0), { once: true })
