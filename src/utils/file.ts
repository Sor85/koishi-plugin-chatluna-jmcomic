// 文件路径和输出名称工具。
// 所有从 JM 标题生成的路径都必须先经过这里清理。

import { rm } from 'node:fs/promises'

export function sanitizeFileName(fileName: string) {
  const sanitized = fileName
    .replace(/[<>:"/\\|?*()[\]{}!#$&;'`~]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 180)

  return sanitized || 'untitled'
}

export function formatOutputName(template: string, name: string, id: string, index?: number) {
  return sanitizeFileName(
    template
      .split('{{name}}').join(name)
      .split('{{id}}').join(id)
      .split('{{index}}').join(index == null ? '' : String(index))
  )
}

export async function removeDirIfExists(path: string) {
  await rm(path, { recursive: true, force: true })
}
