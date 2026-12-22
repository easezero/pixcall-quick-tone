import { releaseKernel } from './release-kernel.js'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'
const sysroot = execFileSync('rustc', ['--print', 'sysroot'], {encoding:'utf8'}).trim()
const binary = execFileSync('rustc', [
  '--remap-path-prefix', sysroot + '=/rust',
  '--remap-path-prefix', process.cwd() + '=/project',
  'kernel.rs',
  '--crate-type=cdylib',
  '--target=wasm32-unknown-unknown',
  '-Ctarget-feature=+simd128',
  '-Copt-level=3',
  '-Cpanic=abort',
  '-Cstrip=symbols',
  '-o',
  '-',
])
const opts = { bundle: true, minify: true }
if (/d:[\\/]users[\\/]|[a-z]:[\\/]|\/(Users|home)\//i.test(binary.toString('latin1'))) {
  throw Error('Local path found in compiled kernel')
}
const wasm = binary.toString('base64')
await build({
  ...opts,
  entryPoints: ['worker.js'],
  outfile: 'dist/worker.js',
  define: { WASM: JSON.stringify(wasm) },
})
if (!releaseKernel().equals(binary)) throw Error('Rust 内核打包校验失败')
await build({ ...opts, entryPoints: ['app.js'], outfile: 'dist/app.js' })

const html = readFileSync('index.html', 'utf8')
  .replace(
    '<link rel="stylesheet" href="style.css">',
    '<style>' + readFileSync('style.css', 'utf8') + '</style>',
  )
  .replace(
    'src="icon.png"',
    'src="data:image/png;base64,' +
      readFileSync('dist/context-menu@2x.png').toString('base64') +
      '"',
  )
writeFileSync('dist/index.html', html)
