// JM 移动端客户端。
// 封装搜索、本子详情、章节详情、图片下载和 scramble id 查询。

import type { Logger } from 'koishi'
import type { Config } from '../config'
import { AlbumNotFoundError, PhotoNotFoundError } from '../errors'
import { limitAll } from '../utils/limit'
import { JM_APP_TOKEN_SECRET_2 } from './constants'
import { createTokenHeaders, decodeEncryptedJson } from './crypto'
import { createAlbumEntity, createPhotoEntity } from './entities'
import { JmHttp } from './http'
import type { JmAlbumEntity, JmAlbumJson, JmBrowseJson, JmEncryptedResponse, JmPhotoEntity, JmPhotoJson, JmSearchJson } from './types'

export type BrowseTimeRange = 'today' | 'week' | 'month' | 'all'
export type BrowseCategory = 'all' | 'doujin' | 'single' | 'short' | 'another' | 'hanman' | 'meiman' | 'doujin_cosplay' | 'cosplay' | '3d' | 'english_site'
export type BrowseOrderBy = 'latest' | 'view' | 'picture' | 'like' | 'month_rank' | 'week_rank' | 'day_rank'

export interface BrowseOptions {
  page: number
  time: BrowseTimeRange
  category: BrowseCategory
  orderBy: BrowseOrderBy
}

const browseTimeMap: Record<BrowseTimeRange, string> = {
  today: 't',
  week: 'w',
  month: 'm',
  all: 'a'
}

const browseCategoryMap: Record<BrowseCategory, string> = {
  all: '0',
  doujin: 'doujin',
  single: 'single',
  short: 'short',
  another: 'another',
  hanman: 'hanman',
  meiman: 'meiman',
  doujin_cosplay: 'doujin_cosplay',
  cosplay: 'doujin_cosplay',
  '3d': '3D',
  english_site: 'english_site'
}

const browseOrderMap: Record<BrowseOrderBy, string> = {
  latest: 'mr',
  view: 'mv',
  picture: 'mp',
  like: 'tf',
  month_rank: 'mv_m',
  week_rank: 'mv_w',
  day_rank: 'mv_t'
}

// JM 移动端客户端，提供业务语义化 API。
export class JmClient {
  constructor(private http: JmHttp, private config: Config, private logger: Logger) {}

  // 搜索 JM 本子并返回解密后的搜索结果。
  async search(query: string): Promise<JmSearchJson> {
    const timestamp = Date.now()
    const response = await this.http.request<JmEncryptedResponse>('/search', 'POST', {
      headers: createTokenHeaders(timestamp),
      params: { search_query: query },
      responseType: 'json'
    })

    return decodeEncryptedJson<JmSearchJson>(response.data, timestamp)
  }

  // 按分类、时间和排序浏览 JM 本子。
  async browse(options: BrowseOptions): Promise<JmBrowseJson> {
    const timestamp = Date.now()
    const order = browseOrderMap[options.orderBy]
    const time = browseTimeMap[options.time]
    const response = await this.http.request<JmEncryptedResponse>('/categories/filter', 'POST', {
      headers: createTokenHeaders(timestamp),
      params: {
        page: options.page,
        order: '',
        c: browseCategoryMap[options.category],
        o: time === 'a' ? order : `${order}_${time}`
      },
      responseType: 'json'
    })

    return decodeEncryptedJson<JmBrowseJson>(response.data, timestamp)
  }

  // 获取 JM 本子详情，并补齐每个章节详情。
  async getAlbumById(albumId: string): Promise<JmAlbumEntity> {
    const timestamp = Date.now()
    const response = await this.http.request<JmEncryptedResponse>('/album', 'POST', {
      headers: createTokenHeaders(timestamp),
      params: { id: albumId },
      responseType: 'json'
    })
    const albumJson = decodeEncryptedJson<JmAlbumJson>(response.data, timestamp)

    if (!albumJson.name) {
      throw new AlbumNotFoundError(`Album not found: ${albumId}`)
    }

    const series = albumJson.series?.length
      ? albumJson.series
      : [{ id: albumId, name: albumJson.name, sort: '1' }]
    const photos = await limitAll(series.map((photo) => () => this.getPhotoById(photo.id)), 2)

    return createAlbumEntity({ ...albumJson, series }, photos)
  }

  // 获取 JM 章节详情。
  async getPhotoById(photoId: string): Promise<JmPhotoEntity> {
    const timestamp = Date.now()
    const response = await this.http.request<JmEncryptedResponse>('/chapter', 'POST', {
      headers: createTokenHeaders(timestamp),
      params: { id: photoId },
      responseType: 'json'
    })
    const photoJson = decodeEncryptedJson<JmPhotoJson>(response.data, timestamp)

    if (!photoJson.name) {
      throw new PhotoNotFoundError(`Photo not found: ${photoId}`)
    }

    return createPhotoEntity(photoJson)
  }

  // 请求章节模板中的 scramble id。
  async requestScrambleId(photoId: string): Promise<number> {
    const timestamp = Date.now()
    const html = await this.http.request<string>('/chapter_view_template', 'POST', {
      headers: createTokenHeaders(timestamp, JM_APP_TOKEN_SECRET_2),
      params: { id: photoId },
      responseType: 'text'
    })
    const matched = html.match(/var scramble_id = (\d+);/)

    return matched ? Number(matched[1]) : 0
  }

  // 下载 JM 图片原始数据。
  async downloadImage(photoId: string, image: string): Promise<ArrayBuffer> {
    const path = `/media/photos/${photoId}/${image}`

    if (this.config.debug) {
      this.logger.info(`Download JM image: ${path}`)
    }

    return this.http.request<ArrayBuffer>(path, 'GET', {
      responseType: 'arraybuffer'
    }, 'image')
  }
}
