import { releaseKernel } from './release-kernel.js'
import assert from 'node:assert/strict'
import { lookup, straight, curve } from './filters.js'
const wasm = new WebAssembly.Instance(new WebAssembly.Module(releaseKernel()))
  .exports
const lut = curve([
  [30, 0],
  [144, 162],
  [220, 255],
])
assert.equal(lut[29], 0)
assert.equal(lut[144], 162)
assert.equal(lut[221], 255)
const width = 1024,
  height = 768
const data = Uint8ClampedArray.from(
  { length: width * height * 4 },
  (_, i) => (i * 73 + (i >> 12)) % 256,
)
const ptr = wasm.reserve(data.length + 768)
const settings = {
  brightness: 0,
  contrast: 0,
  curves: Array.from({ length: 4 }, straight),
}
const tables = lookup(settings)
function run(radius, amount, threshold, cache = false) {
  const view = new Uint8Array(wasm.memory.buffer, ptr, data.length + 768)
  tables.forEach((row, i) => view.set(row, i * 256))
  view.set(data, 768)
  wasm.filter(width, height, amount, radius, threshold, cache)
}
function output() {
  return new Uint8Array(wasm.memory.buffer, ptr + 768, data.length)
}
function median(fn) {
  const samples = []
  for (let i = 0; i < 9; i++) {
    const start = performance.now()
    fn(i)
    samples.push(performance.now() - start)
  }
  return samples.sort((a, b) => a - b)[4]
}
for (const radius of [1, 3, 10, 20]) {
  run(radius, 1, 0, true)
  for (const [amount, t] of [
    [0.85, 2],
    [5, 0],
    [0.01, 255],
  ]) {
    wasm.adjust(amount, t)
    const cached = output().slice()
    run(radius, amount, t)
    assert.equal(Buffer.compare(cached, output()), 0)
  }
  const before = median((i) => run(radius, 1 + i / 10, i))
  run(radius, 1, 0, true)
  const after = median((i) => wasm.adjust(1 + i / 10, i))
  console.log({ radius, before, after, speedup: before / after })
}

const tall = 2051
const src = Uint8Array.from(
  { length: width * tall * 4 },
  (_, i) => (i * 137 + Math.floor(i / 174)) % 256,
)
function stripe(y, h, radius) {
  const size = width * h * 4
  const addr = wasm.reserve(size + 768)
  const view = new Uint8Array(wasm.memory.buffer, addr, size + 768)
  tables.forEach((t, i) => view.set(t, i * 256))
  view.set(src.subarray(y * width * 4, y * width * 4 + size), 768)
  wasm.filter(width, h, 2, radius, 5, false)
  return new Uint8Array(wasm.memory.buffer, addr + 768, size).slice()
}
const ref = stripe(0, tall, 3.4)
const pad = 11,
  split = 1953
const first = stripe(0, split + pad, 3.4)
const second = stripe(split - pad, tall - split + pad, 3.4)
assert.equal(
  Buffer.compare(
    ref.subarray(0, split * width * 4),
    first.subarray(0, split * width * 4),
  ),
  0,
)
assert.equal(
  Buffer.compare(
    ref.subarray(split * width * 4),
    second.subarray(pad * width * 4),
  ),
  0,
)
console.log('No stripe seams')
