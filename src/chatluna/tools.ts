// ChatLuna JMComic 工具定义。
// 负责注册搜索、详情、下载入队和任务状态查询工具。

import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { StructuredTool, type ToolRunnableConfig } from '@langchain/core/tools'
import { h, type Session } from 'koishi'
import type { ChatLunaService } from 'koishi-plugin-chatluna/services/chat'
import type { ChatLunaTool, ChatLunaToolRunnable } from 'koishi-plugin-chatluna/llm-core/platform/types'
import { z } from 'zod'
import type { Config } from '../config'
import type { JmClient } from '../jm/client'
import type { DownloadAlbumInput, DownloadAlbumResult } from '../task/downloader'
import type { TaskQueue } from '../task/queue'

interface DownloadUrlHandle {
  url: string
  dispose?: () => void
}

// 发送下载结果时可注入临时下载地址生成器，供 OneBot 等适配器下载后上传。
export interface SendDownloadOptions {
  createDownloadUrl?: (result: DownloadAlbumResult, mime: string) => Promise<DownloadUrlHandle>
}

const searchSchema = z.object({
  query: z.string().min(1),
  limit: z.number().int().min(1).max(20).optional()
})

const infoSchema = z.object({
  albumId: z.string().regex(/^\d+$/)
})

const downloadSchema = z.object({
  albumId: z.string().regex(/^\d+$/),
  format: z.enum(['pdf', 'zip']).optional(),
  password: z.string().optional()
})

const taskStatusSchema = z.object({
  taskId: z.string().min(1)
})

type SearchToolInput = z.infer<typeof searchSchema>
type InfoToolInput = z.infer<typeof infoSchema>
type DownloadToolInput = z.infer<typeof downloadSchema>
type TaskStatusToolInput = z.infer<typeof taskStatusSchema>

// ChatLuna 工具注销函数。
export type ToolDispose = () => void

// 注册工具时需要的 ChatLuna 服务、JM 客户端、任务队列和配置。
export interface RegisterToolsOptions {
  chatluna: ChatLunaService
  client: JmClient
  queue: TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>
  config: Config
}

// 注册 JMComic 的四个 ChatLuna 工具，并返回对应注销函数。
export function registerChatLunaTools(options: RegisterToolsOptions): ToolDispose[] {
  return [
    options.chatluna.platform.registerTool(
      'jmcomic_search',
      createChatLunaTool(() => new JmSearchTool(options.client))
    ),
    options.chatluna.platform.registerTool(
      'jmcomic_info',
      createChatLunaTool(() => new JmInfoTool(options.client))
    ),
    options.chatluna.platform.registerTool(
      'jmcomic_download',
      createChatLunaTool(() => new JmDownloadTool(options.queue, options.config))
    ),
    options.chatluna.platform.registerTool(
      'jmcomic_task_status',
      createChatLunaTool(() => new JmTaskStatusTool(options.queue))
    )
  ]
}

// 搜索 JMComic 本子并返回模型可读的 JSON。
export class JmSearchTool extends StructuredTool<any, SearchToolInput, any, string> {
  name = 'jmcomic_search'
  description = '搜索 JMComic 本子，返回 ID、标题、作者、分类和简介。'
  schema = searchSchema

  constructor(private client: JmClient) {
    super()
  }

  protected async _call(input: SearchToolInput): Promise<string> {
    const result = await this.client.search(input.query)
    const limit = input.limit ?? 10

    return JSON.stringify({
      ok: true,
      query: input.query,
      total: Number(result.total || 0),
      results: result.content.slice(0, limit).map((item) => ({
        id: item.id,
        title: item.name,
        author: item.author,
        category: item.category?.title,
        description: item.description
      }))
    })
  }
}

// 查询 JMComic 本子详情并返回模型可读的 JSON。
export class JmInfoTool extends StructuredTool<any, InfoToolInput, any, string> {
  name = 'jmcomic_info'
  description = '根据 JMComic 本子 ID 查询详情。'
  schema = infoSchema

  constructor(private client: JmClient) {
    super()
  }

  protected async _call(input: InfoToolInput): Promise<string> {
    const album = await this.client.getAlbumById(input.albumId)

    return JSON.stringify({
      ok: true,
      id: album.id,
      title: album.name,
      authors: album.authors,
      tags: album.tags,
      actors: album.actors,
      photoCount: album.photos.length,
      likes: album.likes,
      totalViews: album.totalViews
    })
  }
}

// 把 JMComic 下载任务加入队列并返回任务信息。
export class JmDownloadTool extends StructuredTool<any, DownloadToolInput, any, string> {
  name = 'jmcomic_download'
  description = '将 JMComic 本子下载为 PDF 或 ZIP，任务完成后会发送文件。'
  schema = downloadSchema

  constructor(
    private queue: TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
    private config: Config
  ) {
    super()
  }

  protected async _call(
    input: DownloadToolInput,
    _runManager?: unknown,
    parentConfig?: ToolRunnableConfig
  ): Promise<string> {
    const format = input.format ?? this.config.defaultFormat
    const password = input.password ?? this.config.password
    if (format === 'pdf' && password) {
      return JSON.stringify({ ok: false, error: 'PDF 第一版不支持密码，请改用 ZIP' })
    }

    const session = getSession(parentConfig)
    const added = this.queue.add({
      albumId: input.albumId,
      format,
      password,
      session
    })

    return JSON.stringify({
      ok: true,
      taskId: added.taskId,
      status: 'pending',
      pendingAhead: added.pendingAhead,
      queuePosition: added.queuePosition,
      message: '下载任务已加入队列，完成后会自动发送文件。'
    })
  }
}

// 查询 JMComic 下载任务状态并返回模型可读的 JSON。
export class JmTaskStatusTool extends StructuredTool<any, TaskStatusToolInput, any, string> {
  name = 'jmcomic_task_status'
  description = '根据任务 ID 查询 JMComic 下载任务状态。'
  schema = taskStatusSchema

  constructor(private queue: TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>) {
    super()
  }

  protected async _call(input: TaskStatusToolInput): Promise<string> {
    const task = this.queue.get(input.taskId)
    if (!task) return JSON.stringify({ ok: false, error: '任务不存在' })

    return JSON.stringify({
      ok: true,
      taskId: task.id,
      status: task.status,
      fileName: task.result?.fileName ?? null,
      error: task.error ?? null
    })
  }
}

// 发送下载结果文件，按配置选择直接文件 URL 或内存 buffer。
export async function sendDownloadResult(
  session: Session | undefined,
  result: DownloadAlbumResult,
  config: Config,
  options: SendDownloadOptions = {}
): Promise<void> {
  if (!session) return

  const mime = result.extension === 'pdf' ? 'application/pdf' : 'application/zip'
  if (config.fileMethod === 'url' || (config.fileMethod === 'buffer' && session.platform === 'onebot' && options.createDownloadUrl)) {
    const handle = await createRequiredDownloadUrl(options, result, mime)
    try {
      await session.send(h.file(handle.url, { title: result.fileName }))
    } finally {
      handle.dispose?.()
    }
    return
  }

  if (config.fileMethod === 'file') {
    const url = pathToFileURL(result.filePath).href
    await session.send(h.file(url, { title: result.fileName }))
    return
  }

  const buffer = await readFile(result.filePath)
  await session.send(h.file(buffer, mime, { title: result.fileName }))
}

async function createRequiredDownloadUrl(
  options: SendDownloadOptions,
  result: DownloadAlbumResult,
  mime: string
): Promise<DownloadUrlHandle> {
  if (!options.createDownloadUrl) {
    throw new Error('缺少 Koishi HTTP 文件下载地址，请配置 server.selfUrl，或将 fileMethod 改为 buffer/file。')
  }

  return options.createDownloadUrl(result, mime)
}

function getSession(parentConfig?: ToolRunnableConfig): Session | undefined {
  return (parentConfig as ChatLunaToolRunnable | undefined)?.configurable?.session
}

function createChatLunaTool(createTool: () => unknown): ChatLunaTool {
  return {
    createTool,
    selector: () => true
  } as ChatLunaTool
}
