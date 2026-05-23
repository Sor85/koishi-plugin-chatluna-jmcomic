// 整本下载编排测试。
// 使用 fake JM 客户端和本地小图片验证下载、导出与清理流程。

import { access, mkdir, readFile, readdir, rm, stat, statfs, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Logger } from 'koishi'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, type Config } from '../../src/config'
import { ArtifactError, InvalidInputError } from '../../src/errors'
import type { JmClient } from '../../src/jm/client'
import type { JmAlbumEntity, JmPhotoEntity } from '../../src/jm/types'
import { AlbumDownloader } from '../../src/task/downloader'

const root = join(process.cwd(), '.tmp-downloader-test')

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function createImageBuffer() {
  return sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer()
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
}

function createPhoto(id: string, images: string[]): JmPhotoEntity {
  return {
    id,
    name: `章节 ${id}`,
    images,
    imageNames: images.map((image) => image.split('.')[0]),
    getSplitNumbers: vi.fn(() => images.map(() => 0))
  }
}

function createAlbum(photos: JmPhotoEntity[]): JmAlbumEntity {
  return {
    id: '123',
    name: '测试本子',
    description: '',
    publishedAt: '',
    authors: [],
    tags: [],
    actors: [],
    likes: '0',
    totalViews: '0',
    series: [],
    photos
  }
}

function createClient(album: JmAlbumEntity, data: ArrayBuffer) {
  return {
    getAlbumById: vi.fn(async () => album),
    requestScrambleId: vi.fn(async () => 0),
    downloadImage: vi.fn(async () => data)
  }
}

function createDownloader(client: ReturnType<typeof createClient>, config?: Partial<Config>) {
  return new AlbumDownloader(
    root,
    client as unknown as JmClient,
    { ...defaultConfig, fileName: '{{name}}-{{id}}', zipLevel: 0, ...config },
    { info: vi.fn() } as unknown as Logger
  )
}

describe('AlbumDownloader', () => {
  it('rejects non-numeric album id', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['1.png'])]), data)
    const downloader = createDownloader(client)

    await expect(downloader.download({ albumId: 'abc', format: 'pdf' }))
      .rejects.toThrow(InvalidInputError)
    await expect(downloader.download({ albumId: 'abc', format: 'pdf' }))
      .rejects.toThrow('albumId 必须是数字')
  })

  it('creates a non-empty password pdf', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['1.png'])]), data)
    const downloader = createDownloader(client)

    const result = await downloader.download({ albumId: '123', format: 'pdf', password: 'secret' })

    expect(result.fileName).toBe('测试本子-123.pdf')
    expect(result.extension).toBe('pdf')
    expect((await stat(result.filePath)).size).toBeGreaterThan(0)
    expect((await readFile(result.filePath)).toString('latin1')).toContain('/Encrypt')
  })

  it('downloads a single chapter and creates a non-empty pdf', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const photo = createPhoto('123', ['2.png', '1.png'])
    const album = createAlbum([photo])
    const client = createClient(album, data)
    const downloader = createDownloader(client)

    const result = await downloader.download({ albumId: '123', format: 'pdf' })

    expect(result.fileName).toBe('测试本子-123.pdf')
    expect(result.extension).toBe('pdf')
    expect((await stat(result.filePath)).size).toBeGreaterThan(0)
    expect(client.getAlbumById).toHaveBeenCalledWith('123')
    expect(client.requestScrambleId).toHaveBeenCalledWith('123')
    expect(client.downloadImage).toHaveBeenCalledTimes(2)
    expect(client.downloadImage).toHaveBeenCalledWith('123', '2.png')
    expect(client.downloadImage).toHaveBeenCalledWith('123', '1.png')
  })

  it('creates a non-empty password zip', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['1.png'])]), data)
    const downloader = createDownloader(client)

    const result = await downloader.download({ albumId: '123', format: 'zip', password: 'secret' })

    expect(result.fileName).toBe('测试本子-123.zip')
    expect(result.extension).toBe('zip')
    expect((await stat(result.filePath)).size).toBeGreaterThan(0)
    expect(client.downloadImage).toHaveBeenCalledWith('123', '1.png')
  })

  it('rejects album without photos', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([]), data)
    const downloader = createDownloader(client)

    await expect(downloader.download({ albumId: '123', format: 'pdf' }))
      .rejects.toThrow(ArtifactError)
  })

  it('rejects photo without images', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', [])]), data)
    const downloader = createDownloader(client)

    await expect(downloader.download({ albumId: '123', format: 'zip' }))
      .rejects.toThrow(ArtifactError)
  })

  it('removes stale decoded files before downloading again', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['current.png'])]), data)
    const downloader = createDownloader(client)
    const decodedDir = join(root, 'album', '123', 'decoded')
    await mkdir(decodedDir, { recursive: true })
    await writeFile(join(decodedDir, 'old.png'), await createImageBuffer())

    await downloader.download({ albumId: '123', format: 'zip' })

    expect((await readdir(decodedDir)).sort()).toEqual(['current.png'])
  })

  it('reuses existing non-empty images and removes stale decoded files', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['current.png'])]), data)
    const downloader = createDownloader(client)
    const originDir = join(root, 'album', '123', 'origin')
    const decodedDir = join(root, 'album', '123', 'decoded')
    await mkdir(originDir, { recursive: true })
    await mkdir(decodedDir, { recursive: true })
    await writeFile(join(originDir, 'current.png'), await createImageBuffer())
    await writeFile(join(decodedDir, 'old.png'), await createImageBuffer())

    await downloader.download({ albumId: '123', format: 'zip' })

    expect(client.downloadImage).not.toHaveBeenCalled()
    expect((await readdir(decodedDir)).sort()).toEqual(['current.png'])
  })

  it('rejects download when free disk space is below configured minimum', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['1.png'])]), data)
    const { bavail, bsize } = await statfs(process.cwd())
    const minimumFreeDiskMb = Math.floor((Number(bavail) * Number(bsize)) / 1024 / 1024) + 1
    const downloader = createDownloader(client, { minimumFreeDiskMb })

    await expect(downloader.download({ albumId: '123', format: 'zip' }))
      .rejects.toThrow('可用磁盘空间不足')
    expect(client.getAlbumById).not.toHaveBeenCalled()
  })

  it('rejects download when album pages exceed the configured limit', async () => {
    const images = Array.from({ length: 301 }, (_, index) => `${String(index + 1).padStart(5, '0')}.png`)
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', images)]), data)
    const downloader = createDownloader(client, { maxDownloadPages: 300 })

    await expect(downloader.download({ albumId: '123', format: 'pdf' }))
      .rejects.toThrow('本子页数过多')
    expect(client.getAlbumById).toHaveBeenCalledWith('123')
    expect(client.requestScrambleId).not.toHaveBeenCalled()
    expect(client.downloadImage).not.toHaveBeenCalled()
  })

  it('keeps decoded image paths in album image order', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const album = createAlbum([
      createPhoto('101', ['2.png', '1.png']),
      createPhoto('102', ['b.png', 'a.png'])
    ])
    const client = createClient(album, data)
    const downloader = createDownloader(client)
    const albumDir = join(root, 'album', '123')
    await mkdir(join(albumDir, 'decoded', '101'), { recursive: true })
    await mkdir(join(albumDir, 'decoded', '102'), { recursive: true })
    await writeFile(join(albumDir, 'decoded', '101', '1.png'), '1')
    await writeFile(join(albumDir, 'decoded', '101', '2.png'), '2')
    await writeFile(join(albumDir, 'decoded', '102', 'a.png'), 'a')
    await writeFile(join(albumDir, 'decoded', '102', 'b.png'), 'b')

    const listDecodedImages = (
      downloader as unknown as {
        listDecodedImages(album: JmAlbumEntity, albumDir: string): Promise<string[]>
      }
    ).listDecodedImages.bind(downloader)

    const paths = await listDecodedImages(album, albumDir)

    expect(paths.map((path) => basename(path))).toEqual(['2.png', '1.png', 'b.png', 'a.png'])
  })

  it('removes album directory when cache is disabled', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['1.png'])]), data)
    const downloader = createDownloader(client, { cache: false })
    const albumDir = join(root, 'album', '123')
    await mkdir(albumDir, { recursive: true })
    await writeFile(join(albumDir, 'keep.txt'), 'cache')

    await downloader.cleanup('123')

    await expect(access(albumDir)).rejects.toThrow()
  })

  it('keeps album directory when cache is enabled', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['1.png'])]), data)
    const downloader = createDownloader(client, { cache: true })
    const albumDir = join(root, 'album', '123')
    await mkdir(albumDir, { recursive: true })
    await writeFile(join(albumDir, 'keep.txt'), 'cache')

    await downloader.cleanup('123')

    await expect(access(albumDir)).resolves.toBeUndefined()
  })

  it('removes expired album directories and keeps fresh cache', async () => {
    const data = toArrayBuffer(await createImageBuffer())
    const client = createClient(createAlbum([createPhoto('123', ['1.png'])]), data)
    const downloader = createDownloader(client, { fileExpireHours: 1 })
    const oldAlbumDir = join(root, 'album', 'old')
    const freshAlbumDir = join(root, 'album', 'fresh')
    const now = new Date('2026-05-21T00:00:00.000Z')
    const oldTime = new Date(now.getTime() - 2 * 60 * 60 * 1000)
    const freshTime = new Date(now.getTime() - 30 * 60 * 1000)

    await mkdir(oldAlbumDir, { recursive: true })
    await mkdir(freshAlbumDir, { recursive: true })
    await writeFile(join(oldAlbumDir, 'old.txt'), 'old')
    await writeFile(join(freshAlbumDir, 'fresh.txt'), 'fresh')
    await utimes(oldAlbumDir, oldTime, oldTime)
    await utimes(freshAlbumDir, freshTime, freshTime)

    await downloader.cleanupExpired(now)

    await expect(access(oldAlbumDir)).rejects.toThrow()
    await expect(access(freshAlbumDir)).resolves.toBeUndefined()
  })
})
