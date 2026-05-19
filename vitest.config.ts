// Vitest 配置文件。
// 测试只覆盖纯函数和文件生成逻辑，不连接真实 JMComic 网络。

import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node'
  }
})
