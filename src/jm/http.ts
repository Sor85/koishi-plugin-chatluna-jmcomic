// JM HTTP 请求封装。
// 负责在客户端域名和图片域名之间选择，并按配置重试失败请求。

import type { HTTP, Logger } from 'koishi'
import type { Config } from '../config'
import { JmRequestError } from '../errors'
import { JM_API_DOMAIN_SERVER_LIST, JM_API_DOMAIN_SERVER_SECRET, JM_CLIENT_URL_LIST, JM_IMAGE_URL_LIST } from './constants'
import { decodeEncryptedJson } from './crypto'

interface JmDomainServerResponse {
  Server?: string[]
}

// JM 请求域名类型。
export type JmRequestKind = 'client' | 'image'

// JM HTTP 客户端构造参数。
export interface JmHttpOptions {
  http: HTTP
  logger: Logger
  config: Config
}

// JM HTTP 客户端，封装域名轮换和失败重试。
export class JmHttp {
  private updatedClientHosts: string[] | undefined

  constructor(private options: JmHttpOptions) {}

  // 请求 JM API，并在当前 kind 的域名列表中按配置重试。
  async request<T>(
    path: string,
    method: HTTP.Method,
    requestConfig: HTTP.RequestConfig,
    kind: JmRequestKind = 'client'
  ): Promise<T> {
    return this.requestWithHosts(path, method, requestConfig, kind, false)
  }

  private async requestWithHosts<T>(
    path: string,
    method: HTTP.Method,
    requestConfig: HTTP.RequestConfig,
    kind: JmRequestKind,
    didUpdateDomain: boolean
  ): Promise<T> {
    const hosts = kind === 'client'
      ? this.updatedClientHosts ?? JM_CLIENT_URL_LIST
      : JM_IMAGE_URL_LIST
    let lastError: unknown

    for (const host of hosts) {
      const url = `https://${host}${path}`

      for (let attempt = 1; attempt <= this.options.config.retryCount; attempt++) {
        try {
          const response = await this.options.http<T>(method, url, requestConfig)

          if (kind === 'image' && response.data instanceof ArrayBuffer && response.data.byteLength === 0) {
            throw new Error('empty image response')
          }

          return response.data as T
        } catch (error) {
          lastError = error

          if (this.options.config.debug) {
            this.options.logger.warn(`JM request failed: ${method} ${url} (${attempt}/${this.options.config.retryCount})`, error)
          }
        }
      }
    }

    if (kind === 'client' && !didUpdateDomain) {
      const latestHosts = await this.fetchLatestClientHosts()
      if (latestHosts.length > 0) {
        this.updatedClientHosts = latestHosts
        return this.requestWithHosts(path, method, requestConfig, kind, true)
      }
    }

    const reason = lastError instanceof Error ? lastError.message : String(lastError)
    throw new JmRequestError(`JM request failed: ${method} ${path}: ${reason}`)
  }

  private async fetchLatestClientHosts(): Promise<string[]> {
    for (const url of JM_API_DOMAIN_SERVER_LIST) {
      try {
        const response = await this.options.http<string>('GET', url, { responseType: 'text' })
        const encoded = typeof response.data === 'string' ? response.data.replace(/^[^\x00-\x7F]+/, '') : ''
        const data = decodeEncryptedJson<JmDomainServerResponse>(encoded, '', JM_API_DOMAIN_SERVER_SECRET)

        if (Array.isArray(data.Server) && data.Server.length > 0) {
          return data.Server
        }
      } catch (error) {
        if (this.options.config.debug) {
          this.options.logger.warn(`JM API domain update failed: ${url}`, error)
        }
      }
    }

    return []
  }
}
