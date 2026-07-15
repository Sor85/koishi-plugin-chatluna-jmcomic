// ChatLuna JMComic 工具定义。
// 负责注册搜索、详情和下载入队工具。

import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { StructuredTool, type ToolRunnableConfig } from '@langchain/core/tools'
import { h, type Session } from 'koishi'
import type { ChatLunaService } from 'koishi-plugin-chatluna/services/chat'
import type { ChatLunaTool, ChatLunaToolRunnable } from 'koishi-plugin-chatluna/llm-core/platform/types'
import { z } from 'zod'
import type { Config, ToolConfigKey } from '../config'
import type { BrowseCategory, BrowseOrderBy, BrowseTimeRange, JmClient } from '../jm/client'
import type { DownloadAlbumInput, DownloadAlbumResult } from '../task/downloader'
import type { QueueTask, TaskQueue } from '../task/queue'
import { filterSensitiveFileName } from '../utils/file'

const searchSchema = z.object({
  query: z.string().min(1),
  limit: z.number().int().min(1).max(20).optional()
})

const browseSchema = z.object({
  page: z.number().int().min(1).optional(),
  time: z.enum(['today', 'week', 'month', 'all']).optional(),
  category: z.enum(['all', 'doujin', 'single', 'short', 'another', 'hanman', 'meiman', 'doujin_cosplay', 'cosplay', '3d', 'english_site']).optional(),
  orderBy: z.enum(['latest', 'view', 'picture', 'like', 'month_rank', 'week_rank', 'day_rank']).optional(),
  limit: z.number().int().min(1).max(20).optional()
})

const infoSchema = z.object({
  albumId: z.string().regex(/^\d+$/)
})

const downloadBaseSchema = z.object({
  albumId: z.string().regex(/^\d+$/).optional(),
  albumIds: z.array(z.string().regex(/^\d+$/)).min(1).max(10).optional(),
  password: z.string().optional()
})

function createDownloadSchema(allowFormat: boolean) {
  const schema = allowFormat
    ? downloadBaseSchema.extend({ format: z.enum(['pdf', 'zip']).optional() })
    : downloadBaseSchema

  return schema.refine((input) => input.albumId || input.albumIds?.length, {
    message: 'albumId 或 albumIds 至少需要提供一个'
  })
}

type DownloadToolSchema = ReturnType<typeof createDownloadSchema>

interface DownloadToolInputForSchema {
  albumId?: string
  albumIds?: string[]
  format?: 'pdf' | 'zip'
  password?: string
}

type SearchToolInput = z.infer<typeof searchSchema>
type BrowseToolInput = z.infer<typeof browseSchema>
type InfoToolInput = z.infer<typeof infoSchema>

// ChatLuna 工具注销函数。
export type ToolDispose = () => void

// 注册工具时需要的 ChatLuna 服务、JM 客户端、任务队列和配置。
export interface RegisterToolsOptions {
  chatluna: ChatLunaService
  client: JmClient
  queue: TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>
  config: Config
}

interface ToolRegistration {
  key: ToolConfigKey
  createTool: () => StructuredTool<any, any, any, string>
}

function isToolEnabled(config: Config, key: ToolConfigKey) {
  return Array.isArray(config.enabledTools) ? config.enabledTools.includes(key) : config[key].enabled ?? false
}

// 注册 JMComic 的 ChatLuna 工具，并返回对应注销函数。
export function registerChatLunaTools(options: RegisterToolsOptions): ToolDispose[] {
  const registrations: ToolRegistration[] = [
    {
      key: 'searchTool',
      createTool: () => new JmSearchTool(options.client)
    },
    {
      key: 'browseTool',
      createTool: () => new JmBrowseTool(options.client)
    },
    {
      key: 'infoTool',
      createTool: () => new JmInfoTool(options.client)
    },
    {
      key: 'downloadTool',
      createTool: () => new JmDownloadTool(options.queue, options.config)
    }
  ]

  return registrations.flatMap((registration) => {
    const toolConfig = options.config[registration.key]
    if (!isToolEnabled(options.config, registration.key)) return []

    return options.chatluna.platform.registerTool(
      toolConfig.toolName,
      createChatLunaTool(() => {
        const tool = registration.createTool()
        tool.name = toolConfig.toolName
        tool.description = toolConfig.description
        return tool
      }, toolConfig.description)
    )
  })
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
      results: result.content.slice(0, limit).map(formatSearchItem)
    })
  }
}

// 按分类、时间和排序浏览 JMComic 本子。
export class JmBrowseTool extends StructuredTool<any, BrowseToolInput, any, string> {
  name = 'jmcomic_browse'
  description = '按分类、时间范围和排序方式浏览 JMComic 本子。'
  schema = browseSchema

  constructor(private client: JmClient) {
    super()
  }

  protected async _call(input: BrowseToolInput): Promise<string> {
    const page = input.page ?? 1
    const time: BrowseTimeRange = input.time ?? 'all'
    const category: BrowseCategory = input.category ?? 'all'
    const orderBy: BrowseOrderBy = input.orderBy ?? 'latest'
    const limit = input.limit ?? 10
    const result = await this.client.browse({ page, time, category, orderBy })

    return JSON.stringify({
      ok: true,
      page,
      total: Number(result.total || 0),
      params: { time, category, orderBy },
      results: result.content.slice(0, limit).map(formatSearchItem)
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
      description: album.description,
      cover: album.cover,
      publishedAt: album.publishedAt,
      authors: album.authors,
      tags: album.tags,
      actors: album.actors,
      photoCount: album.photos.length,
      chapters: album.series.map((chapter) => {
        const photo = album.photos.find((item) => item.id === String(chapter.id))
        return {
          id: String(chapter.id),
          title: chapter.name,
          sort: chapter.sort,
          pageCount: photo?.images.length ?? null
        }
      }),
      likes: album.likes,
      totalViews: album.totalViews
    })
  }
}

// 把 JMComic 下载任务加入队列并返回任务信息。
export class JmDownloadTool extends StructuredTool<any, DownloadToolInputForSchema, any, string> {
  name = 'jmcomic_download'
  description = '将一个或多个 JMComic 本子下载为 PDF 或 ZIP，任务完成后按配置发送文件或生成链接。'
  schema: DownloadToolSchema

  constructor(
    private queue: TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
    private config: Config
  ) {
    super()
    this.schema = createDownloadSchema(config.allowAIChangeFormat)
  }

  protected async _call(
    input: DownloadToolInputForSchema,
    _runManager?: unknown,
    parentConfig?: ToolRunnableConfig
  ): Promise<string> {
    const format = this.config.allowAIChangeFormat
      ? input.format ?? this.config.defaultFormat
      : this.config.defaultFormat
    const password = input.password ?? this.config.password

    const session = getSession(parentConfig)
    const albumIds = normalizeAlbumIds(input)
    const tasks = albumIds.map((albumId) => {
      const added = this.queue.add({
        albumId,
        format,
        password,
        session
      })

      return {
        albumId,
        taskId: added.taskId,
        pendingAhead: added.pendingAhead,
        queuePosition: added.queuePosition
      }
    })

    const results = await Promise.all(tasks.map(async (task) => {
      const completedTask = await this.queue.waitForTask(task.taskId)
      return formatDownloadTaskResult(completedTask, task, this.config, password)
    }))

    if (tasks.length > 1) {
      return JSON.stringify({
        ok: results.every((result) => result.ok),
        status: results.every((result) => result.status === 'completed') ? 'completed' : 'failed',
        taskIds: tasks.map((task) => task.taskId),
        results
      })
    }

    return JSON.stringify(results[0])
  }
}

// 发送下载结果文件，按配置选择直接文件 URL 或内存 buffer。
export async function sendDownloadResult(
  session: Session | undefined,
  result: DownloadAlbumResult,
  config: Config,
  password?: string
): Promise<void> {
  if (!session) return
  const fileName = getDisplayFileName(result.fileName, config)

  if (config.fileMethod === 'url') {
    const lines = [
      `JMComic 下载完成：${result.title}`,
      `文件：${fileName}`
    ]
    if (result.fileUrl) lines.push(`链接：${result.fileUrl}`)
    if (password) lines.push(`密码：${password}`)
    await session.send(lines.join('\n'))
    return
  }

  if (config.fileMethod === 'file') {
    const url = pathToFileURL(result.filePath).href
    await session.send(h.file(url, { title: fileName }))
    return
  }

  const buffer = await readFile(result.filePath)
  await session.send(h.file(buffer, result.extension, { title: fileName }))
}

function getSession(parentConfig?: ToolRunnableConfig): Session | undefined {
  return (parentConfig as ChatLunaToolRunnable | undefined)?.configurable?.session
}

function normalizeAlbumIds(input: DownloadToolInputForSchema): string[] {
  return [...new Set([
    ...(input.albumId ? [input.albumId] : []),
    ...(input.albumIds ?? [])
  ])]
}

function formatDownloadTaskResult(
  task: QueueTask<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult> | undefined,
  added: {
    albumId: string
    taskId: number
  },
  config: Config,
  password: string | undefined
): Record<string, unknown> {
  if (!task) {
    return {
      ok: false,
      taskId: added.taskId,
      status: 'failed',
      albumId: added.albumId,
      error: '任务不存在'
    }
  }

  if (task.status === 'completed' && task.result) {
    const output: Record<string, unknown> = {
      ok: true,
      taskId: task.id,
      status: 'completed',
      albumId: task.result.albumId,
      title: task.result.title,
      fileName: getDisplayFileName(task.result.fileName, config),
      fileUrl: task.result.fileUrl ?? null
    }
    if (password) output.password = password
    return output
  }

  return {
    ok: false,
    taskId: task.id,
    status: 'failed',
    albumId: task.input.albumId,
    error: task.error ?? '下载任务未完成'
  }
}

function getDisplayFileName(fileName: string, config: Config) {
  return config.filterSensitiveFileName ? filterSensitiveFileName(fileName) : fileName
}

function formatSearchItem(item: {
  id: string
  name: string
  author: string
  category?: { title?: string | null }
  description: string
}) {
  return {
    id: item.id,
    title: item.name,
    author: item.author,
    category: item.category?.title,
    description: item.description
  }
}

function createChatLunaTool(
  createTool: ChatLunaTool['createTool'],
  description: string
): ChatLunaTool {
  return {
    createTool,
    selector: () => true,
    description
  }
}
