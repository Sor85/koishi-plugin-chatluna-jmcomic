// ChatLuna 工具注册测试。
// 使用假的 JM 客户端、队列和会话验证工具行为，不访问真实网络。

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Session } from 'koishi'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, type Config } from '../../src/config'
import {
  JmBrowseTool,
  JmDownloadTool,
  JmInfoTool,
  JmSearchTool,
  registerChatLunaTools,
  sendDownloadResult
} from '../../src/chatluna/tools'
import type { DownloadAlbumInput, DownloadAlbumResult } from '../../src/task/downloader'
import type { QueueTask, TaskQueue } from '../../src/task/queue'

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

function getObjectShapeKeys(schema: unknown): string[] {
  let current = schema as { shape?: Record<string, unknown>; innerType?: () => unknown }
  while (!current.shape && current.innerType) {
    current = current.innerType() as { shape?: Record<string, unknown>; innerType?: () => unknown }
  }

  return Object.keys(current.shape ?? {})
}

function createDownloadResult(overrides: Partial<DownloadAlbumResult> = {}): DownloadAlbumResult {
  return {
    albumId: '123',
    title: '标题',
    filePath: '/tmp/result.pdf',
    fileName: 'result.pdf',
    extension: 'pdf',
    ...overrides
  }
}

function createCompletedTask(
  taskId: number,
  result: DownloadAlbumResult
): QueueTask<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult> {
  return {
    id: taskId,
    input: { albumId: result.albumId, format: result.extension },
    status: 'completed',
    createdAt: '2026-05-26T00:00:00.000Z',
    processedAt: '2026-05-26T00:01:00.000Z',
    result
  }
}

function createFailedTask(
  taskId: number,
  albumId: string,
  error: string
): QueueTask<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult> {
  return {
    id: taskId,
    input: { albumId, format: 'pdf' },
    status: 'failed',
    createdAt: '2026-05-26T00:00:00.000Z',
    processedAt: '2026-05-26T00:01:00.000Z',
    error
  }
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
      'jmcomic_browse',
      'jmcomic_info',
      'jmcomic_download'
    ])
    expect(registerTool.mock.calls.every(([, tool]) => {
      const item = tool as { createTool: () => unknown; selector: () => boolean; description?: string }
      return typeof item.createTool === 'function' && item.selector()
    })).toBe(true)
    expect(registerTool.mock.calls.map(([, tool]) => {
      return (tool as { description?: string }).description
    })).toEqual([
      defaultConfig.searchTool.description,
      defaultConfig.browseTool.description,
      defaultConfig.infoTool.description,
      defaultConfig.downloadTool.description
    ])
    expect(result).toHaveLength(4)

    for (const dispose of result) dispose()

    expect(disposers.map((dispose) => dispose.mock.calls.length)).toEqual([1, 1, 1, 1])
  })

  it('按工具配置注册名称、描述并跳过关闭的工具', () => {
    const disposers = [vi.fn(), vi.fn(), vi.fn()]
    let disposeIndex = 0
    const registerTool = vi.fn((_name: string, _tool: unknown) => disposers[disposeIndex++])
    const chatluna = {
      platform: { registerTool }
    }

    const result = registerChatLunaTools({
      chatluna: chatluna as never,
      client: {} as never,
      queue: {} as never,
      config: createConfig({
        enabledTools: undefined,
        searchTool: {
          enabled: true,
          toolName: 'custom_search',
          description: '自定义搜索描述'
        },
        infoTool: {
          enabled: false,
          toolName: 'custom_info',
          description: '自定义详情描述'
        }
      })
    })

    expect(registerTool.mock.calls.map(([name]) => name)).toEqual([
      'custom_search',
      'jmcomic_browse',
      'jmcomic_download'
    ])

    const searchTool = registerTool.mock.calls[0][1] as { createTool: () => { name: string; description: string } }
    expect(searchTool.createTool()).toMatchObject({
      name: 'custom_search',
      description: '自定义搜索描述'
    })
    expect(result).toHaveLength(3)
  })

  it('按复选框列表注册启用的工具', () => {
    const registerTool = vi.fn(() => vi.fn())
    const chatluna = {
      platform: { registerTool }
    }

    registerChatLunaTools({
      chatluna: chatluna as never,
      client: {} as never,
      queue: {} as never,
      config: createConfig({
        enabledTools: ['searchTool', 'downloadTool'],
        searchTool: {
          enabled: false,
          toolName: 'custom_search',
          description: '自定义搜索描述'
        }
      })
    })

    expect(registerTool.mock.calls.map(([name]) => name)).toEqual([
      'custom_search',
      'jmcomic_download'
    ])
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

describe('JmBrowseTool', () => {
  it('调用分类浏览客户端并返回分页 JSON', async () => {
    const browse = vi.fn(async () => ({
      search_query: '',
      total: '30',
      content: [
        {
          id: '200',
          author: '作者 A',
          description: '简介 A',
          name: '标题 A',
          image: 'a.webp',
          category: { id: '1', title: '分类 A' },
          category_sub: { id: '2', title: null }
        }
      ]
    }))
    const tool = new JmBrowseTool({ browse } as never)

    const result = parseToolResult(await tool.invoke({
      page: 2,
      time: 'week',
      category: 'hanman',
      orderBy: 'view',
      limit: 1
    }))

    expect(browse).toHaveBeenCalledWith({
      page: 2,
      time: 'week',
      category: 'hanman',
      orderBy: 'view'
    })
    expect(result).toEqual({
      ok: true,
      page: 2,
      total: 30,
      params: {
        time: 'week',
        category: 'hanman',
        orderBy: 'view'
      },
      results: [
        {
          id: '200',
          title: '标题 A',
          author: '作者 A',
          category: '分类 A',
          description: '简介 A'
        }
      ]
    })
  })
})

describe('JmInfoTool', () => {
  it('返回详情时包含简介、发布时间、封面和章节列表', async () => {
    const getAlbumById = vi.fn(async () => ({
      id: '123',
      name: '标题',
      description: '简介',
      cover: 'cover.webp',
      publishedAt: '2026-05-20',
      authors: ['作者'],
      tags: ['标签'],
      actors: ['角色'],
      likes: '10',
      totalViews: '20',
      series: [{ id: '123', name: '第 1 章', sort: '1' }],
      photos: [{ id: '123', name: '第 1 章', images: ['1.webp'] }]
    }))
    const tool = new JmInfoTool({ getAlbumById } as never)

    const result = parseToolResult(await tool.invoke({ albumId: '123' }))

    expect(result).toMatchObject({
      ok: true,
      id: '123',
      title: '标题',
      description: '简介',
      cover: 'cover.webp',
      publishedAt: '2026-05-20',
      chapters: [{ id: '123', title: '第 1 章', sort: '1', pageCount: 1 }]
    })
  })
})

describe('JmDownloadTool', () => {
  it('PDF 带密码时等待任务完成并返回最终成功结果', async () => {
    const downloadResult = createDownloadResult()
    const add = vi.fn(() => ({
      taskId: 10,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const waitForTask = vi.fn(async () => createCompletedTask(10, downloadResult))
    const tool = new JmDownloadTool({ add, waitForTask } as never, createConfig({ defaultFormat: 'pdf' }))

    const result = parseToolResult(await tool.invoke({ albumId: '123', format: 'pdf', password: 'secret' }))

    expect(add).toHaveBeenCalledWith({
      albumId: '123',
      format: 'pdf',
      password: 'secret',
      session: undefined
    })
    expect(waitForTask).toHaveBeenCalledWith(10)
    expect(result).toEqual({
      ok: true,
      taskId: 10,
      status: 'completed',
      albumId: '123',
      title: '标题',
      fileName: 'result.pdf',
      fileUrl: null,
      password: 'secret'
    })
  })

  it('PDF 使用默认密码时返回最终结果中的密码', async () => {
    const downloadResult = createDownloadResult()
    const add = vi.fn(() => ({
      taskId: 11,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const waitForTask = vi.fn(async () => createCompletedTask(11, downloadResult))
    const tool = new JmDownloadTool(
      { add, waitForTask } as never,
      createConfig({ defaultFormat: 'pdf', password: 'default-password' })
    )

    const result = parseToolResult(await tool.invoke({ albumId: '123' }))

    expect(add).toHaveBeenCalledWith({
      albumId: '123',
      format: 'pdf',
      password: 'default-password',
      session: undefined
    })
    expect(result).toMatchObject({
      ok: true,
      taskId: 11,
      status: 'completed',
      password: 'default-password'
    })
  })

  it('正常下载时带上会话、默认格式和默认密码并返回最终成功结果', async () => {
    const session = { send: vi.fn() } as unknown as Session
    const add = vi.fn(() => ({
      taskId: 1,
      pendingAhead: 2,
      queuePosition: 3
    }))
    const waitForTask = vi.fn(async () => createCompletedTask(1, createDownloadResult({
      albumId: '456',
      extension: 'zip',
      fileName: 'result.zip'
    })))
    const tool = new JmDownloadTool(
      { add, waitForTask } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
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
    expect(waitForTask).toHaveBeenCalledWith(1)
    expect(result).toMatchObject({
      ok: true,
      taskId: 1,
      status: 'completed',
      albumId: '456',
      fileName: 'result.zip'
    })
    expect(result).not.toHaveProperty('pendingAhead')
    expect(result).not.toHaveProperty('queuePosition')
    expect(result).not.toHaveProperty('message')
  })

  it('下载入队时不再保存 ChatLuna 会话 ID', async () => {
    const session = { send: vi.fn() } as unknown as Session
    const add = vi.fn(() => ({
      taskId: 1,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const waitForTask = vi.fn(async () => createCompletedTask(1, createDownloadResult({
      albumId: '456'
    })))
    const tool = new JmDownloadTool(
      { add, waitForTask } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
      createConfig()
    )

    await tool.invoke(
      { albumId: '456' },
      { configurable: { session, conversationId: 'conversation-1' } } as never
    )

    expect(add).toHaveBeenCalledWith({
      albumId: '456',
      format: 'pdf',
      password: undefined,
      session
    })
  })

  it('默认允许 AI 在下载工具中指定导出格式', () => {
    const tool = new JmDownloadTool({ add: vi.fn() } as never, createConfig())

    expect(getObjectShapeKeys(tool.schema)).toContain('format')
  })

  it('关闭后不向 AI 暴露导出格式字段并始终使用默认格式', async () => {
    const add = vi.fn(() => ({
      taskId: 12,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const waitForTask = vi.fn(async () => createCompletedTask(12, createDownloadResult({
      extension: 'zip',
      fileName: 'result.zip'
    })))
    const tool = new JmDownloadTool(
      { add, waitForTask } as never,
      createConfig({ allowAIChangeFormat: false, defaultFormat: 'zip' })
    )

    const result = parseToolResult(await tool.invoke({ albumId: '123', format: 'pdf' }))

    expect(getObjectShapeKeys(tool.schema)).not.toContain('format')
    expect(add).toHaveBeenCalledWith({
      albumId: '123',
      format: 'zip',
      password: undefined,
      session: undefined
    })
    expect(result).toMatchObject({
      ok: true,
      taskId: 12,
      status: 'completed',
      fileName: 'result.zip'
    })
  })

  it('一次下载多个本子时等待全部任务结束并返回最终结果列表', async () => {
    const session = { send: vi.fn() } as unknown as Session
    const add = vi.fn()
      .mockReturnValueOnce({ taskId: 21, pendingAhead: 0, queuePosition: 1 })
      .mockReturnValueOnce({ taskId: 22, pendingAhead: 1, queuePosition: 2 })
    const waitForTask = vi.fn(async (taskId: number) => {
      if (taskId === 21) return createCompletedTask(21, createDownloadResult({
        albumId: '123',
        title: '标题 123',
        fileName: '123.pdf'
      }))
      return createCompletedTask(22, createDownloadResult({
        albumId: '456',
        title: '标题 456',
        fileName: '456.pdf'
      }))
    })
    const tool = new JmDownloadTool(
      { add, waitForTask } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
      createConfig({ defaultFormat: 'zip', password: 'default-password' })
    )

    const result = parseToolResult(await tool.invoke(
      { albumIds: ['123', '456'], format: 'pdf' },
      { configurable: { session } } as never
    ))

    expect(add).toHaveBeenCalledTimes(2)
    expect(add).toHaveBeenNthCalledWith(1, {
      albumId: '123',
      format: 'pdf',
      password: 'default-password',
      session
    })
    expect(add).toHaveBeenNthCalledWith(2, {
      albumId: '456',
      format: 'pdf',
      password: 'default-password',
      session
    })
    expect(waitForTask).toHaveBeenNthCalledWith(1, 21)
    expect(waitForTask).toHaveBeenNthCalledWith(2, 22)
    expect(result).toEqual({
      ok: true,
      status: 'completed',
      taskIds: [21, 22],
      results: [
        {
          ok: true,
          taskId: 21,
          status: 'completed',
          albumId: '123',
          title: '标题 123',
          fileName: '123.pdf',
          fileUrl: null,
          password: 'default-password'
        },
        {
          ok: true,
          taskId: 22,
          status: 'completed',
          albumId: '456',
          title: '标题 456',
          fileName: '456.pdf',
          fileUrl: null,
          password: 'default-password'
        }
      ]
    })
  })

  it('传入重复本子 ID 时只入队一次', async () => {
    const add = vi.fn()
      .mockReturnValueOnce({ taskId: 23, pendingAhead: 0, queuePosition: 1 })
      .mockReturnValueOnce({ taskId: 24, pendingAhead: 0, queuePosition: 1 })
    const waitForTask = vi.fn(async (taskId: number) => createCompletedTask(taskId, createDownloadResult({
      albumId: taskId === 23 ? '123' : '456'
    })))
    const tool = new JmDownloadTool({ add, waitForTask } as never, createConfig())

    const result = parseToolResult(await tool.invoke({ albumIds: ['123', '123', '456'], albumId: '123' }))

    expect(add).toHaveBeenCalledTimes(2)
    expect(add).toHaveBeenNthCalledWith(1, expect.objectContaining({ albumId: '123' }))
    expect(add).toHaveBeenNthCalledWith(2, expect.objectContaining({ albumId: '456' }))
    expect(result.taskIds).toEqual([23, 24])
  })

  it('URL 模式等待完成后返回文件链接', async () => {
    const add = vi.fn(() => ({
      taskId: 2,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const waitForTask = vi.fn(async () => createCompletedTask(2, createDownloadResult({
      albumId: '456',
      fileUrl: 'https://example.com/files/token'
    })))
    const tool = new JmDownloadTool(
      { add, waitForTask } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
      createConfig({ fileMethod: 'url' })
    )

    const result = parseToolResult(await tool.invoke({ albumId: '456' }))

    expect(result).toEqual({
      ok: true,
      taskId: 2,
      status: 'completed',
      albumId: '456',
      title: '标题',
      fileName: 'result.pdf',
      fileUrl: 'https://example.com/files/token'
    })
  })

  it('开启敏感词过滤时 URL 模式返回过滤后的文件名', async () => {
    const add = vi.fn(() => ({
      taskId: 24,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const waitForTask = vi.fn(async () => createCompletedTask(24, createDownloadResult({
      albumId: '530988',
      fileName: 'NMDLHT_沉淪在肉棒下的大噴菇_530988.zip',
      fileUrl: 'https://example.com/files/token'
    })))
    const tool = new JmDownloadTool(
      { add, waitForTask } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
      createConfig({ fileMethod: 'url', filterSensitiveFileName: true })
    )

    const result = parseToolResult(await tool.invoke({ albumId: '530988' }))

    expect(result.fileName).toBe('NMDLHT_沉淪在**下的大噴菇_530988.zip')
    expect(result.fileUrl).toBe('https://example.com/files/token')
  })

  it('下载失败时返回最终失败结果', async () => {
    const add = vi.fn(() => ({
      taskId: 3,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const waitForTask = vi.fn(async () => createFailedTask(3, '456', 'download failed'))
    const tool = new JmDownloadTool(
      { add, waitForTask } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
      createConfig()
    )

    const result = parseToolResult(await tool.invoke({ albumId: '456' }))

    expect(result).toEqual({
      ok: false,
      taskId: 3,
      status: 'failed',
      albumId: '456',
      error: 'download failed'
    })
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
    expect(element.attrs.src).toContain('data:pdf;base64,')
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

  it('url 模式直接发送文件链接和密码', async () => {
    const send = vi.fn()

    await sendDownloadResult({ send } as unknown as Session, {
      albumId: '123',
      title: '标题',
      filePath: '/tmp/result.zip',
      fileName: 'result.zip',
      extension: 'zip',
      fileUrl: 'https://example.com/files/token'
    }, createConfig({ fileMethod: 'url' }), 'secret')

    expect(send).toHaveBeenCalledWith([
      'JMComic 下载完成：标题',
      '文件：result.zip',
      '链接：https://example.com/files/token',
      '密码：secret'
    ].join('\n'))
  })
})
