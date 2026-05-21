// ChatLuna 工具注册测试。
// 使用假的 JM 客户端、队列和会话验证工具行为，不访问真实网络。

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Session } from 'koishi'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, type Config } from '../../src/config'
import {
  JmDownloadTool,
  JmSearchTool,
  JmTaskStatusTool,
  registerChatLunaTools,
  sendDownloadResult
} from '../../src/chatluna/tools'
import type { DownloadAlbumInput, DownloadAlbumResult } from '../../src/task/downloader'
import type { TaskQueue } from '../../src/task/queue'

vi.mock('koishi', () => ({
  h: {
    file(
      data: string | Buffer,
      typeOrAttrs?: string | Record<string, unknown>,
      attrs?: Record<string, unknown>
    ) {
      if (typeof typeOrAttrs === 'string') {
        return {
          type: 'file',
          attrs: {
            ...attrs,
            src: `data:${typeOrAttrs};base64,${Buffer.from(data as Buffer).toString('base64')}`
          },
          children: []
        }
      }

      return {
        type: 'file',
        attrs: {
          ...typeOrAttrs,
          src: data
        },
        children: []
      }
    }
  }
}))

function createConfig(overrides: Partial<Config> = {}): Config {
  return { ...defaultConfig, ...overrides }
}

function parseToolResult(value: string) {
  return JSON.parse(value) as Record<string, unknown>
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('registerChatLunaTools', () => {
  it('注册四个工具并返回底层注销函数', () => {
    const disposers = [vi.fn(), vi.fn(), vi.fn(), vi.fn()]
    let disposeIndex = 0
    const registerTool = vi.fn((_name: string, _tool: unknown) => disposers[disposeIndex++])
    const chatluna = {
      platform: { registerTool }
    }

    const result = registerChatLunaTools({
      chatluna: chatluna as never,
      client: {} as never,
      queue: {} as never,
      config: createConfig()
    })

    expect(registerTool.mock.calls.map(([name]) => name)).toEqual([
      'jmcomic_search',
      'jmcomic_info',
      'jmcomic_download',
      'jmcomic_task_status'
    ])
    expect(registerTool.mock.calls.every(([, tool]) => {
      const item = tool as { createTool: () => unknown; selector: () => boolean }
      return typeof item.createTool === 'function' && item.selector()
    })).toBe(true)
    expect(result).toHaveLength(4)

    for (const dispose of result) dispose()

    expect(disposers.map((dispose) => dispose.mock.calls.length)).toEqual([1, 1, 1, 1])
  })
})

describe('JmSearchTool', () => {
  it('调用搜索客户端并返回截断后的 JSON', async () => {
    const search = vi.fn(async () => ({
      search_query: '猫',
      total: '3',
      content: [
        {
          id: '100',
          author: '作者 A',
          description: '简介 A',
          name: '标题 A',
          image: 'a.webp',
          category: { id: '1', title: '分类 A' },
          category_sub: { id: '2', title: null }
        },
        {
          id: '101',
          author: '作者 B',
          description: '简介 B',
          name: '标题 B',
          image: 'b.webp',
          category: { id: '1', title: '分类 B' },
          category_sub: { id: '2', title: null }
        },
        {
          id: '102',
          author: '作者 C',
          description: '简介 C',
          name: '标题 C',
          image: 'c.webp',
          category: { id: '1', title: '分类 C' },
          category_sub: { id: '2', title: null }
        }
      ]
    }))
    const tool = new JmSearchTool({ search } as never)

    const result = parseToolResult(await tool.invoke({ query: '猫', limit: 2 }))

    expect(search).toHaveBeenCalledWith('猫')
    expect(result).toEqual({
      ok: true,
      query: '猫',
      total: 3,
      results: [
        {
          id: '100',
          title: '标题 A',
          author: '作者 A',
          category: '分类 A',
          description: '简介 A'
        },
        {
          id: '101',
          title: '标题 B',
          author: '作者 B',
          category: '分类 B',
          description: '简介 B'
        }
      ]
    })
  })
})

describe('JmDownloadTool', () => {
  it('PDF 带密码时返回失败且不入队', async () => {
    const add = vi.fn()
    const tool = new JmDownloadTool({ add } as never, createConfig({ defaultFormat: 'pdf' }))

    const result = parseToolResult(await tool.invoke({ albumId: '123', format: 'pdf', password: 'secret' }))

    expect(result).toEqual({ ok: false, error: 'PDF 第一版不支持密码，请改用 ZIP' })
    expect(add).not.toHaveBeenCalled()
  })

  it('PDF 使用默认密码时也返回失败且不入队', async () => {
    const add = vi.fn()
    const tool = new JmDownloadTool(
      { add } as never,
      createConfig({ defaultFormat: 'pdf', password: 'default-password' })
    )

    const result = parseToolResult(await tool.invoke({ albumId: '123' }))

    expect(result).toEqual({ ok: false, error: 'PDF 第一版不支持密码，请改用 ZIP' })
    expect(add).not.toHaveBeenCalled()
  })

  it('正常下载入队时带上会话、默认格式和默认密码', async () => {
    const session = { send: vi.fn() } as unknown as Session
    const add = vi.fn(() => ({
      taskId: 'task-1',
      pendingAhead: 2,
      queuePosition: 3
    }))
    const tool = new JmDownloadTool(
      { add } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
      createConfig({ defaultFormat: 'zip', password: 'default-password' })
    )

    const result = parseToolResult(await tool.invoke(
      { albumId: '456' },
      { configurable: { session } } as never
    ))

    expect(add).toHaveBeenCalledWith({
      albumId: '456',
      format: 'zip',
      password: 'default-password',
      session
    })
    expect(result).toMatchObject({
      ok: true,
      taskId: 'task-1',
      status: 'pending',
      pendingAhead: 2,
      queuePosition: 3
    })
    expect(result.message).toEqual(expect.any(String))
  })
})

describe('JmTaskStatusTool', () => {
  it('返回存在任务的状态 JSON', async () => {
    const get = vi.fn(() => ({
      id: 'task-1',
      input: { albumId: '123', format: 'pdf' },
      status: 'completed',
      createdAt: '2026-05-19T00:00:00.000Z',
      result: {
        albumId: '123',
        title: '标题',
        filePath: '/tmp/a.pdf',
        fileName: '标题.pdf',
        extension: 'pdf'
      }
    }))
    const tool = new JmTaskStatusTool({ get } as never)

    const result = parseToolResult(await tool.invoke({ taskId: 'task-1' }))

    expect(get).toHaveBeenCalledWith('task-1')
    expect(result).toEqual({
      ok: true,
      taskId: 'task-1',
      status: 'completed',
      fileName: '标题.pdf',
      error: null
    })
  })

  it('任务不存在时返回错误 JSON', async () => {
    const get = vi.fn(() => undefined)
    const tool = new JmTaskStatusTool({ get } as never)

    const result = parseToolResult(await tool.invoke({ taskId: 'missing' }))

    expect(result).toEqual({ ok: false, error: '任务不存在' })
  })
})

describe('sendDownloadResult', () => {
  it('buffer 模式读取文件并发送带标题文件元素', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jmcomic-tool-'))
    const filePath = join(root, 'result.pdf')
    await writeFile(filePath, 'pdf data')
    const send = vi.fn()

    try {
      await sendDownloadResult({ send } as unknown as Session, {
        albumId: '123',
        title: '标题',
        filePath,
        fileName: 'result.pdf',
        extension: 'pdf'
      }, createConfig({ fileMethod: 'buffer' }))
    } finally {
      await rm(root, { recursive: true, force: true })
    }

    expect(send).toHaveBeenCalledTimes(1)
    const element = send.mock.calls[0][0]
    expect(element.type).toBe('file')
    expect(element.attrs.title).toBe('result.pdf')
    expect(element.attrs.src).toContain('data:application/pdf;base64,')
  })

  it('OneBot 的 buffer 模式优先使用临时下载 URL', async () => {
    const send = vi.fn()
    const dispose = vi.fn()
    const createDownloadUrl = vi.fn(async () => ({
      url: 'http://koishi.local/chatluna-jmcomic/files/token/result.zip',
      dispose
    }))

    await sendDownloadResult({
      platform: 'onebot',
      send
    } as unknown as Session, {
      albumId: '123',
      title: '标题',
      filePath: '/tmp/result.zip',
      fileName: 'result.zip',
      extension: 'zip'
    }, createConfig({ fileMethod: 'buffer' }), { createDownloadUrl })

    expect(createDownloadUrl).toHaveBeenCalledWith(expect.objectContaining({
      filePath: '/tmp/result.zip',
      fileName: 'result.zip'
    }), 'application/zip')
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    const element = send.mock.calls[0][0]
    expect(element.type).toBe('file')
    expect(element.attrs.title).toBe('result.zip')
    expect(element.attrs.src).toBe('http://koishi.local/chatluna-jmcomic/files/token/result.zip')
  })

  it('url 模式缺少临时下载 URL 时返回明确错误', async () => {
    await expect(sendDownloadResult({
      platform: 'onebot',
      send: vi.fn()
    } as unknown as Session, {
      albumId: '123',
      title: '标题',
      filePath: '/tmp/result.zip',
      fileName: 'result.zip',
      extension: 'zip'
    }, createConfig({ fileMethod: 'url' }))).rejects.toThrow('Koishi HTTP 文件下载地址')
  })

  it('file 模式发送 file URL 并保留标题', async () => {
    const send = vi.fn()

    await sendDownloadResult({ send } as unknown as Session, {
      albumId: '123',
      title: '标题',
      filePath: '/tmp/result.zip',
      fileName: 'result.zip',
      extension: 'zip'
    }, createConfig({ fileMethod: 'file' }))

    expect(send).toHaveBeenCalledTimes(1)
    const element = send.mock.calls[0][0]
    expect(element.type).toBe('file')
    expect(element.attrs.title).toBe('result.zip')
    expect(element.attrs.src).toBe('file:///tmp/result.zip')
  })
})
