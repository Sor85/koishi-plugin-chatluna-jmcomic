// Koishi 插件入口测试。
// 使用假的下载器和队列验证任务处理错误传播，不连接真实网络。

import type { Context, Logger, Session } from 'koishi'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, type Config } from '../src/config'
import type { DownloadAlbumInput, DownloadAlbumResult } from '../src/task/downloader'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const mocks = vi.hoisted(() => ({
  cleanup: vi.fn(),
  cleanupExpired: vi.fn(),
  download: vi.fn(),
  fileServiceCreate: vi.fn(),
  fileServicePrune: vi.fn(),
  fileServiceRegister: vi.fn(),
  chatChainReceiveCommand: vi.fn(),
  logger: {
    info: vi.fn(),
    warn: vi.fn()
  },
  processor: undefined as ((input: DownloadAlbumInput & { session?: Session; conversationId?: string }) => Promise<DownloadAlbumResult>) | undefined,
  sendDownloadResult: vi.fn()
}))

vi.mock('../src/task/downloader', () => ({
  AlbumDownloader: vi.fn(() => ({
    cleanup: mocks.cleanup,
    cleanupExpired: mocks.cleanupExpired,
    download: mocks.download
  }))
}))

vi.mock('../src/task/queue', () => ({
  TaskQueue: vi.fn((processor) => {
    mocks.processor = processor
    return {
      pruneTerminalTasks: vi.fn()
    }
  })
}))

vi.mock('../src/chatluna/tools', () => ({
  registerChatLunaTools: vi.fn(),
  sendDownloadResult: mocks.sendDownloadResult
}))

vi.mock('../src/file-service', () => ({
  FileLinkService: vi.fn(() => ({
    create: mocks.fileServiceCreate,
    pruneExpired: mocks.fileServicePrune,
    register: mocks.fileServiceRegister
  }))
}))

vi.mock('koishi', () => {
  const schema = {
    default: vi.fn(function defaultValue() {
      return this
    }),
    description: vi.fn(function descriptionValue() {
      return this
    }),
    max: vi.fn(function maxValue() {
      return this
    }),
    min: vi.fn(function minValue() {
      return this
    }),
    collapse: vi.fn(function collapseValue() {
      return this
    })
  }
  const createSchema = () => ({ ...schema })

  return {
    Schema: {
      boolean: createSchema,
      const: createSchema,
      intersect: vi.fn((schemas: unknown[]) => schemas[0]),
      number: createSchema,
      object: createSchema,
      string: createSchema,
      union: createSchema
    }
  }
})

import { apply } from '../src/index'

function createConfig(overrides: Partial<Config> = {}): Config {
  return { ...defaultConfig, ...overrides }
}

function createContext(): Context {
  return {
    baseDir: '/tmp',
    chatluna: {
      chatChain: {
        receiveCommand: mocks.chatChainReceiveCommand
      }
    },
    http: vi.fn(),
    inject: vi.fn(),
    logger: vi.fn(() => mocks.logger as unknown as Logger),
    on: vi.fn()
  } as unknown as Context
}

afterEach(() => {
  mocks.cleanup.mockReset()
  mocks.cleanupExpired.mockReset()
  mocks.download.mockReset()
  mocks.fileServiceCreate.mockReset()
  mocks.fileServicePrune.mockReset()
  mocks.fileServiceRegister.mockReset()
  mocks.chatChainReceiveCommand.mockReset()
  mocks.logger.info.mockReset()
  mocks.logger.warn.mockReset()
  mocks.processor = undefined
  mocks.sendDownloadResult.mockReset()
})

describe('apply', () => {
  it('下载发送失败后 cleanup 失败时保留原始错误', async () => {
    const originalError = new Error('send failed')
    const cleanupError = new Error('cleanup failed')
    const result: DownloadAlbumResult = {
      albumId: '123',
      extension: 'pdf',
      fileName: 'result.pdf',
      filePath: '/tmp/result.pdf',
      title: '标题'
    }
    mocks.download.mockResolvedValue(result)
    mocks.sendDownloadResult.mockRejectedValue(originalError)
    mocks.cleanup.mockRejectedValue(cleanupError)

    apply(createContext(), createConfig({ cache: false }))

    await expect(mocks.processor?.({
      albumId: '123',
      format: 'pdf'
    })).rejects.toBe(originalError)
    expect(mocks.cleanup).toHaveBeenCalledWith('123')
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'JMComic cleanup failed after task error',
      cleanupError
    )
  })

  it('同一本子任务会等待前一个任务完成 cleanup 后再开始下载', async () => {
    const firstResult: DownloadAlbumResult = {
      albumId: '123',
      extension: 'pdf',
      fileName: 'first.pdf',
      filePath: '/tmp/first.pdf',
      title: '标题'
    }
    const secondResult: DownloadAlbumResult = {
      albumId: '123',
      extension: 'zip',
      fileName: 'second.zip',
      filePath: '/tmp/second.zip',
      title: '标题'
    }
    const firstDownload = deferred<DownloadAlbumResult>()
    const firstCleanup = deferred<void>()

    mocks.download
      .mockReturnValueOnce(firstDownload.promise)
      .mockResolvedValueOnce(secondResult)
    mocks.sendDownloadResult.mockResolvedValue(undefined)
    mocks.cleanup
      .mockReturnValueOnce(firstCleanup.promise)
      .mockResolvedValueOnce(undefined)

    apply(createContext(), createConfig({ cache: false }))

    const firstTask = mocks.processor?.({ albumId: '123', format: 'pdf' })
    const secondTask = mocks.processor?.({ albumId: '123', format: 'zip' })

    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(mocks.download).toHaveBeenCalledTimes(1)

    firstDownload.resolve(firstResult)
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.download).toHaveBeenCalledTimes(1)

    firstCleanup.resolve()
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(mocks.download).toHaveBeenCalledTimes(2)
    await expect(Promise.all([firstTask, secondTask])).resolves.toEqual([
      firstResult,
      secondResult
    ])
  })

  it('url 模式生成文件链接且不立即清理本子目录', async () => {
    const session = { send: vi.fn() } as unknown as Session
    const result: DownloadAlbumResult = {
      albumId: '123',
      extension: 'zip',
      fileName: 'result.zip',
      filePath: '/tmp/result.zip',
      title: '标题'
    }
    mocks.download.mockResolvedValue(result)
    mocks.fileServiceCreate.mockReturnValue('https://example.com/files/token')

    apply(createContext(), createConfig({
      fileMethod: 'url',
      publicBaseUrl: 'https://example.com',
      cache: false
    }))

    await expect(mocks.processor?.({
      albumId: '123',
      format: 'zip',
      password: 'secret',
      session,
      conversationId: 'conversation-1'
    })).resolves.toEqual({
      ...result,
      fileUrl: 'https://example.com/files/token'
    })
    expect(mocks.fileServiceCreate).toHaveBeenCalledWith(result)
    expect(mocks.sendDownloadResult).not.toHaveBeenCalled()
    expect(mocks.chatChainReceiveCommand).toHaveBeenCalledWith(
      session,
      '',
      expect.objectContaining({
        conversation: { conversationId: 'conversation-1' },
        message: expect.stringContaining('链接：https://example.com/files/token'),
        triggerWakeup: expect.objectContaining({
          replyTo: 'channel',
          source: expect.objectContaining({
            kind: 'chatluna-jmcomic',
            detail: expect.objectContaining({
              albumId: '123',
              status: 'completed'
            })
          })
        })
      }),
      expect.anything()
    )
    expect(mocks.cleanup).not.toHaveBeenCalled()
  })

  it('下载失败后通知原会话并唤醒 ChatLuna', async () => {
    const session = { send: vi.fn() } as unknown as Session
    const error = new Error('download failed')
    mocks.download.mockRejectedValue(error)

    apply(createContext(), createConfig())

    await expect(mocks.processor?.({
      albumId: '123',
      format: 'pdf',
      session,
      conversationId: 'conversation-1'
    })).rejects.toBe(error)
    expect(session.send).not.toHaveBeenCalled()
    expect(mocks.chatChainReceiveCommand).toHaveBeenCalledWith(
      session,
      '',
      expect.objectContaining({
        conversation: { conversationId: 'conversation-1' },
        message: 'JMComic 下载失败：123\n错误：download failed\n请直接告知用户失败原因，不要再调用下载工具。',
        triggerWakeup: expect.objectContaining({
          replyTo: 'channel',
          source: expect.objectContaining({
            kind: 'chatluna-jmcomic',
            detail: expect.objectContaining({
              albumId: '123',
              status: 'failed'
            })
          })
        })
      }),
      expect.anything()
    )
  })
})
