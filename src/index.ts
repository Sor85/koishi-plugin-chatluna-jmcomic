// Koishi 插件入口。
// 负责配置、JM 服务、下载队列和 ChatLuna 工具注册。

import { join } from 'node:path'
import { Context, Schema, type Session } from 'koishi'
import { registerChatLunaTools, sendDownloadResult } from './chatluna/tools'
import { Config as PluginConfig, defaultConfig } from './config'
import { JmClient } from './jm/client'
import { JmHttp } from './jm/http'
import { AlbumDownloader, type DownloadAlbumInput, type DownloadAlbumResult } from './task/downloader'
import { TaskQueue } from './task/queue'

export const name = 'chatluna-jmcomic'

export const inject = {
  required: ['http'],
  optional: ['chatluna']
}

export const Config: Schema<PluginConfig> = Schema.object({
  enableTools: Schema.boolean().default(defaultConfig.enableTools),
  defaultFormat: Schema.union(['pdf', 'zip'] as const).default(defaultConfig.defaultFormat),
  fileMethod: Schema.union(['buffer', 'file'] as const).default(defaultConfig.fileMethod),
  password: Schema.string(),
  fileName: Schema.string().default(defaultConfig.fileName),
  retryCount: Schema.number().min(1).max(10).default(defaultConfig.retryCount),
  concurrentDownloadLimit: Schema.number().min(1).max(20).default(defaultConfig.concurrentDownloadLimit),
  concurrentDecodeLimit: Schema.number().min(1).max(20).default(defaultConfig.concurrentDecodeLimit),
  concurrentTaskLimit: Schema.number().min(1).max(5).default(defaultConfig.concurrentTaskLimit),
  zipLevel: Schema.number().min(0).max(9).default(defaultConfig.zipLevel),
  cache: Schema.boolean().default(defaultConfig.cache),
  debug: Schema.boolean().default(defaultConfig.debug)
})

export function apply(ctx: Context, config: PluginConfig) {
  const logger = ctx.logger(name)
  const root = join(ctx.baseDir, 'data', 'chatluna-jmcomic')
  const jmHttp = new JmHttp({ http: ctx.http, logger, config })
  const client = new JmClient(jmHttp, config, logger)
  const downloader = new AlbumDownloader(root, client, config, logger)
  const albumLocks = new Map<string, Promise<void>>()

  // 执行单个下载任务，并确保 cleanup 不覆盖原始错误。
  async function processDownloadTask(input: DownloadAlbumInput & { session?: Session }): Promise<DownloadAlbumResult> {
    let result: DownloadAlbumResult | undefined
    let originalError: unknown
    let hasOriginalError = false

    try {
      result = await downloader.download(input)
      await sendDownloadResult(input.session, result, config)
    } catch (error) {
      originalError = error
      hasOriginalError = true
    } finally {
      if (!config.cache) {
        try {
          await downloader.cleanup(result?.albumId ?? input.albumId)
        } catch (cleanupError) {
          if (!hasOriginalError) throw cleanupError
          logger.warn('JMComic cleanup failed after task error', cleanupError)
        }
      }
    }

    if (hasOriginalError) throw originalError
    return result as DownloadAlbumResult
  }

  const queue = new TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>(async (input) => {
    const previousLock = albumLocks.get(input.albumId) ?? Promise.resolve()
    let releaseLock!: () => void
    const currentLock = new Promise<void>((resolve) => {
      releaseLock = resolve
    })
    const nextLock = previousLock.catch(() => undefined).then(() => currentLock)
    albumLocks.set(input.albumId, nextLock)
    await previousLock.catch(() => undefined)

    try {
      return await processDownloadTask(input)
    } finally {
      releaseLock()
      if (albumLocks.get(input.albumId) === nextLock) {
        albumLocks.delete(input.albumId)
      }
    }
  }, config.concurrentTaskLimit)

  if (config.debug) {
    logger.info('chatluna-jmcomic loaded')
  }

  if (!config.enableTools) return

  ctx.inject(['chatluna'], (injectedCtx) => {
    const disposers = registerChatLunaTools({
      chatluna: injectedCtx.chatluna,
      client,
      queue,
      config
    })

    injectedCtx.on('dispose', () => {
      for (const dispose of disposers) dispose()
    })
  })
}
