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

function getObjectShapeKeys(schema: unknown): string[] {
  let current = schema as { shape?: Record<string, unknown>; innerType?: () => unknown }
  while (!current.shape && current.innerType) {
    current = current.innerType() as { shape?: Record<string, unknown>; innerType?: () => unknown }
  }

  return Object.keys(current.shape ?? {})
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('registerChatLunaTools', () => {
  it('注册五个工具并返回底层注销函数', () => {
    const disposers = [vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn()]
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
      'jmcomic_download',
      'jmcomic_task_status'
    ])
    expect(registerTool.mock.calls.every(([, tool]) => {
      const item = tool as { createTool: () => unknown; selector: () => boolean }
      return typeof item.createTool === 'function' && item.selector()
    })).toBe(true)
    expect(result).toHaveLength(5)

    for (const dispose of result) dispose()

    expect(disposers.map((dispose) => dispose.mock.calls.length)).toEqual([1, 1, 1, 1, 1])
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
      'jmcomic_download',
      'jmcomic_task_status'
    ])

    const searchTool = registerTool.mock.calls[0][1] as { createTool: () => { name: string; description: string } }
    expect(searchTool.createTool()).toMatchObject({
      name: 'custom_search',
      description: '自定义搜索描述'
    })
    expect(result).toHaveLength(4)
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
  it('PDF 带密码时正常入队', async () => {
    const add = vi.fn(() => ({
      taskId: 10,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const tool = new JmDownloadTool({ add } as never, createConfig({ defaultFormat: 'pdf' }))

    const result = parseToolResult(await tool.invoke({ albumId: '123', format: 'pdf', password: 'secret' }))

    expect(add).toHaveBeenCalledWith({
      albumId: '123',
      format: 'pdf',
      password: 'secret',
      session: undefined
    })
    expect(result).toMatchObject({
      ok: true,
      taskId: 10,
      status: 'pending'
    })
  })

  it('PDF 使用默认密码时正常入队', async () => {
    const add = vi.fn(() => ({
      taskId: 11,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const tool = new JmDownloadTool(
      { add } as never,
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
      status: 'pending'
    })
  })

  it('正常下载入队时带上会话、默认格式和默认密码', async () => {
    const session = { send: vi.fn() } as unknown as Session
    const add = vi.fn(() => ({
      taskId: 1,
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
      taskId: 1,
      status: 'pending',
      pendingAhead: 2,
      queuePosition: 3
    })
    expect(result.message).toEqual(expect.any(String))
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
    const tool = new JmDownloadTool(
      { add } as never,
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
      status: 'pending'
    })
  })

  it('一次下载多个本子时分别入队并返回任务列表', async () => {
    const session = { send: vi.fn() } as unknown as Session
    const add = vi.fn()
      .mockReturnValueOnce({ taskId: 21, pendingAhead: 0, queuePosition: 1 })
      .mockReturnValueOnce({ taskId: 22, pendingAhead: 1, queuePosition: 2 })
    const tool = new JmDownloadTool(
      { add } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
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
    expect(result).toEqual({
      ok: true,
      status: 'pending',
      taskIds: [21, 22],
      tasks: [
        { albumId: '123', taskId: 21, pendingAhead: 0, queuePosition: 1 },
        { albumId: '456', taskId: 22, pendingAhead: 1, queuePosition: 2 }
      ],
      message: '下载任务已加入队列，完成后会自动发送文件。'
    })
  })

  it('传入重复本子 ID 时只入队一次', async () => {
    const add = vi.fn(() => ({
      taskId: 23,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const tool = new JmDownloadTool({ add } as never, createConfig())

    const result = parseToolResult(await tool.invoke({ albumIds: ['123', '123', '456'], albumId: '123' }))

    expect(add).toHaveBeenCalledTimes(2)
    expect(add).toHaveBeenNthCalledWith(1, expect.objectContaining({ albumId: '123' }))
    expect(add).toHaveBeenNthCalledWith(2, expect.objectContaining({ albumId: '456' }))
    expect(result.taskIds).toEqual([23, 23])
  })

  it('URL 模式入队后提示 AI 查询任务状态', async () => {
    const add = vi.fn(() => ({
      taskId: 2,
      pendingAhead: 0,
      queuePosition: 1
    }))
    const tool = new JmDownloadTool(
      { add } as unknown as TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
      createConfig({ fileMethod: 'url' })
    )

    const result = parseToolResult(await tool.invoke({ albumId: '456' }))

    expect(result).toMatchObject({
      ok: true,
      taskId: 2,
      status: 'pending'
    })
    expect(result.message).toBe('Task submitted. MUST call jmcomic_task_status with this numeric taskId to wait for the final fileUrl (default wait: 3 minutes).')
  })
})

describe('JmTaskStatusTool', () => {
  it('等待任务完成后返回状态 JSON', async () => {
    const waitForTask = vi.fn(async () => ({
      id: 1,
      input: { albumId: '123', format: 'pdf' },
      status: 'completed',
      createdAt: '2026-05-19T00:00:00.000Z',
      result: {
        albumId: '123',
        title: '标题',
        filePath: '/tmp/a.pdf',
        fileName: '标题.pdf',
        extension: 'pdf',
        fileUrl: 'https://example.com/files/task-1'
      }
    }))
    const tool = new JmTaskStatusTool({ waitForTask } as never, createConfig())

    const result = parseToolResult(await tool.invoke({ taskId: 1 }))

    expect(waitForTask).toHaveBeenCalledWith(1, 180000)
    expect(result).toEqual({
      ok: true,
      taskId: 1,
      status: 'completed',
      fileName: '标题.pdf',
      fileUrl: 'https://example.com/files/task-1',
      error: null
    })
  })

  it('任务不存在时返回错误 JSON', async () => {
    const waitForTask = vi.fn(async () => undefined)
    const tool = new JmTaskStatusTool({ waitForTask } as never, createConfig())

    const result = parseToolResult(await tool.invoke({ taskId: 999 }))

    expect(result).toEqual({ ok: false, error: '任务不存在' })
  })

  it('等待超时仍返回当前处理状态', async () => {
    const waitForTask = vi.fn(async () => ({
      id: 3,
      input: { albumId: '123', format: 'zip' },
      status: 'processing',
      createdAt: '2026-05-19T00:00:00.000Z'
    }))
    const tool = new JmTaskStatusTool({ waitForTask } as never, createConfig())

    const result = parseToolResult(await tool.invoke({ taskId: 3 }))

    expect(result).toEqual({
      ok: true,
      taskId: 3,
      status: 'processing',
      fileName: null,
      fileUrl: null,
      error: null
    })
  })

  it('完成任务有密码且配置开启时返回密码字段', async () => {
    const waitForTask = vi.fn(async () => ({
      id: 4,
      input: { albumId: '123', format: 'zip', password: 'secret' },
      status: 'completed',
      createdAt: '2026-05-19T00:00:00.000Z',
      result: {
        albumId: '123',
        title: '标题',
        filePath: '/tmp/a.zip',
        fileName: '标题.zip',
        extension: 'zip',
        fileUrl: 'https://example.com/files/task-4'
      }
    }))
    const tool = new JmTaskStatusTool({ waitForTask } as never, createConfig())

    const result = parseToolResult(await tool.invoke({ taskId: 4 }))

    expect(result).toMatchObject({
      ok: true,
      taskId: 4,
      status: 'completed',
      password: 'secret'
    })
  })

  it('配置关闭时不返回密码字段', async () => {
    const waitForTask = vi.fn(async () => ({
      id: 5,
      input: { albumId: '123', format: 'zip', password: 'secret' },
      status: 'completed',
      createdAt: '2026-05-19T00:00:00.000Z',
      result: {
        albumId: '123',
        title: '标题',
        filePath: '/tmp/a.zip',
        fileName: '标题.zip',
        extension: 'zip'
      }
    }))
    const tool = new JmTaskStatusTool(
      { waitForTask } as never,
      createConfig({ returnPasswordToAI: false })
    )

    const result = parseToolResult(await tool.invoke({ taskId: 5 }))

    expect(result).not.toHaveProperty('password')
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
})
