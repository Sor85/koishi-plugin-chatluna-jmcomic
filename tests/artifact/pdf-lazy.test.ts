// PDF 依赖加载测试。
// 确保插件启动阶段不会因为 pdf-lib 缺失而直接失败。

import { describe, expect, it, vi } from 'vitest'

describe('pdf artifact module', () => {
  it('does not require pdf-lib while importing the module', async () => {
    vi.resetModules()
    vi.doMock('pdf-lib', () => {
      throw new Error('Cannot find module pdf-lib')
    })

    await expect(import('../../src/artifact/pdf')).resolves.toHaveProperty('createPdfFromImages')

    vi.doUnmock('pdf-lib')
    vi.resetModules()
  })
})
