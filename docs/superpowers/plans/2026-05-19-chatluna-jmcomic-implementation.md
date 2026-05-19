# ChatLuna JMComic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建一个纯 Koishi 插件，为 ChatLuna 注册 JMComic 搜索、详情、整本下载为 PDF/ZIP、任务状态查询工具。

**Architecture:** 插件在 Koishi 进程内完成 JM 移动端 API 请求、图片下载、图片解密、文件导出和会话发送。代码按职责拆成 JM 客户端、导出器、任务队列、ChatLuna 工具和插件入口，下载流程全部走队列，默认一次只处理一个任务。

**Tech Stack:** Koishi 4、TypeScript、ChatLuna Tool API、LangChain StructuredTool、zod、sharp、pdf-lib、archiver、archiver-zip-encrypted、vitest。

---

## 文件结构

需要创建的文件：

- `package.json`：npm 包信息、依赖、构建与测试脚本。
- `tsconfig.json`：TypeScript 编译配置。
- `vitest.config.ts`：单元测试配置。
- `src/index.ts`：Koishi 插件入口、配置 Schema、服务装配。
- `src/config.ts`：配置类型和默认值。
- `src/errors.ts`：插件内部错误类型。
- `src/utils/file.ts`：文件名清理、模板命名、目录删除。
- `src/utils/limit.ts`：简单并发控制。
- `src/jm/constants.ts`：JM API 域名、版本、密钥常量。
- `src/jm/crypto.ts`：token 生成、AES 解密、MD5 工具。
- `src/jm/types.ts`：JM API 响应类型和内部实体类型。
- `src/jm/entities.ts`：album/photo JSON 转换和图片分割数计算。
- `src/jm/http.ts`：带域名切换和重试的 HTTP 请求。
- `src/jm/client.ts`：搜索、详情、章节、下载和 scramble id 获取。
- `src/jm/decode.ts`：图片解密。
- `src/artifact/pdf.ts`：PDF 生成。
- `src/artifact/zip.ts`：ZIP 生成和可选密码。
- `src/task/queue.ts`：任务队列和状态管理。
- `src/task/downloader.ts`：整本下载到文件的编排。
- `src/chatluna/tools.ts`：ChatLuna 工具类和注册函数。
- `tests/utils/file.test.ts`：文件工具测试。
- `tests/jm/crypto.test.ts`：token 和分割数测试。
- `tests/task/queue.test.ts`：任务队列测试。
- `tests/artifact/zip.test.ts`：ZIP 导出测试。
- `tests/artifact/pdf.test.ts`：PDF 导出测试。

每个源码文件顶部写 2 到 3 行说明，测试文件也写 2 行说明。

---

### Task 1: 项目脚手架

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `src/index.ts`
- Create: `src/config.ts`

- [ ] **Step 1: 写入包和构建配置**

创建 `package.json`：

```json
{
  "name": "koishi-plugin-chatluna-jmcomic",
  "description": "为 ChatLuna 提供 JMComic 搜索和整本下载 PDF/ZIP 工具的 Koishi 插件。",
  "version": "0.1.0",
  "main": "lib/index.js",
  "typings": "lib/index.d.ts",
  "files": [
    "lib"
  ],
  "license": "MIT",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "keywords": [
    "chatbot",
    "koishi",
    "chatluna",
    "jmcomic"
  ],
  "peerDependencies": {
    "koishi": "^4.18.0",
    "koishi-plugin-chatluna": "^1.4.0-alpha.2"
  },
  "dependencies": {
    "@langchain/core": "^0.3.0",
    "archiver": "^7.0.1",
    "archiver-zip-encrypted": "^2.0.0",
    "form-data": "^4.0.2",
    "pdf-lib": "^1.17.1",
    "sharp": "^0.33.5",
    "zod": "^3.23.8"
  },
  "devDependencies": {
    "@types/archiver": "^6.0.3",
    "@types/node": "^20.11.0",
    "koishi-plugin-chatluna": "^1.4.0-alpha.2",
    "typescript": "^5.3.3",
    "vitest": "^1.6.0"
  },
  "koishi": {
    "description": {
      "zh": "为 ChatLuna 提供 JMComic 搜索、详情、整本下载 PDF/ZIP 的模型工具。"
    },
    "service": {
      "required": [
        "http"
      ],
      "optional": [
        "chatluna"
      ]
    }
  }
}
```

创建 `tsconfig.json`：

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "CommonJS",
    "moduleResolution": "Node",
    "declaration": true,
    "outDir": "lib",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "types": [
      "node"
    ]
  },
  "include": [
    "src/**/*.ts"
  ]
}
```

创建 `vitest.config.ts`：

```ts
// Vitest 配置文件。
// 测试只覆盖纯函数和文件生成逻辑，不连接真实 JMComic 网络。

import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node'
  }
})
```

- [ ] **Step 2: 写入最小入口和配置**

创建 `src/config.ts`：

```ts
// 插件配置定义。
// 这里集中维护默认值，入口文件只负责装配 Koishi Schema。

export type OutputFormat = 'pdf' | 'zip'
export type FileMethod = 'buffer' | 'file'

export interface Config {
  enableTools: boolean
  defaultFormat: OutputFormat
  fileMethod: FileMethod
  password?: string
  fileName: string
  retryCount: number
  concurrentDownloadLimit: number
  concurrentDecodeLimit: number
  concurrentTaskLimit: number
  zipLevel: number
  cache: boolean
  debug: boolean
}

export const defaultConfig: Config = {
  enableTools: true,
  defaultFormat: 'pdf',
  fileMethod: 'buffer',
  fileName: '{{name}} ({{id}})',
  retryCount: 5,
  concurrentDownloadLimit: 8,
  concurrentDecodeLimit: 4,
  concurrentTaskLimit: 1,
  zipLevel: 6,
  cache: false,
  debug: false
}
```

创建 `src/index.ts`：

```ts
// Koishi 插件入口。
// 第一阶段只暴露配置骨架，后续任务逐步接入 JM 客户端和 ChatLuna 工具。

import { Context, Schema, Session } from 'koishi'
import { Config, defaultConfig } from './config'

export const name = 'chatluna-jmcomic'

export const inject = {
  required: ['http'],
  optional: ['chatluna']
}

export const Config: Schema<Config> = Schema.object({
  enableTools: Schema.boolean().default(defaultConfig.enableTools),
  defaultFormat: Schema.union(['pdf', 'zip'] as const).default(defaultConfig.defaultFormat),
  fileMethod: Schema.union(['buffer', 'file'] as const).default(defaultConfig.fileMethod),
  password: Schema.string(),
  fileName: Schema.string().default(defaultConfig.fileName),
  retryCount: Schema.number().min(1).max(10).default(defaultConfig.retryCount),
  concurrentDownloadLimit: Schema.number().min(1).max(20).default(defaultConfig.concurrentDownloadLimit),
  concurrentDecodeLimit: Schema.number().min(1).max(20).default(defaultConfig.concurrentDecodeLimit),
  concurrentTaskLimit: Schema.number().min(1).max(5).default(defaultConfig.concurrentTaskLimit),
  zipLevel: Schema.number().min(0).max(9).default(defaultConfig.zipLevel),
  cache: Schema.boolean().default(defaultConfig.cache),
  debug: Schema.boolean().default(defaultConfig.debug)
})

export function apply(ctx: Context, config: Config) {
  const logger = ctx.logger(name)

  if (config.debug) {
    logger.info('chatluna-jmcomic loaded')
  }
}
```

- [ ] **Step 3: 运行类型检查**

Run:

```bash
npm install
npm run typecheck
```

Expected:

```text
found 0 errors
```

- [ ] **Step 4: 提交脚手架**

```bash
git add package.json tsconfig.json vitest.config.ts src/index.ts src/config.ts
git commit -m "工程：初始化 Koishi 插件脚手架"
```

---

### Task 2: 通用工具和错误类型

**Files:**
- Create: `src/errors.ts`
- Create: `src/utils/file.ts`
- Create: `src/utils/limit.ts`
- Create: `tests/utils/file.test.ts`

- [ ] **Step 1: 写文件工具测试**

创建 `tests/utils/file.test.ts`：

```ts
// 文件工具测试。
// 覆盖文件名清理和输出文件名模板，避免平台非法字符进入文件路径。

import { describe, expect, it } from 'vitest'
import { formatOutputName, sanitizeFileName } from '../../src/utils/file'

describe('sanitizeFileName', () => {
  it('replaces unsafe characters', () => {
    expect(sanitizeFileName('a/b:c*? <x>')).toBe('a_b_c_x')
  })

  it('uses fallback for empty names', () => {
    expect(sanitizeFileName('***')).toBe('untitled')
  })
})

describe('formatOutputName', () => {
  it('replaces known placeholders and sanitizes result', () => {
    expect(formatOutputName('{{name}} ({{id}})', 'A/B', '123')).toBe('A_B_123')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
npm test -- tests/utils/file.test.ts
```

Expected:

```text
FAIL tests/utils/file.test.ts
Cannot find module '../../src/utils/file'
```

- [ ] **Step 3: 写最小实现**

创建 `src/errors.ts`：

```ts
// 插件内部错误类型。
// 用明确错误类区分用户输入、远端请求和文件生成失败。

export class InvalidInputError extends Error {}
export class AlbumNotFoundError extends Error {}
export class PhotoNotFoundError extends Error {}
export class JmRequestError extends Error {}
export class ArtifactError extends Error {}
```

创建 `src/utils/file.ts`：

```ts
// 文件路径和输出名称工具。
// 所有从 JM 标题生成的路径都必须先经过这里清理。

import { rm } from 'node:fs/promises'

export function sanitizeFileName(fileName: string) {
  const sanitized = fileName
    .replace(/[<>:"/\\|?*()[\]{}!#$&;'`~]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 180)

  return sanitized || 'untitled'
}

export function formatOutputName(template: string, name: string, id: string, index?: number) {
  return sanitizeFileName(
    template
      .replaceAll('{{name}}', name)
      .replaceAll('{{id}}', id)
      .replaceAll('{{index}}', index == null ? '' : String(index))
  )
}

export async function removeDirIfExists(path: string) {
  await rm(path, { recursive: true, force: true })
}
```

创建 `src/utils/limit.ts`：

```ts
// 简单并发控制工具。
// 下载图片和解密图片都使用它限制同时运行的 Promise 数量。

export async function limitAll<T>(jobs: Array<() => Promise<T>>, limit: number): Promise<T[]> {
  const results: T[] = new Array(jobs.length)
  let next = 0

  async function worker() {
    while (next < jobs.length) {
      const current = next++
      results[current] = await jobs[current]()
    }
  }

  const workers = Array.from({ length: Math.min(limit, jobs.length) }, () => worker())
  await Promise.all(workers)
  return results
}
```

- [ ] **Step 4: 运行测试确认通过**

Run:

```bash
npm test -- tests/utils/file.test.ts
```

Expected:

```text
PASS tests/utils/file.test.ts
```

- [ ] **Step 5: 提交通用工具**

```bash
git add src/errors.ts src/utils/file.ts src/utils/limit.ts tests/utils/file.test.ts
git commit -m "工具：添加文件名和并发辅助函数"
```

---

### Task 3: JM 加密和实体转换

**Files:**
- Create: `src/jm/constants.ts`
- Create: `src/jm/crypto.ts`
- Create: `src/jm/types.ts`
- Create: `src/jm/entities.ts`
- Create: `tests/jm/crypto.test.ts`

- [ ] **Step 1: 写加密和分割数测试**

创建 `tests/jm/crypto.test.ts`：

```ts
// JM 加密工具和实体规则测试。
// 这些规则来自移动端 API，改错会直接导致请求失败或图片解密错误。

import { describe, expect, it } from 'vitest'
import { createTokenHeaders, md5Hex } from '../../src/jm/crypto'
import { createPhotoEntity } from '../../src/jm/entities'

describe('createTokenHeaders', () => {
  it('builds token and tokenparam', () => {
    const headers = createTokenHeaders(1700000000000)
    expect(headers.token).toBe(md5Hex('170000000000018comicAPP'))
    expect(headers.tokenparam).toBe('1700000000000,1.7.9')
  })
})

describe('photo split numbers', () => {
  it('uses zero split when photo id is below scramble id', () => {
    const photo = createPhotoEntity({
      id: 100,
      series: [],
      tags: '',
      name: 'p',
      images: ['00001.webp'],
      image_ids: ['00001'],
      addtime: '',
      series_id: '',
      is_favorite: false,
      liked: false,
      scramble_id: 0
    })

    expect(photo.getSplitNumbers(200)).toEqual([0])
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
npm test -- tests/jm/crypto.test.ts
```

Expected:

```text
FAIL tests/jm/crypto.test.ts
Cannot find module '../../src/jm/crypto'
```

- [ ] **Step 3: 写常量、类型、实体和加密工具**

创建 `src/jm/constants.ts`：

```ts
// JM 移动端 API 常量。
// 域名列表和密钥来自参考 Koishi 插件的可用实现。

export const JM_CLIENT_URL_LIST = [
  'www.cdnaspa.vip',
  'www.cdnaspa.club',
  'www.cdnplaystation6.vip',
  'www.cdnplaystation6.cc'
]

export const JM_IMAGE_URL_LIST = [
  'cdn-msp.jmapiproxy1.cc',
  'cdn-msp.jmapiproxy2.cc',
  'cdn-msp2.jmapiproxy2.cc',
  'cdn-msp3.jmapiproxy2.cc',
  'cdn-msp.jmapinodeudzn.net',
  'cdn-msp3.jmapinodeudzn.net'
]

export const JM_APP_VERSION = '1.7.9'
export const JM_APP_TOKEN_SECRET = '18comicAPP'
export const JM_APP_TOKEN_SECRET_2 = '18comicAPPContent'
export const JM_APP_DATA_SECRET = '185Hcomic3PAPP7R'
```

创建 `src/jm/types.ts`：

```ts
// JM API 原始类型和插件内部实体类型。
// 只保留第一版搜索、详情和整本下载需要的字段。

export interface JmEncryptedResponse {
  code: number
  data: string
}

export interface JmAlbumSeries {
  id: string
  name: string
  sort: string
}

export interface JmAlbumJson {
  id: number
  name: string
  images: string[]
  addtime: string
  description: string
  total_views: string
  likes: string
  series: JmAlbumSeries[]
  author: string[]
  tags: string[]
  actors: string[]
}

export interface JmPhotoJson {
  id: number
  series: string[]
  tags: string
  name: string
  images: string[]
  image_ids: string[]
  addtime: string
  series_id: string
  is_favorite: boolean
  liked: boolean
  scramble_id: number
}

export interface JmSearchContentJson {
  id: string
  author: string
  description: string
  name: string
  image: string
  category: { id: string; title: string }
  category_sub: { id: string; title: string | null }
}

export interface JmSearchJson {
  search_query: string
  total: string
  content: JmSearchContentJson[]
}

export interface JmPhotoEntity {
  id: string
  name: string
  images: string[]
  imageNames: string[]
  getSplitNumbers(scrambleId: number): number[]
}

export interface JmAlbumEntity {
  id: string
  name: string
  authors: string[]
  tags: string[]
  actors: string[]
  likes: string
  totalViews: string
  series: JmAlbumSeries[]
  photos: JmPhotoEntity[]
}
```

创建 `src/jm/crypto.ts`：

```ts
// JM 移动端加密工具。
// token 用于请求头，AES 解密用于解析 API 返回的 base64 data。

import { createDecipheriv, createHash, Encoding } from 'node:crypto'
import { JM_APP_DATA_SECRET, JM_APP_TOKEN_SECRET, JM_APP_VERSION } from './constants'

export function md5Hex(input: string, inputEncoding: Encoding = 'utf-8') {
  return createHash('md5').update(input, inputEncoding).digest('hex')
}

export function createTokenHeaders(timestamp: number, secret = JM_APP_TOKEN_SECRET) {
  return {
    token: md5Hex(`${timestamp}${secret}`),
    tokenparam: `${timestamp},${JM_APP_VERSION}`
  }
}

export function decodeEncryptedJson<T>(base64: string, timestamp: number | string, secret = JM_APP_DATA_SECRET): T {
  const key = Buffer.from(md5Hex(`${timestamp}${secret}`))
  const decipher = createDecipheriv('aes-256-ecb', key, null)
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(base64, 'base64')),
    decipher.final()
  ])

  return JSON.parse(decrypted.toString('utf-8')) as T
}
```

创建 `src/jm/entities.ts`：

```ts
// JM 实体转换。
// 这里封装 album/photo 字段整理和图片分割数规则。

import { md5Hex } from './crypto'
import { JmAlbumEntity, JmAlbumJson, JmPhotoEntity, JmPhotoJson } from './types'

const SCRAMBLE_268850 = 268850
const SCRAMBLE_421926 = 421926

export function createPhotoEntity(json: JmPhotoJson): JmPhotoEntity {
  const id = String(json.id)
  const imageNames = json.images.map((image) => image.split('.')[0])

  return {
    id,
    name: json.name,
    images: json.images,
    imageNames,
    getSplitNumbers(scrambleId: number) {
      return imageNames.map((name) => {
        const numericId = Number(id)
        if (numericId < scrambleId) return 0
        if (numericId < SCRAMBLE_268850) return 10

        const base = numericId < SCRAMBLE_421926 ? 10 : 8
        const hash = md5Hex(`${numericId}${name}`)
        const lastChar = hash[hash.length - 1]
        return (lastChar.charCodeAt(0) % base) * 2 + 2
      })
    }
  }
}

export function createAlbumEntity(json: JmAlbumJson, photos: JmPhotoEntity[]): JmAlbumEntity {
  return {
    id: String(json.id),
    name: json.name,
    authors: json.author ?? [],
    tags: json.tags ?? [],
    actors: json.actors ?? [],
    likes: json.likes,
    totalViews: json.total_views,
    series: json.series ?? [],
    photos
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run:

```bash
npm test -- tests/jm/crypto.test.ts
```

Expected:

```text
PASS tests/jm/crypto.test.ts
```

- [ ] **Step 5: 提交 JM 基础规则**

```bash
git add src/jm/constants.ts src/jm/crypto.ts src/jm/types.ts src/jm/entities.ts tests/jm/crypto.test.ts
git commit -m "核心：添加 JM 加密和实体转换"
```

---

### Task 4: JM HTTP 客户端

**Files:**
- Create: `src/jm/http.ts`
- Create: `src/jm/client.ts`

- [ ] **Step 1: 写 HTTP 域名切换实现**

创建 `src/jm/http.ts`：

```ts
// JM HTTP 请求封装。
// 请求失败时按域名列表切换，避免单个 API 域名不可用导致整次任务失败。

import { HTTP, Logger } from 'koishi'
import { Config } from '../config'
import { JmRequestError } from '../errors'
import { JM_CLIENT_URL_LIST, JM_IMAGE_URL_LIST } from './constants'

export type JmRequestKind = 'client' | 'image'

export interface JmHttpOptions {
  http: HTTP
  logger: Logger
  config: Config
}

export class JmHttp {
  constructor(private options: JmHttpOptions) {}

  async request<T>(path: string, method: 'GET' | 'POST', requestConfig: HTTP.RequestConfig, kind: JmRequestKind = 'client'): Promise<T> {
    const domains = kind === 'client' ? JM_CLIENT_URL_LIST : JM_IMAGE_URL_LIST
    let lastError: unknown

    for (const domain of domains) {
      const url = `https://${domain}${path}`

      for (let attempt = 0; attempt < this.options.config.retryCount; attempt++) {
        try {
          const response = await this.options.http(method, url, requestConfig)
          return response.data as T
        } catch (error) {
          lastError = error
          if (this.options.config.debug) {
            this.options.logger.warn(`JM 请求失败 ${url}，第 ${attempt + 1} 次`)
          }
        }
      }
    }

    throw new JmRequestError(lastError instanceof Error ? lastError.message : 'JM 请求失败')
  }
}
```

- [ ] **Step 2: 写 JM 客户端实现**

创建 `src/jm/client.ts`：

```ts
// JM 移动端 API 客户端。
// 对外提供搜索、获取整本信息、获取章节信息和下载图片能力。

import { Logger } from 'koishi'
import { AlbumNotFoundError, PhotoNotFoundError } from '../errors'
import { Config } from '../config'
import { limitAll } from '../utils/limit'
import { createAlbumEntity, createPhotoEntity } from './entities'
import { createTokenHeaders, decodeEncryptedJson } from './crypto'
import { JM_APP_TOKEN_SECRET_2 } from './constants'
import { JmAlbumEntity, JmAlbumJson, JmEncryptedResponse, JmPhotoJson, JmSearchJson } from './types'
import { JmHttp } from './http'

export class JmClient {
  constructor(
    private http: JmHttp,
    private config: Config,
    private logger: Logger
  ) {}

  async search(query: string) {
    const timestamp = Date.now()
    const headers = createTokenHeaders(timestamp)
    const response = await this.http.request<JmEncryptedResponse>('/search', 'POST', {
      params: { search_query: query },
      headers,
      responseType: 'json'
    })

    return decodeEncryptedJson<JmSearchJson>(response.data, timestamp)
  }

  async getAlbumById(albumId: string): Promise<JmAlbumEntity> {
    const timestamp = Date.now()
    const headers = createTokenHeaders(timestamp)
    const response = await this.http.request<JmEncryptedResponse>('/album', 'POST', {
      params: { id: albumId },
      headers,
      responseType: 'json'
    })

    const albumJson = decodeEncryptedJson<JmAlbumJson>(response.data, timestamp)
    if (!albumJson.name) throw new AlbumNotFoundError(`未找到本子 ${albumId}`)

    const series = albumJson.series?.length ? albumJson.series : [{ id: albumId, name: albumJson.name, sort: '1' }]
    const photos = await limitAll(
      series.map((item) => () => this.getPhotoById(item.id)),
      2
    )

    return createAlbumEntity(albumJson, photos)
  }

  async getPhotoById(photoId: string) {
    const timestamp = Date.now()
    const headers = createTokenHeaders(timestamp)
    const response = await this.http.request<JmEncryptedResponse>('/chapter', 'POST', {
      params: { id: photoId },
      headers,
      responseType: 'json'
    })

    const photoJson = decodeEncryptedJson<JmPhotoJson>(response.data, timestamp)
    if (!photoJson.name) throw new PhotoNotFoundError(`未找到章节 ${photoId}`)

    return createPhotoEntity(photoJson)
  }

  async requestScrambleId(photoId: string) {
    const timestamp = Date.now()
    const headers = createTokenHeaders(timestamp, JM_APP_TOKEN_SECRET_2)
    const html = await this.http.request<string>('/chapter_view_template', 'POST', {
      params: { id: photoId },
      headers,
      responseType: 'text'
    })

    const match = html.match(/var scramble_id = (\d+);/)
    return match ? Number(match[1]) : 0
  }

  async downloadImage(photoId: string, image: string) {
    const path = `/media/photos/${photoId}/${image}`
    if (this.config.debug) this.logger.info(`下载图片 ${path}`)
    return this.http.request<ArrayBuffer>(path, 'GET', { responseType: 'arraybuffer' }, 'image')
  }
}
```

- [ ] **Step 3: 运行类型检查**

Run:

```bash
npm run typecheck
```

Expected:

```text
found 0 errors
```

- [ ] **Step 4: 提交 JM 客户端**

```bash
git add src/jm/http.ts src/jm/client.ts
git commit -m "核心：添加 JM 移动端客户端"
```

---

### Task 5: 图片解密和文件导出

**Files:**
- Create: `src/jm/decode.ts`
- Create: `src/artifact/pdf.ts`
- Create: `src/artifact/zip.ts`
- Create: `tests/artifact/pdf.test.ts`
- Create: `tests/artifact/zip.test.ts`

- [ ] **Step 1: 写 PDF 和 ZIP 生成测试**

创建 `tests/artifact/pdf.test.ts`：

```ts
// PDF 导出测试。
// 使用 sharp 生成本地小图片，避免测试依赖真实网络。

import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { createPdfFromImages } from '../../src/artifact/pdf'

const root = join(process.cwd(), '.tmp-pdf-test')

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('createPdfFromImages', () => {
  it('creates a non-empty pdf', async () => {
    await mkdir(root, { recursive: true })
    const image = join(root, '1.png')
    await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toFile(image)

    const output = join(root, 'out.pdf')
    await createPdfFromImages([image], output)

    expect((await stat(output)).size).toBeGreaterThan(0)
  })
})
```

创建 `tests/artifact/zip.test.ts`：

```ts
// ZIP 导出测试。
// 验证普通 ZIP 能生成非空文件，密码 ZIP 由人工联调覆盖。

import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createZipFromDirectory } from '../../src/artifact/zip'

const root = join(process.cwd(), '.tmp-zip-test')

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('createZipFromDirectory', () => {
  it('creates a non-empty zip', async () => {
    const input = join(root, 'input')
    await mkdir(input, { recursive: true })
    await writeFile(join(input, 'a.txt'), 'hello')

    const output = join(root, 'out.zip')
    await createZipFromDirectory([{ directory: input, destpath: false }], output, undefined, 6)

    expect((await stat(output)).size).toBeGreaterThan(0)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
npm test -- tests/artifact/pdf.test.ts tests/artifact/zip.test.ts
```

Expected:

```text
FAIL tests/artifact/pdf.test.ts
Cannot find module '../../src/artifact/pdf'
```

- [ ] **Step 3: 写图片解密和导出实现**

创建 `src/jm/decode.ts`：

```ts
// JM 图片解密。
// 部分图片需要按高度切片重排，规则由 photo split number 决定。

import sharp from 'sharp'

export async function decodeImage(input: Buffer, splitNumber: number, outputPath: string) {
  if (splitNumber <= 0) {
    await sharp(input).toFile(outputPath)
    return
  }

  const metadata = await sharp(input).metadata()
  const height = metadata.height ?? 0
  const width = metadata.width ?? 0

  if (height < splitNumber || width <= 0) {
    await sharp(input).toFile(outputPath)
    return
  }

  const over = height % splitNumber
  const move = Math.floor(height / splitNumber)
  const parts: Array<{ input: Buffer; top: number; left: number }> = []

  for (let i = 0; i < splitNumber; i++) {
    let currentMove = move
    let ySrc = height - move * (i + 1) - over
    let yDst = move * i

    if (i === 0) {
      currentMove += over
    } else {
      yDst += over
    }

    const part = await sharp(input)
      .extract({ left: 0, top: ySrc, width, height: currentMove })
      .toBuffer()
    parts.push({ input: part, top: yDst, left: 0 })
  }

  await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 255, g: 255, b: 255 }
    }
  })
    .composite(parts)
    .webp()
    .toFile(outputPath)
}
```

创建 `src/artifact/pdf.ts`：

```ts
// PDF 导出器。
// 使用 pdf-lib 和 sharp 生成 PDF，避免引入更容易安装失败的 native PDF 依赖。

import { readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { PDFDocument } from 'pdf-lib'

export async function createPdfFromImages(imagePaths: string[], outputPath: string) {
  const doc = await PDFDocument.create()

  for (const imagePath of imagePaths) {
    const pngBuffer = await sharp(await readFile(imagePath)).png().toBuffer()
    const png = await doc.embedPng(pngBuffer)
    const page = doc.addPage([png.width, png.height])
    page.drawImage(png, { x: 0, y: 0, width: png.width, height: png.height })
  }

  const bytes = await doc.save()
  await writeFile(outputPath, bytes)
}
```

创建 `src/artifact/zip.ts`：

```ts
// ZIP 导出器。
// 支持普通 ZIP 和带密码 ZIP，密码能力只承诺给 ZIP 使用。

import fs from 'node:fs'
import { basename } from 'node:path'
import archiver from 'archiver'
import archiverZipEncrypted from 'archiver-zip-encrypted'

export interface ZipSource {
  directory: string
  destpath: string | false
}

export async function createZipFromDirectory(sources: ZipSource[], outputPath: string, password: string | undefined, level: number) {
  if (!archiver.isRegisteredFormat('zip-encrypted')) {
    archiver.registerFormat('zip-encrypted', archiverZipEncrypted)
  }

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(outputPath)
    const options: archiver.ArchiverOptions = { zlib: { level } }

    if (password) {
      ;(options as Record<string, unknown>).encryptionMethod = 'aes256'
      ;(options as Record<string, unknown>).password = password
    }

    const archive = archiver.create(password ? 'zip-encrypted' : 'zip', options)
    output.on('close', resolve)
    output.on('error', reject)
    archive.on('error', reject)
    archive.pipe(output)

    for (const source of sources) {
      archive.directory(source.directory, source.destpath)
    }

    void archive.finalize()
  })
}

export async function createZipFromFile(inputPath: string, outputPath: string, password: string | undefined, level: number) {
  if (!archiver.isRegisteredFormat('zip-encrypted')) {
    archiver.registerFormat('zip-encrypted', archiverZipEncrypted)
  }

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(outputPath)
    const options: archiver.ArchiverOptions = { zlib: { level } }

    if (password) {
      ;(options as Record<string, unknown>).encryptionMethod = 'aes256'
      ;(options as Record<string, unknown>).password = password
    }

    const archive = archiver.create(password ? 'zip-encrypted' : 'zip', options)
    output.on('close', resolve)
    output.on('error', reject)
    archive.on('error', reject)
    archive.pipe(output)
    archive.file(inputPath, { name: basename(inputPath) })
    void archive.finalize()
  })
}
```

- [ ] **Step 4: 运行导出测试确认通过**

Run:

```bash
npm test -- tests/artifact/pdf.test.ts tests/artifact/zip.test.ts
```

Expected:

```text
PASS tests/artifact/pdf.test.ts
PASS tests/artifact/zip.test.ts
```

- [ ] **Step 5: 提交导出能力**

```bash
git add src/jm/decode.ts src/artifact/pdf.ts src/artifact/zip.ts tests/artifact/pdf.test.ts tests/artifact/zip.test.ts
git commit -m "功能：添加图片解密和文件导出"
```

---

### Task 6: 任务队列

**Files:**
- Create: `src/task/queue.ts`
- Create: `tests/task/queue.test.ts`

- [ ] **Step 1: 写队列测试**

创建 `tests/task/queue.test.ts`：

```ts
// 下载任务队列测试。
// 验证任务状态转换和失败记录，避免 ChatLuna 工具返回错误状态。

import { describe, expect, it } from 'vitest'
import { TaskQueue } from '../../src/task/queue'

describe('TaskQueue', () => {
  it('runs tasks and stores completed result', async () => {
    const queue = new TaskQueue<string, string>(async (input) => `${input}-done`, 1)
    const result = queue.add('a')

    expect(result.queuePosition).toBe(1)
    await queue.waitForIdle()

    const task = queue.get(result.taskId)
    expect(task?.status).toBe('completed')
    expect(task?.result).toBe('a-done')
  })

  it('stores failure message', async () => {
    const queue = new TaskQueue<string, string>(async () => {
      throw new Error('boom')
    }, 1)

    const result = queue.add('a')
    await queue.waitForIdle()

    const task = queue.get(result.taskId)
    expect(task?.status).toBe('failed')
    expect(task?.error).toBe('boom')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
npm test -- tests/task/queue.test.ts
```

Expected:

```text
FAIL tests/task/queue.test.ts
Cannot find module '../../src/task/queue'
```

- [ ] **Step 3: 写队列实现**

创建 `src/task/queue.ts`：

```ts
// 下载任务队列。
// 队列负责限制同时执行的任务数，并保留任务状态供工具查询。

import { randomUUID } from 'node:crypto'

export type TaskStatus = 'pending' | 'processing' | 'completed' | 'failed'

export interface QueueTask<Input, Result> {
  id: string
  input: Input
  status: TaskStatus
  createdAt: string
  processedAt?: string
  result?: Result
  error?: string
}

export interface AddTaskResult {
  taskId: string
  pendingAhead: number
  queuePosition: number
}

export class TaskQueue<Input, Result> {
  private tasks: Array<QueueTask<Input, Result>> = []
  private active = 0
  private idleResolvers: Array<() => void> = []

  constructor(
    private processor: (input: Input) => Promise<Result>,
    private concurrency: number
  ) {}

  add(input: Input): AddTaskResult {
    const task: QueueTask<Input, Result> = {
      id: randomUUID(),
      input,
      status: 'pending',
      createdAt: new Date().toISOString()
    }

    this.tasks.push(task)
    const position = this.position(task.id)
    queueMicrotask(() => this.process())
    return { taskId: task.id, ...position }
  }

  get(id: string) {
    return this.tasks.find((task) => task.id === id)
  }

  list() {
    return [...this.tasks]
  }

  async waitForIdle() {
    if (this.isIdle()) return
    await new Promise<void>((resolve) => this.idleResolvers.push(resolve))
  }

  private position(taskId: string) {
    let pendingAhead = 0
    let queuePosition = -1

    for (const task of this.tasks) {
      if (task.id === taskId) {
        queuePosition = pendingAhead + 1
        break
      }
      if (task.status === 'pending' || task.status === 'processing') {
        pendingAhead++
      }
    }

    return { pendingAhead, queuePosition }
  }

  private process() {
    while (this.active < this.concurrency) {
      const task = this.tasks.find((item) => item.status === 'pending')
      if (!task) break

      this.active++
      task.status = 'processing'
      void this.run(task)
    }
  }

  private async run(task: QueueTask<Input, Result>) {
    try {
      task.result = await this.processor(task.input)
      task.status = 'completed'
    } catch (error) {
      task.status = 'failed'
      task.error = error instanceof Error ? error.message : String(error)
    } finally {
      task.processedAt = new Date().toISOString()
      this.active--
      this.process()
      this.resolveIdleIfNeeded()
    }
  }

  private isIdle() {
    return this.active === 0 && this.tasks.every((task) => task.status !== 'pending' && task.status !== 'processing')
  }

  private resolveIdleIfNeeded() {
    if (!this.isIdle()) return
    const resolvers = this.idleResolvers.splice(0)
    for (const resolve of resolvers) resolve()
  }
}
```

- [ ] **Step 4: 运行队列测试确认通过**

Run:

```bash
npm test -- tests/task/queue.test.ts
```

Expected:

```text
PASS tests/task/queue.test.ts
```

- [ ] **Step 5: 提交任务队列**

```bash
git add src/task/queue.ts tests/task/queue.test.ts
git commit -m "功能：添加下载任务队列"
```

---

### Task 7: 下载编排服务

**Files:**
- Create: `src/task/downloader.ts`

- [ ] **Step 1: 写整本下载服务**

创建 `src/task/downloader.ts`：

```ts
// 整本下载编排服务。
// 它把 JM 客户端、图片解密、PDF/ZIP 导出和缓存清理串成一个任务。

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Logger } from 'koishi'
import { Config, OutputFormat } from '../config'
import { ArtifactError, InvalidInputError } from '../errors'
import { createPdfFromImages } from '../artifact/pdf'
import { createZipFromDirectory } from '../artifact/zip'
import { decodeImage } from '../jm/decode'
import { JmClient } from '../jm/client'
import { JmAlbumEntity, JmPhotoEntity } from '../jm/types'
import { formatOutputName, removeDirIfExists, sanitizeFileName } from '../utils/file'
import { limitAll } from '../utils/limit'

export interface DownloadAlbumInput {
  albumId: string
  format: OutputFormat
  password?: string
}

export interface DownloadAlbumResult {
  albumId: string
  title: string
  filePath: string
  fileName: string
  extension: 'pdf' | 'zip'
}

export class AlbumDownloader {
  constructor(
    private root: string,
    private client: JmClient,
    private config: Config,
    private logger: Logger
  ) {}

  async download(input: DownloadAlbumInput): Promise<DownloadAlbumResult> {
    if (!/^\d+$/.test(input.albumId)) {
      throw new InvalidInputError('albumId 必须是数字')
    }
    if (input.format === 'pdf' && input.password) {
      throw new InvalidInputError('PDF 第一版不支持密码，请改用 ZIP')
    }

    const album = await this.client.getAlbumById(input.albumId)
    const albumDir = join(this.root, 'album', album.id)
    const outputDir = join(albumDir, 'output')
    await mkdir(outputDir, { recursive: true })

    await this.downloadAndDecodeAlbum(album, albumDir)

    const outputBaseName = formatOutputName(this.config.fileName, album.name, album.id)
    const filePath = input.format === 'pdf'
      ? await this.buildPdf(album, albumDir, outputDir, outputBaseName)
      : await this.buildZip(album, albumDir, outputDir, outputBaseName, input.password)

    return {
      albumId: album.id,
      title: album.name,
      filePath,
      fileName: `${outputBaseName}.${input.format}`,
      extension: input.format
    }
  }

  async cleanup(albumId: string) {
    if (!this.config.cache) {
      await removeDirIfExists(join(this.root, 'album', albumId))
    }
  }

  private async downloadAndDecodeAlbum(album: JmAlbumEntity, albumDir: string) {
    for (const photo of album.photos) {
      await this.downloadAndDecodePhoto(photo, albumDir, album.photos.length > 1)
    }
  }

  private async downloadAndDecodePhoto(photo: JmPhotoEntity, albumDir: string, nested: boolean) {
    const originDir = nested ? join(albumDir, 'origin', photo.id) : join(albumDir, 'origin')
    const decodedDir = nested ? join(albumDir, 'decoded', photo.id) : join(albumDir, 'decoded')
    await mkdir(originDir, { recursive: true })
    await mkdir(decodedDir, { recursive: true })

    const scrambleId = await this.client.requestScrambleId(photo.id)
    const splitNumbers = photo.getSplitNumbers(scrambleId)

    await limitAll(
      photo.images.map((image) => async () => {
        const originPath = join(originDir, sanitizeFileName(image))
        const data = Buffer.from(await this.client.downloadImage(photo.id, image))
        if (data.byteLength === 0) throw new ArtifactError(`图片为空：${photo.id}/${image}`)
        await writeFile(originPath, data)
      }),
      this.config.concurrentDownloadLimit
    )

    await limitAll(
      photo.images.map((image, index) => async () => {
        const originPath = join(originDir, sanitizeFileName(image))
        const decodedPath = join(decodedDir, sanitizeFileName(image))
        await decodeImage(await readFile(originPath), splitNumbers[index], decodedPath)
      }),
      this.config.concurrentDecodeLimit
    )

    if (this.config.debug) this.logger.info(`章节 ${photo.id} 下载解密完成`)
  }

  private async buildPdf(album: JmAlbumEntity, albumDir: string, outputDir: string, outputBaseName: string) {
    const imagePaths = await this.listDecodedImages(album, albumDir)
    const outputPath = join(outputDir, `${outputBaseName}.pdf`)
    await createPdfFromImages(imagePaths, outputPath)
    return outputPath
  }

  private async buildZip(album: JmAlbumEntity, albumDir: string, outputDir: string, outputBaseName: string, password?: string) {
    const decodedRoot = join(albumDir, 'decoded')
    const outputPath = join(outputDir, `${outputBaseName}.zip`)
    const sources = album.photos.length > 1
      ? album.photos.map((photo, index) => ({
          directory: join(decodedRoot, photo.id),
          destpath: `第${index + 1}章`
        }))
      : [{ directory: decodedRoot, destpath: false as const }]

    await createZipFromDirectory(sources, outputPath, password, this.config.zipLevel)
    return outputPath
  }

  private async listDecodedImages(album: JmAlbumEntity, albumDir: string) {
    const decodedRoot = join(albumDir, 'decoded')
    const dirs = album.photos.length > 1
      ? album.photos.map((photo) => join(decodedRoot, photo.id))
      : [decodedRoot]

    const paths: string[] = []
    for (const dir of dirs) {
      const files = await readdir(dir)
      paths.push(...files.sort().map((file) => join(dir, file)))
    }
    return paths
  }
}
```

- [ ] **Step 2: 运行类型检查**

Run:

```bash
npm run typecheck
```

Expected:

```text
found 0 errors
```

- [ ] **Step 3: 提交下载编排**

```bash
git add src/task/downloader.ts
git commit -m "功能：添加整本下载编排"
```

---

### Task 8: ChatLuna 工具注册

**Files:**
- Create: `src/chatluna/tools.ts`
- Modify: `src/index.ts`

- [ ] **Step 1: 写 ChatLuna 工具类和注册函数**

创建 `src/chatluna/tools.ts`：

```ts
// ChatLuna 工具注册。
// 工具只返回结构化文本，下载完成后的文件发送由后台队列处理。

import { readFile } from 'node:fs/promises'
import { StructuredTool } from '@langchain/core/tools'
import { CallbackManagerForToolRun } from '@langchain/core/callbacks/manager'
import { h, Session } from 'koishi'
import { z } from 'zod'
import type { ChatLunaToolRunnable } from 'koishi-plugin-chatluna/llm-core/platform/types'
import { ChatLunaPlugin } from 'koishi-plugin-chatluna/services/chat'
import { Config } from '../config'
import { JmClient } from '../jm/client'
import { AlbumDownloader, DownloadAlbumInput, DownloadAlbumResult } from '../task/downloader'
import { TaskQueue } from '../task/queue'

type ToolDispose = () => void

export interface RegisterToolsOptions {
  plugin: ChatLunaPlugin
  client: JmClient
  queue: TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>
  config: Config
}

export function registerChatLunaTools(options: RegisterToolsOptions): ToolDispose[] {
  return [
    options.plugin.registerTool('jmcomic_search', {
      selector: () => true,
      createTool: () => new JmSearchTool(options.client)
    }),
    options.plugin.registerTool('jmcomic_info', {
      selector: () => true,
      createTool: () => new JmInfoTool(options.client)
    }),
    options.plugin.registerTool('jmcomic_download', {
      selector: () => true,
      createTool: () => new JmDownloadTool(options.queue, options.config)
    }),
    options.plugin.registerTool('jmcomic_task_status', {
      selector: () => true,
      createTool: () => new JmTaskStatusTool(options.queue)
    })
  ]
}

class JmSearchTool extends StructuredTool {
  name = 'jmcomic_search'
  description = 'Search JMComic albums by keyword. Returns album IDs and summary fields.'
  schema = z.object({
    query: z.string().min(1).describe('Search keyword'),
    page: z.number().int().min(1).optional().describe('Result page. JM mobile API returns one page per request.'),
    limit: z.number().int().min(1).max(20).optional().describe('Max results to return')
  })

  constructor(private client: JmClient) {
    super()
  }

  async _call(input: z.infer<typeof this.schema>) {
    const result = await this.client.search(input.query)
    const limit = input.limit ?? 10
    return JSON.stringify({
      ok: true,
      query: result.search_query,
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

class JmInfoTool extends StructuredTool {
  name = 'jmcomic_info'
  description = 'Get JMComic album details by album ID.'
  schema = z.object({
    albumId: z.string().regex(/^\d+$/).describe('JMComic album ID')
  })

  constructor(private client: JmClient) {
    super()
  }

  async _call(input: z.infer<typeof this.schema>) {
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

class JmDownloadTool extends StructuredTool {
  name = 'jmcomic_download'
  description = 'Queue a JMComic album download. PDF has no password support in v1; use ZIP when password is needed.'
  schema = z.object({
    albumId: z.string().regex(/^\d+$/).describe('JMComic album ID'),
    format: z.enum(['pdf', 'zip']).optional().describe('Output format'),
    password: z.string().optional().describe('ZIP password. Not supported for PDF.')
  })

  constructor(
    private queue: TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>,
    private config: Config
  ) {
    super()
  }

  async _call(input: z.infer<typeof this.schema>, _runManager?: CallbackManagerForToolRun, runnable?: ChatLunaToolRunnable) {
    const format = input.format ?? this.config.defaultFormat
    if (format === 'pdf' && input.password) {
      return JSON.stringify({ ok: false, error: 'PDF 第一版不支持密码，请改用 ZIP' })
    }

    const session = runnable?.configurable?.session as Session | undefined
    const added = this.queue.add({
      albumId: input.albumId,
      format,
      password: input.password ?? this.config.password,
      session
    })

    return JSON.stringify({
      ok: true,
      taskId: added.taskId,
      status: 'pending',
      pendingAhead: added.pendingAhead,
      queuePosition: added.queuePosition,
      message: '下载任务已加入队列。完成后会自动发送文件，也可以调用 jmcomic_task_status 查询状态。'
    })
  }
}

class JmTaskStatusTool extends StructuredTool {
  name = 'jmcomic_task_status'
  description = 'Query a queued JMComic download task status by task ID.'
  schema = z.object({
    taskId: z.string().min(1).describe('Task ID returned by jmcomic_download')
  })

  constructor(private queue: TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>) {
    super()
  }

  async _call(input: z.infer<typeof this.schema>) {
    const task = this.queue.get(input.taskId)
    if (!task) return JSON.stringify({ ok: false, error: '任务不存在' })

    return JSON.stringify({
      ok: true,
      taskId: task.id,
      status: task.status,
      fileName: task.result?.fileName,
      error: task.error
    })
  }
}

export async function sendDownloadResult(session: Session | undefined, result: DownloadAlbumResult, config: Config) {
  if (!session) return

  if (config.fileMethod === 'file') {
    await session.send(h.file(`file:///${result.filePath}`, { title: result.fileName }))
    return
  }

  const buffer = await readFile(result.filePath)
  await session.send(h.file(buffer, result.extension, { title: result.fileName }))
}
```

- [ ] **Step 2: 修改入口装配工具**

修改 `src/index.ts` 为：

```ts
// Koishi 插件入口。
// 负责配置 Schema、JM 服务装配、任务队列和 ChatLuna 工具注册。

import { Context, Schema } from 'koishi'
import { join } from 'node:path'
import { ChatLunaPlugin } from 'koishi-plugin-chatluna/services/chat'
import { Config, defaultConfig } from './config'
import { JmHttp } from './jm/http'
import { JmClient } from './jm/client'
import { AlbumDownloader, DownloadAlbumInput, DownloadAlbumResult } from './task/downloader'
import { TaskQueue } from './task/queue'
import { registerChatLunaTools, sendDownloadResult } from './chatluna/tools'

export const name = 'chatluna-jmcomic'

export const inject = {
  required: ['http'],
  optional: ['chatluna']
}

export const Config: Schema<Config> = Schema.object({
  enableTools: Schema.boolean().default(defaultConfig.enableTools),
  defaultFormat: Schema.union(['pdf', 'zip'] as const).default(defaultConfig.defaultFormat),
  fileMethod: Schema.union(['buffer', 'file'] as const).default(defaultConfig.fileMethod),
  password: Schema.string(),
  fileName: Schema.string().default(defaultConfig.fileName),
  retryCount: Schema.number().min(1).max(10).default(defaultConfig.retryCount),
  concurrentDownloadLimit: Schema.number().min(1).max(20).default(defaultConfig.concurrentDownloadLimit),
  concurrentDecodeLimit: Schema.number().min(1).max(20).default(defaultConfig.concurrentDecodeLimit),
  concurrentTaskLimit: Schema.number().min(1).max(5).default(defaultConfig.concurrentTaskLimit),
  zipLevel: Schema.number().min(0).max(9).default(defaultConfig.zipLevel),
  cache: Schema.boolean().default(defaultConfig.cache),
  debug: Schema.boolean().default(defaultConfig.debug)
})

export function apply(ctx: Context, config: Config) {
  const logger = ctx.logger(name)
  const root = join(ctx.baseDir, 'data', 'chatluna-jmcomic')
  const jmHttp = new JmHttp({ http: ctx.http, logger, config })
  const client = new JmClient(jmHttp, config, logger)
  const downloader = new AlbumDownloader(root, client, config, logger)

  const queue = new TaskQueue<DownloadAlbumInput & { session?: Session }, DownloadAlbumResult>(async (input) => {
    const result = await downloader.download(input)
    try {
      await sendDownloadResult(input.session, result, config)
      return result
    } finally {
      await downloader.cleanup(result.albumId)
    }
  }, config.concurrentTaskLimit)

  if (!config.enableTools) return

  ctx.on('ready', () => {
    if (!ctx.chatluna) {
      logger.warn('ChatLuna 服务不可用，跳过 JMComic 工具注册')
      return
    }

    const plugin = new ChatLunaPlugin(ctx, config, name, false)
    const disposers = registerChatLunaTools({ plugin, client, queue, config })

    ctx.on('dispose', () => {
      for (const dispose of disposers) dispose()
    })
  })
}
```

- [ ] **Step 3: 运行类型检查**

Run:

```bash
npm run typecheck
```

Expected:

```text
found 0 errors
```

- [ ] **Step 4: 提交 ChatLuna 工具**

```bash
git add src/chatluna/tools.ts src/index.ts
git commit -m "功能：注册 ChatLuna JMComic 工具"
```

---

### Task 9: 文档和最终验证

**Files:**
- Create: `README.md`
- Modify: `package.json`

- [ ] **Step 1: 写使用文档**

创建 `README.md`：

```md
# koishi-plugin-chatluna-jmcomic

为 ChatLuna 提供 JMComic 搜索、详情、整本下载 PDF/ZIP 的 Koishi 插件。

## 功能

- `jmcomic_search`：搜索本子。
- `jmcomic_info`：查询本子信息。
- `jmcomic_download`：下载整本并导出为 PDF 或 ZIP。
- `jmcomic_task_status`：查询下载任务状态。

## 说明

- 插件是纯 Koishi 实现，不需要额外部署 Python 后端。
- ZIP 支持可选密码。
- PDF 第一版不支持密码；如果需要密码保护，请选择 ZIP。
- 默认一次只处理一个下载任务，避免占用过多机器人资源。

## 配置建议

- 大文件发送失败时，把 `fileMethod` 改成 `file`。
- 机器人所在服务器磁盘较小，保持 `cache=false`。
- 下载较慢时，不要盲目提高并发，先确认网络和平台文件大小限制。
```

- [ ] **Step 2: 给 package 增加 homepage 和 repository 空间**

修改 `package.json`，在 `license` 后添加：

```json
  "repository": {
    "type": "git",
    "url": ""
  },
```

如果当前没有远程仓库，`url` 保持空字符串。发布前再填写真实地址。

- [ ] **Step 3: 运行全量验证**

Run:

```bash
npm run typecheck
npm test
npm run build
git status --short
```

Expected:

```text
typecheck 通过
测试通过
build 通过
git status 只显示 README.md 和 package.json 修改
```

- [ ] **Step 4: 提交文档**

```bash
git add README.md package.json
git commit -m "文档：添加插件使用说明"
```

---

## 自检清单

- 设计要求“纯 Koishi，不部署后端”：Task 1 到 Task 9 全部在插件内完成。
- 设计要求“ChatLuna 工具”：Task 8 注册 4 个工具。
- 设计要求“搜索 / 详情 / 整本下载”：Task 4 实现 JM 客户端，Task 7 实现下载编排，Task 8 暴露工具。
- 设计要求“PDF / ZIP”：Task 5 实现两种导出。
- 设计要求“ZIP 支持密码，PDF 不承诺密码”：Task 5 ZIP 支持密码，Task 8 对 PDF 密码返回参数错误。
- 设计要求“队列”：Task 6 实现队列，Task 8 下载工具只入队。
- 设计要求“错误明确”：Task 2 定义错误类型，Task 7 和 Task 8 处理用户输入错误。
- 设计要求“验证”：Task 1、2、3、5、6、8、9 都包含命令和预期结果。
