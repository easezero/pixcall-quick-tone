export function canReplace(item) {
  return (
    item?.id != null ||
    typeof item?.handle?.createWritable === 'function' ||
    typeof window.showOpenFilePicker === 'function'
  )
}

// A File from <input> alone does not give write access. Re-select explicitly,
// and compare the contents, not just the basename, before accepting a new handle.
async function verifyFile(item, handle) {
  const current = await handle.getFile()
  const source = item.file
  const changed = () => Error('原图已变化或所选文件不匹配，请重新打开原图')
  if (
    !source ||
    current.name !== source.name ||
    current.size !== source.size ||
    current.lastModified !== source.lastModified
  )
    throw changed()
  if (item.handle === handle) return
  for (let offset = 0; offset < current.size; offset += 1048576) {
    const buffers = await Promise.all(
      [source, current].map((file) =>
        file.slice(offset, offset + 1048576).arrayBuffer(),
      ),
    )
    const [a, b] = buffers.map((buffer) => new Uint8Array(buffer))
    if (!a.every((value, i) => value === b[i])) throw changed()
  }
}

export async function authorizeOriginal(item) {
  let handle = item.handle
  if (typeof handle?.createWritable !== 'function') {
    if (!window.showOpenFilePicker)
      throw Error('窗口未提供写入权限，请保存副本')
    ;[handle] = await window.showOpenFilePicker({ multiple: false })
  }
  if (typeof handle?.createWritable !== 'function')
    throw Error('该文件不可写，请保存副本')
  if (
    handle.requestPermission &&
    (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted'
  ) {
    throw Error('未获原图写入权限，原文件未修改')
  }
  await verifyFile(item, handle)
  return handle
}

export async function writeLocalFile(target, blob, item = null) {
  // Recheck after the confirmation dialog and export, before opening a writer.
  if (item) await verifyFile(item, target)
  const stream = await target.createWritable()
  try {
    await stream.write(blob)
    await stream.close()
  } catch (error) {
    await stream.abort().catch(() => {})
    throw error
  }
  if (item) {
    item.handle = target
    item.file = await target.getFile().catch(() => null)
  }
}
