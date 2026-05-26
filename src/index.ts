// Koishi 插件入口。
// 负责配置、JM 服务、下载队列和 ChatLuna 工具注册。

import { join } from 'node:path'
import { Context, Schema, type Session } from 'koishi'
import { registerChatLunaTools, sendDownloadResult } from './chatluna/tools'
import { Config as PluginConfig, defaultConfig } from './config'
import { FileLinkService } from './file-service'
import { JmClient } from './jm/client'
import { JmHttp } from './jm/http'
import { AlbumDownloader, type DownloadAlbumInput, type DownloadAlbumResult } from './task/downloader'
import { TaskQueue } from './task/queue'

export const name = 'chatluna-jmcomic'

export const inject = {
  required: ['http'],
  optional: ['chatluna', 'server']
}

function toolConfigSchema(defaultTool: PluginConfig['searchTool']) {
  return Schema.object({
    enabled: Schema.boolean()
      .description('注册 ChatLuna 工具')
      .default(defaultTool.enabled),
    toolName: Schema.string()
      .description('工具名称')
      .default(defaultTool.toolName),
    description: Schema.string()
      .description('工具描述')
      .default(defaultTool.description)
  }).collapse()
}

export const Config: Schema<PluginConfig> = Schema.intersect([
  Schema.object({
    searchTool: toolConfigSchema(defaultConfig.searchTool)
      .description('JMComic 搜索工具'),
    browseTool: toolConfigSchema(defaultConfig.browseTool)
      .description('JMComic 分类浏览工具'),
    infoTool: toolConfigSchema(defaultConfig.infoTool)
      .description('JMComic 查询工具'),
    downloadTool: toolConfigSchema(defaultConfig.downloadTool)
      .description('JMComic 下载工具')
  }).description('工具设置'),
  Schema.object({
    defaultFormat: Schema.union([
      Schema.const('pdf').description('PDF 文件'),
      Schema.const('zip').description('ZIP 压缩包')
    ])
      .description('默认导出格式')
      .default(defaultConfig.defaultFormat),
    fileName: Schema.string()
      .description('导出文件名模板，可使用 {{name}} 和 {{id}}')
      .default(defaultConfig.fileName),
    password: Schema.string().description('PDF 和 ZIP 默认密码；留空则不加密'),
    allowAIChangeFormat: Schema.boolean()
      .description('是否允许模型自行更改默认导出格式')
      .default(defaultConfig.allowAIChangeFormat),
    zipLevel: Schema.number()
      .description('ZIP 压缩等级，0 最快但体积较大，9 最慢但体积较小')
      .min(0)
      .max(9)
      .default(defaultConfig.zipLevel),
    maxDownloadPages: Schema.number()
      .description('单个本子允许下载的最大页数')
      .min(1)
      .max(10000)
      .default(defaultConfig.maxDownloadPages),
    minimumFreeDiskMb: Schema.number()
      .description('下载目录所在磁盘最少的可用空间(MB) ， 0 为关闭')
      .min(0)
      .max(1048576)
      .default(defaultConfig.minimumFreeDiskMb),
    retryCount: Schema.number()
      .description('JMComic API 和图片下载失败时的重试次数')
      .min(1)
      .max(10)
      .default(defaultConfig.retryCount)
  }).description('下载与导出'),
  Schema.object({
    fileMethod: Schema.union([
      Schema.const('buffer').description('通过消息缓冲发送文件'),
      Schema.const('file').description('通过本地文件路径发送文件'),
      Schema.const('url').description('生成 HTTP(S) 文件链接并返回给模型')
    ])
      .description('发送下载结果时使用的文件传输方式；选择“通过本地文件路径发送文件”时，如果 Koishi 运行在 Docker 环境中，需要将 Koishi 的数据目录以相同路径挂载到 OneBot 容器中，确保 OneBot 能够访问到对应文件')
      .default(defaultConfig.fileMethod),
    publicBaseUrl: Schema.string().description('HTTP(S) 文件链接的公开基础地址，留空时使用 Koishi server.selfUrl'),
    cache: Schema.boolean()
      .description('是否保留下载过程中的原图、解密图和导出文件缓存')
      .default(defaultConfig.cache),
    fileExpireHours: Schema.number()
      .description('下载文件和缓存的保留小时数')
      .min(1)
      .max(720)
      .default(defaultConfig.fileExpireHours)
  }).description('发送与缓存'),
  Schema.object({
    concurrentTaskLimit: Schema.number()
      .description('同时处理的整本下载任务数量')
      .min(1)
      .max(5)
      .default(defaultConfig.concurrentTaskLimit),
    concurrentDownloadLimit: Schema.number()
      .description('单个下载任务内同时下载图片的最大数量')
      .min(1)
      .max(20)
      .default(defaultConfig.concurrentDownloadLimit),
    concurrentDecodeLimit: Schema.number()
      .description('单个下载任务内同时解密图片的最大数量')
      .min(1)
      .max(20)
      .default(defaultConfig.concurrentDecodeLimit),
    debug: Schema.boolean()
      .description('是否输出更多调试日志')
      .default(defaultConfig.debug)
  }).description('性能与调试')
])

export function apply(ctx: Context, config: PluginConfig) {
  const logger = ctx.logger(name)
  const root = join(ctx.baseDir, 'data', 'chatluna-jmcomic')
  const jmHttp = new JmHttp({ http: ctx.http, logger, config })
  const client = new JmClient(jmHttp, config, logger)
  const downloader = new AlbumDownloader(root, client, config, logger)
  const fileService = config.fileMethod === 'url'
    ? new FileLinkService(ctx, config, logger)
    : undefined
  const albumLocks = new Map<string, Promise<void>>()

  fileService?.register()

  const cleanupTimer = setInterval(() => {
    void pruneExpiredArtifacts()
  }, 60 * 60 * 1000)
  cleanupTimer.unref?.()
  ctx.on('dispose', () => clearInterval(cleanupTimer))

  // 执行单个下载任务，并确保 cleanup 不覆盖原始错误。
  async function processDownloadTask(input: DownloadAlbumInput & { session?: Session; conversationId?: string }): Promise<DownloadAlbumResult> {
    let result: DownloadAlbumResult | undefined
    let originalError: unknown
    let hasOriginalError = false

    try {
      result = await downloader.download(input)
      if (config.fileMethod === 'url') {
        result.fileUrl = fileService?.create(result)
      } else {
        await sendDownloadResult(input.session, result, config, input.password)
      }
      await tryWakeChatLuna(input, createCompletedWakeMessage(result, input.password), {
        albumId: result.albumId,
        status: 'completed',
        fileName: result.fileName,
        fileUrl: result.fileUrl
      })
    } catch (error) {
      originalError = error
      hasOriginalError = true
      await notifyDownloadFailure(input, error)
    } finally {
      if (!config.cache) {
        try {
          if (config.fileMethod !== 'url') await downloader.cleanup(result?.albumId ?? input.albumId)
        } catch (cleanupError) {
          if (!hasOriginalError) throw cleanupError
          logger.warn('JMComic cleanup failed after task error', cleanupError)
        }
      }
    }

    await pruneExpiredArtifacts()
    if (hasOriginalError) throw originalError
    return result as DownloadAlbumResult
  }

  async function notifyDownloadFailure(
    input: DownloadAlbumInput & { session?: Session; conversationId?: string },
    error: unknown
  ): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)

    try {
      const woke = await tryWakeChatLuna(
        input,
        `JMComic 下载失败：${input.albumId}\n错误：${message}\n请直接告知用户失败原因，不要再调用下载工具。`,
        {
          albumId: input.albumId,
          status: 'failed',
          error: message
        }
      )
      if (!woke) {
        await input.session?.send(`JMComic 下载失败：${input.albumId}\n错误：${message}`)
      }
    } catch (notifyError) {
      logger.warn('JMComic download failure notification failed', notifyError)
    }
  }

  async function tryWakeChatLuna(
    input: DownloadAlbumInput & { session?: Session; conversationId?: string },
    message: string,
    detail: Record<string, unknown>
  ): Promise<boolean> {
    if (!input.session || !input.conversationId) return false
    if (!ctx.chatluna?.chatChain?.receiveCommand) return false

    try {
      await ctx.chatluna.chatChain.receiveCommand(
        input.session,
        '',
        {
          conversation: { conversationId: input.conversationId },
          message,
          renderOptions: {
            session: input.session,
            split: false,
            type: 'text'
          },
          triggerWakeup: {
            requestId: `jmcomic-${input.albumId}-${Date.now()}`,
            replyTo: 'channel',
            source: {
              kind: 'chatluna-jmcomic',
              detail
            },
            toolMask: {
              mode: 'deny',
              allow: [],
              deny: [config.downloadTool.toolName]
            }
          }
        } as unknown as Parameters<typeof ctx.chatluna.chatChain.receiveCommand>[2],
        ctx
      )
      return true
    } catch (error) {
      logger.warn('JMComic ChatLuna wakeup failed', error)
      return false
    }
  }

  function createCompletedWakeMessage(result: DownloadAlbumResult, password: string | undefined): string {
    const lines = [
      `JMComic 下载完成：${result.title}`,
      `文件：${result.fileName}`
    ]
    if (result.fileUrl) lines.push(`链接：${result.fileUrl}`)
    if (password) lines.push(`密码：${password}`)
    lines.push('请直接告知用户下载已完成，不要再调用下载工具。')
    return lines.join('\n')
  }

  async function pruneExpiredArtifacts(): Promise<void> {
    try {
      await downloader.cleanupExpired()
      queue.pruneTerminalTasks(config.fileExpireHours * 60 * 60 * 1000)
      fileService?.pruneExpired()
    } catch (error) {
      logger.warn('JMComic expired cache cleanup failed', error)
    }
  }

  const queue = new TaskQueue<DownloadAlbumInput & { session?: Session; conversationId?: string }, DownloadAlbumResult>(async (input) => {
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
