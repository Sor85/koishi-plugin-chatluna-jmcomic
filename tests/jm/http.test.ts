// JM HTTP 客户端测试。
// 使用假 HTTP 服务验证域名切换、图片域名和失败错误。

import type { HTTP, Logger } from 'koishi'
import { describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '../../src/config'
import { JmRequestError } from '../../src/errors'
import { JM_API_DOMAIN_SERVER_LIST, JM_CLIENT_URL_LIST, JM_IMAGE_URL_LIST } from '../../src/jm/constants'
import { encodeDomainServerResponse } from '../support/jm-crypto'
import { JmHttp } from '../../src/jm/http'

function createLogger() {
  return {
    warn: vi.fn(),
    info: vi.fn()
  } as unknown as Logger
}

describe('JmHttp', () => {
  it('uses current mobile API hosts instead of stale web hosts', () => {
    expect(JM_CLIENT_URL_LIST).toEqual([
      'www.cdnhjk.net',
      'www.cdngwc.cc',
      'www.cdngwc.net',
      'www.cdngwc.club',
      'www.cdnhjk.cc'
    ])
  })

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
    expect(http).toHaveBeenCalledTimes(JM_CLIENT_URL_LIST.length + JM_API_DOMAIN_SERVER_LIST.length)
  })

  it('updates client hosts from domain server after all built-in client hosts fail', async () => {
    const encodedDomains = encodeDomainServerResponse({
      Server: ['new-api.example', 'backup-api.example']
    })
    const http = vi.fn(async (method: string, url: string) => {
      if (url === JM_API_DOMAIN_SERVER_LIST[0]) {
        return { data: encodedDomains }
      }
      if (url === 'https://new-api.example/album') {
        return { data: { ok: true } }
      }

      throw new Error(`failed: ${method} ${url}`)
    }) as unknown as HTTP
    const client = new JmHttp({
      http,
      logger: createLogger(),
      config: { ...defaultConfig, retryCount: 1 }
    })

    await expect(client.request<{ ok: boolean }>('/album', 'POST', { responseType: 'json' })).resolves.toEqual({
      ok: true
    })

    expect(http).toHaveBeenCalledWith('GET', JM_API_DOMAIN_SERVER_LIST[0], { responseType: 'text' })
    expect(http).toHaveBeenLastCalledWith('POST', 'https://new-api.example/album', { responseType: 'json' })
  })
})
