export const clamp = (v, min = 0, max = 255) => Math.max(min, Math.min(max, v))
export const straight = () => [
  [0, 0],
  [255, 255],
]
// Shape-preserving cubic Hermite interpolation
export function curve(points) {
  const slopes = points
    .slice(1)
    .map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]))
  const m = points.map((_, i) => {
    const a = slopes[i - 1],
      b = slopes[i]
    return i === 0
      ? b
      : b === undefined
        ? a
        : a * b <= 0
          ? 0
          : (2 * a * b) / (a + b)
  })
  let i = 0
  return Uint8ClampedArray.from({ length: 256 }, (_, x) => {
    if (x <= points[0][0]) return points[0][1]
    if (x >= points.at(-1)[0]) return points.at(-1)[1]
    while (x > points[i + 1][0]) i++
    const [l, u] = points[i],
      [r, v] = points[i + 1],
      d = r - l,
      t = (x - l) / d
    return (
      u +
      (v - u) * t * t * (3 - 2 * t) +
      d * t * (1 - t) * ((1 - t) * m[i] - t * m[i + 1])
    )
  })
}
export function lookup(settings) {
  const { curves, brightness, contrast, amount, radius, threshold } = settings
  const [master, ...rgb] = curves.map(curve)
  const tables = rgb.map((table) =>
    Uint8ClampedArray.from(master, (v) => {
      const x = table[v] / 255
      const b = brightness / 150
      const y = b >= 0 ? x + (1 - x) * b : x * (1 + b)
      return 255 * ((y - 0.5) * 2 ** (contrast / 75) + 0.5)
    }),
  )
  return tables
}
export function processPixels(
  { data, width: w, height: h },
  settings,
  scale = 1,
) {
  const tables = lookup(settings)
  const { amount, radius, threshold } = settings
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) data[i + c] = tables[c][data[i + c]]
  }
  if (!amount) return
  // Separable Gaussian, weighted by alpha to avoid dark fringes.
  const sigma = Math.max(0.4, radius * scale),
    n = Math.ceil(3 * sigma)
  const weights = Float32Array.from({ length: 2 * n + 1 }, (_, i) =>
    Math.exp(-0.5 * ((i - n) / sigma) ** 2),
  )
  const rows = new Float32Array(w * (2 * n + 1) * 4)
  for (let y = 0; y < h; y++) {
    for (let j = y ? y + n : 0; j <= Math.min(y + n, h - 1); j++) {
      for (let x = 0; x < w; x++) {
        let r = 0,
          g = 0,
          b = 0,
          a = 0
        for (let k = Math.max(-x, -n); k <= Math.min(n, w - x - 1); k++) {
          const i = 4 * (j * w + x + k),
            f = weights[k + n] * data[i + 3]
          r += data[i] * f
          g += data[i + 1] * f
          b += data[i + 2] * f
          a += f
        }
        const p = 4 * ((j % weights.length) * w + x)
        rows[p] = r
        rows[p + 1] = g
        rows[p + 2] = b
        rows[p + 3] = a
      }
    }
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (!data[i + 3]) continue
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let k = Math.max(-y, -n); k <= Math.min(n, h - y - 1); k++) {
        const p = 4 * (((y + k) % weights.length) * w + x),
          f = weights[k + n]
        r += rows[p] * f
        g += rows[p + 1] * f
        b += rows[p + 2] * f
        a += rows[p + 3] * f
      }
      for (let c = 0; c < 3; c++) {
        const diff = data[i + c] - (c === 0 ? r : c === 1 ? g : b) / a
        if (Math.abs(diff) >= threshold) data[i + c] += (diff * amount) / 100
      }
    }
  }
}
