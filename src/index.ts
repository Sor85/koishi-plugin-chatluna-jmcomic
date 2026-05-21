// Koishi 插件入口。
// 负责配置、JM 服务、下载队列和 ChatLuna 工具注册。

import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Context, Schema, type Session } from 'koishi'
import { registerChatLunaTools, sendDownloadResult } from './chatluna/tools'
import { Config as PluginConfig, defaultConfig } from './config'
import { JmClient } from './jm/client'
import { JmHttp } from './jm/http'
import { AlbumDownloader, type DownloadAlbumInput, type DownloadAlbumResult } from './task/downloader'
import { TaskQueue } from './task/queue'

interface DownloadFileHandle {
  path: string
  name: string
  mime: string
}

interface FileRouteContext {
  params: Record<string, string>
  status: number
  body: unknown
  set(name: string, value: string): void
}

interface KoishiServer {
  config: { selfUrl?: string }
  get(path: string, callback: (koaCtx: FileRouteContext) => Promise<void>): unknown
}

export const name = 'chatluna-jmcomic'

export const inject = {
  required: ['http'],
  optional: ['chatluna', 'server']
}

export const Config: Schema<PluginConfig> = Schema.object({
  enableTools: Schema.boolean()
    .description('是否向 ChatLuna 注册 JMComic 搜索、详情和下载工具。')
    .default(defaultConfig.enableTools),
  defaultFormat: Schema.union([
    Schema.const('pdf').description('PDF 文件'),
    Schema.const('zip').description('ZIP 压缩包')
  ])
    .description('没有在工具调用中指定格式时使用的默认导出格式。')
    .default(defaultConfig.defaultFormat),
  fileMethod: Schema.union([
    Schema.const('buffer').description('通过消息缓冲发送文件；OneBot 会优先使用临时 HTTP 下载地址。'),
    Schema.const('url').description('通过临时 HTTP 下载地址发送文件'),
    Schema.const('file').description('通过本地文件路径发送文件，要求机器人端可读取同一路径')
  ])
    .description('发送下载结果时使用的文件传输方式。')
    .default(defaultConfig.fileMethod),
  password: Schema.string().description('ZIP 默认密码；留空则不加密，PDF 不支持密码。'),
  fileName: Schema.string()
    .description('导出文件名模板，可使用 {{name}} 和 {{id}}。')
    .default(defaultConfig.fileName),
  retryCount: Schema.number()
    .description('JMComic API 和图片下载失败时的重试次数。')
    .min(1)
    .max(10)
    .default(defaultConfig.retryCount),
  concurrentDownloadLimit: Schema.number()
    .description('单个下载任务内同时下载图片的最大数量。')
    .min(1)
    .max(20)
    .default(defaultConfig.concurrentDownloadLimit),
  concurrentDecodeLimit: Schema.number()
    .description('单个下载任务内同时解密图片的最大数量。')
    .min(1)
    .max(20)
    .default(defaultConfig.concurrentDecodeLimit),
  concurrentTaskLimit: Schema.number()
    .description('同时处理的整本下载任务数量。')
    .min(1)
    .max(5)
    .default(defaultConfig.concurrentTaskLimit),
  zipLevel: Schema.number()
    .description('ZIP 压缩等级，0 最快但体积较大，9 最慢但体积较小。')
    .min(0)
    .max(9)
    .default(defaultConfig.zipLevel),
  cache: Schema.boolean()
    .description('是否保留下载过程中的原图、解密图和导出文件缓存。')
    .default(defaultConfig.cache),
  debug: Schema.boolean()
    .description('是否输出更多调试日志。')
    .default(defaultConfig.debug)
})

export function apply(ctx: Context, config: PluginConfig) {
  const logger = ctx.logger(name)
  const root = join(ctx.baseDir, 'data', 'chatluna-jmcomic')
  const jmHttp = new JmHttp({ http: ctx.http, logger, config })
  const client = new JmClient(jmHttp, config, logger)
  const downloader = new AlbumDownloader(root, client, config, logger)
  const albumLocks = new Map<string, Promise<void>>()
  const fileHandles = new Map<string, DownloadFileHandle>()

  // 执行单个下载任务，并确保 cleanup 不覆盖原始错误。
  async function processDownloadTask(input: DownloadAlbumInput & { session?: Session }): Promise<DownloadAlbumResult> {
    let result: DownloadAlbumResult | undefined
    let originalError: unknown
    let hasOriginalError = false

    try {
      result = await downloader.download(input)
      await sendDownloadResult(input.session, result, config, {
        createDownloadUrl: createDownloadUrl()
      })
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

  ctx.inject(['server'], (injectedCtx) => {
    const server = (injectedCtx as Context & { server: KoishiServer }).server
    server.get('/chatluna-jmcomic/files/:token/:name', async (koaCtx) => {
      const token = koaCtx.params.token
      const handle = fileHandles.get(token)
      if (!handle) {
        koaCtx.status = 404
        koaCtx.body = 'Not found'
        return
      }

      const info = await stat(handle.path)
      koaCtx.set('Content-Type', handle.mime)
      koaCtx.set('Content-Length', String(info.size))
      koaCtx.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(handle.name)}`)
      koaCtx.body = createReadStream(handle.path)
    })
  })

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

  function createDownloadUrl() {
    return async (result: DownloadAlbumResult, mime: string) => {
      const server = (ctx as Context & { server?: KoishiServer }).server
      const selfUrl = server?.config?.selfUrl?.replace(/\/$/, '')
      if (!selfUrl) {
        throw new Error('缺少 Koishi HTTP 文件下载地址，请配置 server.selfUrl，或将 fileMethod 改为 buffer/file。')
      }

      const token = randomUUID()
      fileHandles.set(token, {
        path: result.filePath,
        name: result.fileName,
        mime
      })

      const dispose = () => fileHandles.delete(token)
      const timer = setTimeout(dispose, 10 * 60 * 1000)
      return {
        url: `${selfUrl}/chatluna-jmcomic/files/${token}/${encodeURIComponent(result.fileName)}`,
        dispose: () => {
          clearTimeout(timer)
          dispose()
        }
      }
    }
  }
}
