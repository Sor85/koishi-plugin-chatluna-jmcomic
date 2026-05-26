// ZIP 依赖回归测试。
// 避免引入在部分 Koishi 安装环境中入口文件不稳定的 buffer-crc32 版本。

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const loadPackage = createRequire(import.meta.url)

function readBufferCrc32Package() {
  let directory = dirname(loadPackage.resolve('buffer-crc32'))

  while (directory !== dirname(directory)) {
    const packagePath = join(directory, 'package.json')

    try {
      return JSON.parse(readFileSync(packagePath, 'utf8')) as {
        main: string
        version: string
      }
    } catch {
      directory = dirname(directory)
    }
  }

  throw new Error('Cannot find buffer-crc32 package.json')
}

describe('zip dependencies', () => {
  it('uses buffer-crc32 with index.js entry', () => {
    const packageJson = readBufferCrc32Package()

    expect(packageJson.version).toMatch(/^0\./)
    expect(packageJson.main).toBe('index.js')
  })
})
