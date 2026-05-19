// 文件工具测试。
// 覆盖文件名清理和输出文件名模板，避免平台非法字符进入文件路径。

import { describe, expect, it } from 'vitest'
import { formatOutputName, sanitizeFileName } from '../../src/utils/file'

describe('sanitizeFileName', () => {
  it('replaces unsafe characters', () => {
    expect(sanitizeFileName('a/b:c*? <x>')).toBe('a_b_c_x')
  })

  it('uses fallback for empty names', () => {
    expect(sanitizeFileName('***')).toBe('untitled')
  })
})

describe('formatOutputName', () => {
  it('replaces known placeholders and sanitizes result', () => {
    expect(formatOutputName('{{name}} ({{id}})', 'A/B', '123')).toBe('A_B_123')
  })
})
