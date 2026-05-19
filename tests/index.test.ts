// Koishi 插件入口测试。
// 使用假的下载器和队列验证任务处理错误传播，不连接真实网络。

import type { Context, Logger, Session } from 'koishi'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, type Config } from '../src/config'
import type { DownloadAlbumInput, DownloadAlbumResult } from '../src/task/downloader'

const mocks = vi.hoisted(() => ({
  cleanup: vi.fn(),
  download: vi.fn(),
  logger: {
    info: vi.fn(),
    warn: vi.fn()
  },
  processor: undefined as ((input: DownloadAlbumInput & { session?: Session }) => Promise<DownloadAlbumResult>) | undefined,
  sendDownloadResult: vi.fn()
}))

vi.mock('../src/task/downloader', () => ({
  AlbumDownloader: vi.fn(() => ({
    cleanup: mocks.cleanup,
    download: mocks.download
  }))
}))

vi.mock('../src/task/queue', () => ({
  TaskQueue: vi.fn((processor) => {
    mocks.processor = processor
    return {}
  })
}))

vi.mock('../src/chatluna/tools', () => ({
  registerChatLunaTools: vi.fn(),
  sendDownloadResult: mocks.sendDownloadResult
}))

vi.mock('koishi', () => {
  const schema = {
    default: vi.fn(function defaultValue() {
      return this
    }),
    max: vi.fn(function maxValue() {
      return this
    }),
    min: vi.fn(function minValue() {
      return this
    })
  }
  const createSchema = () => ({ ...schema })

  return {
    Schema: {
      boolean: createSchema,
      number: createSchema,
      object: createSchema,
      string: createSchema,
      union: createSchema
    }
  }
})

import { apply } from '../src/index'

function createConfig(overrides: Partial<Config> = {}): Config {
  return { ...defaultConfig, enableTools: false, ...overrides }
}

function createContext(): Context {
  return {
    baseDir: '/tmp',
    http: vi.fn(),
    inject: vi.fn(),
    logger: vi.fn(() => mocks.logger as unknown as Logger)
  } as unknown as Context
}

afterEach(() => {
  mocks.cleanup.mockReset()
  mocks.download.mockReset()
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

    apply(createContext(), createConfig())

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
})
