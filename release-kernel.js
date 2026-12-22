import { readFileSync } from 'node:fs'

// Exercise the exact bytes shipped to Pixcall, without a second on-disk copy.
export function releaseKernel() {
  const worker = readFileSync('dist/worker.js', 'utf8')
  const encoded = worker.match(/["'](AGFzbQ[A-Za-z0-9+/=]+)["']/)?.[1]
  if (!encoded) throw Error('发布包缺少 Rust 内核，请重新构建')
  const bytes = Buffer.from(encoded, 'base64')
  if (!WebAssembly.validate(bytes)) throw Error('发布包内核无效')
  return bytes
}
