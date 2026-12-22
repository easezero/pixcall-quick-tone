import { lookup, processPixels } from './filters.js'
let wasm
try {
  const bytes = Uint8Array.from(atob(WASM), (c) => c.charCodeAt(0))
  wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
} catch (e) {
  console.warn('WASM unavailable', e)
}
let source, cacheKey
self.onmessage = ({ data: { pixels, state, scale, preview } }) => {
  if (pixels) {
    source = pixels
    cacheKey = null
  }
  const { width, height, data } = source
  const output = new ImageData(width, height)
  let reused = false
  if (wasm) {
    try {
      const sigma = Math.max(0.4, state.radius * scale)
      const key = JSON.stringify([
        state.curves,
        state.brightness,
        state.contrast,
        sigma,
      ])
      const cache = preview && state.amount > 0 && width * height <= 3000000
      const ptr = wasm.reserve(data.length + 768)
      if (cache && key === cacheKey) {
        wasm.adjust(state.amount / 100, state.threshold)
        reused = true
      } else {
        const view = new Uint8Array(wasm.memory.buffer, ptr, data.length + 768)
        lookup(state).forEach((t, i) => view.set(t, i * 256))
        view.set(data, 768)
        wasm.filter(
          width,
          height,
          state.amount / 100,
          sigma,
          state.threshold,
          cache,
        )
        cacheKey = cache ? key : null
      }
      output.data.set(
        new Uint8Array(wasm.memory.buffer, ptr + 768, data.length),
      )
    } catch (e) {
      console.warn(e)
      wasm = null
    }
  }
  if (!wasm) {
    output.data.set(data)
    processPixels(output, state, scale)
  }
  self.postMessage({ pixels: output, engine: wasm ? 'Rust' : 'JS', reused }, [
    output.data.buffer,
  ])
  if (!preview) source = null
}
