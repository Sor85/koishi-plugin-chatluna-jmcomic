// HTTP 文件链接服务测试。
// 使用假的 Koishi server 捕获路由，验证 token 链接、文件响应和过期清理。

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context, Logger } from 'koishi'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, type Config } from '../src/config'
import { FileLinkService } from '../src/file-service'
import type { DownloadAlbumResult } from '../src/task/downloader'

let root: string | undefined

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
  root = undefined
})

function createConfig(overrides: Partial<Config> = {}): Config {
  return { ...defaultConfig, fileExpireHours: 1, ...overrides }
}

function createResult(filePath: string, overrides: Partial<DownloadAlbumResult> = {}): DownloadAlbumResult {
  return {
    albumId: '123',
    title: '标题',
    filePath,
    fileName: 'result.zip',
    extension: 'zip',
    ...overrides
  }
}

function createService(config: Config) {
  let handler!: (koaCtx: Record<string, any>) => Promise<void>
  const server = {
    config: { selfUrl: 'https://koishi.example/base/' },
    get: vi.fn((_path: string, callback: typeof handler) => {
      handler = callback
    })
  }
  const ctx = { server } as unknown as Context
  const service = new FileLinkService(ctx, config, { warn: vi.fn() } as unknown as Logger)

  service.register()

  return { handler, server, service }
}

describe('FileLinkService', () => {
  it('生成 token 链接并通过 HTTP 路由提供文件', async () => {
    root = await mkdtemp(join(tmpdir(), 'jmcomic-file-link-'))
    const filePath = join(root, 'result.zip')
    await writeFile(filePath, 'zip data')
    const { handler, server, service } = createService(createConfig())

    const url = service.create(createResult(filePath))
    const token = url.split('/').pop()
    const koaCtx = {
      params: { token },
      attachment: vi.fn()
    }

    await handler(koaCtx)

    expect(server.get).toHaveBeenCalledWith('/chatluna-jmcomic/files/:token', expect.any(Function))
    expect(url).toMatch(/^https:\/\/koishi\.example\/base\/chatluna-jmcomic\/files\/[-\w]+$/)
    expect(koaCtx.attachment).toHaveBeenCalledWith('result.zip')
    expect(koaCtx.type).toBe('application/zip')
    expect(koaCtx.body).toHaveProperty('pipe')
  })

  it('开启敏感词过滤时 HTTP 附件名也使用过滤后的文件名', async () => {
    root = await mkdtemp(join(tmpdir(), 'jmcomic-file-link-'))
    const filePath = join(root, 'result.zip')
    await writeFile(filePath, 'zip data')
    const { handler, service } = createService(createConfig({ filterSensitiveFileName: true }))

    const url = service.create(createResult(filePath, {
      fileName: 'NMDLHT_沉淪在肉棒下的大噴菇_530988.zip'
    }))
    const token = url.split('/').pop()
    const koaCtx = {
      params: { token },
      attachment: vi.fn()
    }

    await handler(koaCtx)

    expect(koaCtx.attachment).toHaveBeenCalledWith('NMDLHT_沉淪在**下的大噴菇_530988.zip')
  })

  it('过期清理后链接返回 404', async () => {
    root = await mkdtemp(join(tmpdir(), 'jmcomic-file-link-'))
    const filePath = join(root, 'result.zip')
    await writeFile(filePath, 'zip data')
    const { handler, service } = createService(createConfig({ publicBaseUrl: 'https://public.example' }))

    const url = service.create(createResult(filePath))
    const token = url.split('/').pop()
    service.pruneExpired(new Date(Date.now() + 2 * 60 * 60 * 1000))
    const koaCtx = { params: { token } }

    await handler(koaCtx)

    expect(url).toMatch(/^https:\/\/public\.example\/chatluna-jmcomic\/files\/[-\w]+$/)
    expect(koaCtx.status).toBe(404)
    expect(koaCtx.body).toBe('Not found')
  })
})
