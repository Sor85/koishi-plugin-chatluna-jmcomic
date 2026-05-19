// JM HTTP 客户端测试。
// 使用假 HTTP 服务验证域名切换、图片域名和失败错误。

import type { HTTP, Logger } from 'koishi'
import { describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '../../src/config'
import { JmRequestError } from '../../src/errors'
import { JM_CLIENT_URL_LIST, JM_IMAGE_URL_LIST } from '../../src/jm/constants'
import { JmHttp } from '../../src/jm/http'

function createLogger() {
  return {
    warn: vi.fn(),
    info: vi.fn()
  } as unknown as Logger
}

describe('JmHttp', () => {
  it('uses the next client host after the first client host fails', async () => {
    const http = vi.fn(async (_method: string, url: string) => {
      if (url.includes(JM_CLIENT_URL_LIST[0])) {
        throw new Error('first host failed')
      }

      return { data: { ok: true } }
    }) as unknown as HTTP
    const client = new JmHttp({
      http,
      logger: createLogger(),
      config: { ...defaultConfig, retryCount: 1 }
    })

    await expect(client.request<{ ok: boolean }>('/search', 'POST', { responseType: 'json' })).resolves.toEqual({
      ok: true
    })

    expect(http).toHaveBeenNthCalledWith(1, 'POST', `https://${JM_CLIENT_URL_LIST[0]}/search`, { responseType: 'json' })
    expect(http).toHaveBeenNthCalledWith(2, 'POST', `https://${JM_CLIENT_URL_LIST[1]}/search`, { responseType: 'json' })
  })

  it('uses image hosts for image requests', async () => {
    const data = new ArrayBuffer(3)
    const http = vi.fn(async () => ({ data })) as unknown as HTTP
    const client = new JmHttp({
      http,
      logger: createLogger(),
      config: { ...defaultConfig, retryCount: 1 }
    })

    await expect(client.request<ArrayBuffer>('/media/photos/1/00001.webp', 'GET', {
      responseType: 'arraybuffer'
    }, 'image')).resolves.toBe(data)

    expect(http).toHaveBeenCalledWith('GET', `https://${JM_IMAGE_URL_LIST[0]}/media/photos/1/00001.webp`, {
      responseType: 'arraybuffer'
    })
  })

  it('tries the next image host when an image response is empty', async () => {
    const emptyData = new ArrayBuffer(0)
    const imageData = new ArrayBuffer(3)
    const http = vi.fn(async (_method: string, url: string) => {
      if (url.includes(JM_IMAGE_URL_LIST[0])) {
        return { data: emptyData }
      }

      return { data: imageData }
    }) as unknown as HTTP
    const client = new JmHttp({
      http,
      logger: createLogger(),
      config: { ...defaultConfig, retryCount: 1 }
    })

    await expect(client.request<ArrayBuffer>('/media/photos/1/00001.webp', 'GET', {
      responseType: 'arraybuffer'
    }, 'image')).resolves.toBe(imageData)

    expect(http).toHaveBeenNthCalledWith(1, 'GET', `https://${JM_IMAGE_URL_LIST[0]}/media/photos/1/00001.webp`, {
      responseType: 'arraybuffer'
    })
    expect(http).toHaveBeenNthCalledWith(2, 'GET', `https://${JM_IMAGE_URL_LIST[1]}/media/photos/1/00001.webp`, {
      responseType: 'arraybuffer'
    })
  })

  it('throws JmRequestError when every retry fails', async () => {
    const http = vi.fn(async () => {
      throw new Error('network failed')
    }) as unknown as HTTP
    const client = new JmHttp({
      http,
      logger: createLogger(),
      config: { ...defaultConfig, retryCount: 1 }
    })

    await expect(client.request('/album', 'POST', { responseType: 'json' })).rejects.toBeInstanceOf(JmRequestError)
    expect(http).toHaveBeenCalledTimes(JM_CLIENT_URL_LIST.length)
  })
})
