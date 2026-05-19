// JM HTTP 请求封装。
// 负责在客户端域名和图片域名之间选择，并按配置重试失败请求。

import type { HTTP, Logger } from 'koishi'
import type { Config } from '../config'
import { JmRequestError } from '../errors'
import { JM_CLIENT_URL_LIST, JM_IMAGE_URL_LIST } from './constants'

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
  constructor(private options: JmHttpOptions) {}

  // 请求 JM API，并在当前 kind 的域名列表中按配置重试。
  async request<T>(
    path: string,
    method: HTTP.Method,
    requestConfig: HTTP.RequestConfig,
    kind: JmRequestKind = 'client'
  ): Promise<T> {
    const hosts = kind === 'client' ? JM_CLIENT_URL_LIST : JM_IMAGE_URL_LIST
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

    const reason = lastError instanceof Error ? lastError.message : String(lastError)
    throw new JmRequestError(`JM request failed: ${method} ${path}: ${reason}`)
  }
}
