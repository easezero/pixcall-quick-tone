import { processPixels } from './filters.js'

// Each lane processes one task at a time. Keep one reusable preview worker.
export class Engine {
  async run(source, state, scale, preview = false) {
    if (this.disabled) return this.fallback(source, state, scale)
    try {
      const result = await new Promise((resolve, reject) => {
        this.worker ??= new Worker('worker.js')
        const timer = setTimeout(
          () => reject(Error('处理超时')),
          preview ? 12000 : 60000,
        )
        const fail = () => {
          clearTimeout(timer)
          reject(Error('图像线程异常'))
        }
        this.worker.onmessageerror = this.worker.onerror = fail
        this.worker.onmessage = ({ data }) => {
          clearTimeout(timer)
          resolve(data)
        }
        try {
          this.worker.postMessage({
            pixels: this.source === source ? null : source,
            state,
            scale,
            preview,
          })
        } catch {
          fail()
        }
      })
      this.source = preview ? source : null
      return result
    } catch {
      this.dispose()
      this.disabled = true
      return this.fallback(source, state, scale)
    }
  }
  async fallback(source, state, scale) {
    const pixels = structuredClone(source)
    processPixels(pixels, state, scale)
    return { pixels, engine: 'JS' }
  }
  dispose() {
    this.worker?.terminate()
    this.source = this.worker = null
  }
}

export class Preview {
  engine = new Engine()
  revision = 0
  invalidate() {
    this.revision++
    this.pending = null
  }
  clear() {
    this.invalidate()
    this.cache = null
    if (!this.running) this.engine.dispose()
    else this.release = true
  }
  async submit(key, read, state, scale, show, fail) {
    this.pending = { key, read, state, scale, show, fail, id: this.revision }
    if (this.running) return
    this.running = true
    try {
      while (this.pending) {
        const task = this.pending
        this.pending = null
        try {
          if (this.cache?.key !== task.key)
            this.cache = { key: task.key, pixels: task.read() }
          const output = await this.engine.run(
            this.cache.pixels,
            task.state,
            task.scale,
            true,
          )
          if (task.id === this.revision) task.show(output)
        } catch (error) {
          if (task.id === this.revision) task.fail(error)
        }
        if (this.release) {
          this.engine.dispose()
          this.release = false
        }
      }
    } finally {
      this.running = false
    }
  }
}

// Rows overlap by the exact Gaussian support. Always read from the untouched original.
export async function exportImage(original, width, height, state, progress) {
  if (width > 32767 || height > 32767 || width * height > 64000000)
    throw Error('图片超过安全导出尺寸（6400 万像素或单边 32767）')
  const out = document.createElement('canvas')
  out.width = width
  out.height = height
  const ctx = out.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('无法分配导出画布')
  const engine = new Engine()
  const pad = state.amount
    ? Math.ceil(Math.fround(Math.fround(Math.max(0.4, state.radius)) * 3))
    : 0
  const rows = Math.max(64, Math.floor(2000000 / width))
  try {
    for (let y = 0; y < height; y += rows) {
      const h = Math.min(rows, height - y),
        start = Math.max(0, y - pad),
        end = Math.min(height, y + h + pad)
      const slice = document.createElement('canvas')
      slice.width = width
      slice.height = end - start
      const c = slice.getContext('2d')
      c.drawImage(original, 0, -start)
      const input = c.getImageData(0, 0, width, end - start)
      slice.width = 0
      const { pixels } = await engine.run(input, state, 1)
      ctx.putImageData(pixels, 0, start, 0, y - start, width, h)
      progress(Math.round((100 * (y + h)) / height))
    }
    return out
  } finally {
    engine.dispose()
  }
}
