// HTTP 文件链接服务。
// 维护临时 token 到本地文件的映射，并通过 Koishi server 暴露下载路由。

import { createReadStream } from 'node:fs'
import { access } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { Context, Logger } from 'koishi'
import type { Config } from './config'
import type { DownloadAlbumResult } from './task/downloader'
import { filterSensitiveFileName } from './utils/file'

const routePath = '/chatluna-jmcomic/files'

interface FileLinkRecord {
  result: DownloadAlbumResult
  expiresAt: number
}

interface FileServerContext extends Context {
  server?: {
    config?: { selfUrl?: string }
    get(path: string, callback: (koaCtx: any) => Promise<void>): void
  }
}

// 创建和管理下载文件的 HTTP(S) 链接。
export class FileLinkService {
  private records = new Map<string, FileLinkRecord>()

  constructor(
    private ctx: FileServerContext,
    private config: Config,
    private logger: Logger
  ) {}

  // 注册文件下载路由。
  register(): void {
    if (!this.ctx.server) {
      this.logger.warn('server service is required for URL file links')
      return
    }

    this.ctx.server.get(`${routePath}/:token`, async (koaCtx) => {
      await this.handleDownload(koaCtx)
    })
  }

  // 为下载结果生成临时链接。
  create(result: DownloadAlbumResult, now = new Date()): string {
    const token = randomUUID()
    const expiresAt = now.getTime() + this.config.fileExpireHours * 60 * 60 * 1000
    this.records.set(token, { result, expiresAt })

    return `${this.getBaseUrl()}${routePath}/${token}`
  }

  // 删除过期 token。
  pruneExpired(now = new Date()): void {
    const current = now.getTime()
    for (const [token, record] of this.records) {
      if (record.expiresAt <= current) this.records.delete(token)
    }
  }

  private async handleDownload(koaCtx: any): Promise<void> {
    const token = koaCtx.params?.token
    const record = typeof token === 'string' ? this.records.get(token) : undefined
    if (!record || record.expiresAt <= Date.now()) {
      if (token) this.records.delete(token)
      koaCtx.status = 404
      koaCtx.body = 'Not found'
      return
    }

    try {
      await access(record.result.filePath)
    } catch {
      this.records.delete(token)
      koaCtx.status = 404
      koaCtx.body = 'Not found'
      return
    }

    const fileName = this.config.filterSensitiveFileName
      ? filterSensitiveFileName(record.result.fileName)
      : record.result.fileName
    koaCtx.attachment?.(fileName)
    koaCtx.type = record.result.extension === 'pdf' ? 'application/pdf' : 'application/zip'
    koaCtx.body = createReadStream(record.result.filePath)
  }

  private getBaseUrl(): string {
    if (!this.ctx.server) {
      throw new Error('URL 文件链接需要启用 Koishi server 服务')
    }

    const baseUrl = this.config.publicBaseUrl || this.ctx.server?.config?.selfUrl
    if (!baseUrl) {
      throw new Error('URL 文件链接需要配置 publicBaseUrl 或 Koishi server.selfUrl')
    }
    return baseUrl.replace(/\/$/, '')
  }
}
