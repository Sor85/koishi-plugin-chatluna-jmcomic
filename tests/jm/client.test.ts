// JM 移动端客户端测试。
// 使用假 JmHttp 和本地加密数据验证请求参数与解密逻辑。

import type { Logger } from 'koishi'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '../../src/config'
import { JM_APP_TOKEN_SECRET_2 } from '../../src/jm/constants'
import { createTokenHeaders, md5Hex } from '../../src/jm/crypto'
import { JmClient } from '../../src/jm/client'
import type { JmHttp } from '../../src/jm/http'
import type { JmAlbumJson, JmPhotoJson, JmSearchJson } from '../../src/jm/types'
import { encryptJmJson } from '../support/jm-crypto'

const timestamp = 1700000000000

function encryptJson(value: unknown) {
  return encryptJmJson(value, timestamp)
}

function createLogger() {
  return {
    warn: vi.fn(),
    info: vi.fn()
  } as unknown as Logger
}

function createPhotoJson(id: number, name = `章节 ${id}`): JmPhotoJson {
  return {
    id,
    series: [],
    tags: '',
    name,
    images: ['00001.webp'],
    image_ids: ['00001'],
    addtime: '',
    series_id: '',
    is_favorite: false,
    liked: false,
    scramble_id: 0
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('JmClient', () => {
  it('sends search request and decodes encrypted result', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(timestamp)
    const searchJson: JmSearchJson = {
      search_query: '猫',
      total: '1',
      content: [{
        id: '100',
        author: '作者',
        description: '简介',
        name: '标题',
        image: 'cover.webp',
        category: { id: '1', title: '分类' },
        category_sub: { id: '2', title: null }
      }]
    }
    const request = vi.fn(async () => ({
      code: 200,
      data: encryptJson(searchJson)
    }))
    const client = new JmClient({ request } as unknown as JmHttp, defaultConfig, createLogger())

    await expect(client.search('猫')).resolves.toEqual(searchJson)
    expect(request).toHaveBeenCalledWith('/search', 'POST', {
      headers: createTokenHeaders(timestamp),
      params: { search_query: '猫' },
      responseType: 'json'
    })
  })

  it('sends browse request with category filters and decodes encrypted result', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(timestamp)
    const browseJson: JmSearchJson = {
      search_query: '',
      total: '1',
      content: [{
        id: '200',
        author: '作者',
        description: '简介',
        name: '标题',
        image: 'cover.webp',
        category: { id: '1', title: '分类' },
        category_sub: { id: '2', title: null }
      }]
    }
    const request = vi.fn(async () => ({
      code: 200,
      data: encryptJson(browseJson)
    }))
    const client = new JmClient({ request } as unknown as JmHttp, defaultConfig, createLogger())

    await expect(client.browse({
      page: 2,
      time: 'week',
      category: 'hanman',
      orderBy: 'view'
    })).resolves.toEqual(browseJson)
    expect(request).toHaveBeenCalledWith('/categories/filter', 'POST', {
      headers: createTokenHeaders(timestamp),
      params: {
        page: 2,
        order: '',
        c: 'hanman',
        o: 'mv_w'
      },
      responseType: 'json'
    })
  })

  it('uses album itself as the single chapter fallback when album has no series', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(timestamp)
    const albumJson: JmAlbumJson = {
      id: 123,
      name: '本子',
      images: ['cover.webp'],
      addtime: '2026-05-20',
      description: '简介',
      total_views: '9',
      likes: '8',
      series: [],
      author: ['作者'],
      tags: ['标签'],
      actors: []
    }
    const photoJson = createPhotoJson(123, '本子')
    const request = vi.fn(async (path: string) => {
      if (path === '/album') {
        return { code: 200, data: encryptJson(albumJson) }
      }

      return { code: 200, data: encryptJson(photoJson) }
    })
    const client = new JmClient({ request } as unknown as JmHttp, defaultConfig, createLogger())

    const album = await client.getAlbumById('123')

    expect(request).toHaveBeenNthCalledWith(1, '/album', 'POST', {
      headers: createTokenHeaders(timestamp),
      params: { id: '123' },
      responseType: 'json'
    })
    expect(request).toHaveBeenNthCalledWith(2, '/chapter', 'POST', {
      headers: createTokenHeaders(timestamp),
      params: { id: '123' },
      responseType: 'json'
    })
    expect(album.photos).toHaveLength(1)
    expect(album.photos[0].id).toBe('123')
    expect(album).toMatchObject({
      description: '简介',
      cover: 'cover.webp',
      publishedAt: '2026-05-20'
    })
  })

  it('extracts scramble id from template html', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(timestamp)
    const request = vi.fn(async () => 'var scramble_id = 456789;')
    const client = new JmClient({ request } as unknown as JmHttp, defaultConfig, createLogger())

    await expect(client.requestScrambleId('123')).resolves.toBe(456789)
    expect(request).toHaveBeenCalledWith('/chapter_view_template', 'POST', {
      headers: createTokenHeaders(timestamp, JM_APP_TOKEN_SECRET_2),
      params: { id: '123' },
      responseType: 'text'
    })
  })

  it('returns zero when template html has no scramble id', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(timestamp)
    const request = vi.fn(async () => '<html></html>')
    const client = new JmClient({ request } as unknown as JmHttp, defaultConfig, createLogger())

    await expect(client.requestScrambleId('123')).resolves.toBe(0)
  })

  it('downloads image through image hosts', async () => {
    const data = new ArrayBuffer(3)
    const request = vi.fn(async () => data)
    const client = new JmClient({ request } as unknown as JmHttp, defaultConfig, createLogger())

    await expect(client.downloadImage('123', '00001.webp')).resolves.toBe(data)
    expect(request).toHaveBeenCalledWith('/media/photos/123/00001.webp', 'GET', {
      responseType: 'arraybuffer'
    }, 'image')
  })
})
