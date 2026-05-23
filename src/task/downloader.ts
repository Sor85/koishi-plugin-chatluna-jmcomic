// 整本下载编排服务。
// 它把 JM 客户端、图片解密、PDF/ZIP 导出和缓存清理串成一个任务。

import { mkdir, readdir, readFile, stat, statfs, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Logger } from 'koishi'
import { createPdfFromImages } from '../artifact/pdf'
import { createZipFromDirectory, type ZipSource } from '../artifact/zip'
import type { Config, OutputFormat } from '../config'
import { ArtifactError, InvalidInputError } from '../errors'
import type { JmClient } from '../jm/client'
import { decodeImage } from '../jm/decode'
import type { JmAlbumEntity, JmPhotoEntity } from '../jm/types'
import { formatOutputName, removeDirIfExists, sanitizeFileName } from '../utils/file'
import { limitAll } from '../utils/limit'

// 下载整本时需要的用户输入。
export interface DownloadAlbumInput {
  albumId: string
  format: OutputFormat
  password?: string
}

// 下载整本完成后的文件结果。
export interface DownloadAlbumResult {
  albumId: string
  title: string
  filePath: string
  fileName: string
  extension: 'pdf' | 'zip'
  fileUrl?: string
}

// 整本下载编排器，负责下载图片、解密图片并生成目标文件。
export class AlbumDownloader {
  constructor(
    private root: string,
    private client: JmClient,
    private config: Config,
    private logger: Logger
  ) {}

  // 下载整本并导出为 PDF 或 ZIP 文件。
  async download(input: DownloadAlbumInput): Promise<DownloadAlbumResult> {
    if (!/^\d+$/.test(input.albumId)) {
      throw new InvalidInputError('albumId 必须是数字')
    }
    await this.ensureFreeDiskSpace()
    const album = await this.client.getAlbumById(input.albumId)
    this.validateAlbum(album)
    this.validatePageLimit(album)

    const albumDir = join(this.root, 'album', album.id)
    const outputDir = join(albumDir, 'output')
    await mkdir(outputDir, { recursive: true })

    await this.downloadAndDecodeAlbum(album, albumDir)

    const outputBaseName = formatOutputName(this.config.fileName, album.name, album.id)
    const filePath = input.format === 'pdf'
      ? await this.buildPdf(album, albumDir, outputDir, outputBaseName, input.password)
      : await this.buildZip(album, albumDir, outputDir, outputBaseName, input.password)
    const now = new Date()
    await utimes(albumDir, now, now)

    return {
      albumId: album.id,
      title: album.name,
      filePath,
      fileName: `${outputBaseName}.${input.format}`,
      extension: input.format
    }
  }

  // 按配置清理整本下载缓存目录。
  async cleanup(albumId: string): Promise<void> {
    if (!this.config.cache) {
      await removeDirIfExists(join(this.root, 'album', albumId))
    }
  }

  // 清理超过保留时间的下载缓存目录。
  async cleanupExpired(now = new Date()): Promise<void> {
    const albumRoot = join(this.root, 'album')
    let entries: string[]
    try {
      entries = await readdir(albumRoot)
    } catch {
      return
    }

    const expiresBefore = now.getTime() - this.config.fileExpireHours * 60 * 60 * 1000
    for (const entry of entries) {
      const albumDir = join(albumRoot, entry)
      const stats = await stat(albumDir)
      if (stats.isDirectory() && stats.mtime.getTime() <= expiresBefore) {
        await removeDirIfExists(albumDir)
      }
    }
  }

  private async downloadAndDecodeAlbum(album: JmAlbumEntity, albumDir: string): Promise<void> {
    for (const photo of album.photos) {
      await this.downloadAndDecodePhoto(photo, albumDir, album.photos.length > 1)
    }
  }

  private validateAlbum(album: JmAlbumEntity): void {
    if (album.photos.length === 0) {
      throw new ArtifactError(`本子无图片：${album.id}`)
    }

    for (const photo of album.photos) {
      if (photo.images.length === 0) {
        throw new ArtifactError(`章节无图片：${photo.id}`)
      }
    }
  }

  private validatePageLimit(album: JmAlbumEntity): void {
    const pageCount = album.photos.reduce((total, photo) => total + photo.images.length, 0)
    if (pageCount > this.config.maxDownloadPages) {
      throw new ArtifactError(`本子页数过多：${pageCount} 页，最多允许 ${this.config.maxDownloadPages} 页`)
    }
  }

  private async downloadAndDecodePhoto(photo: JmPhotoEntity, albumDir: string, nested: boolean): Promise<void> {
    const originDir = nested ? join(albumDir, 'origin', photo.id) : join(albumDir, 'origin')
    const decodedDir = nested ? join(albumDir, 'decoded', photo.id) : join(albumDir, 'decoded')
    await removeDirIfExists(decodedDir)
    await mkdir(originDir, { recursive: true })
    await mkdir(decodedDir, { recursive: true })

    const scrambleId = await this.client.requestScrambleId(photo.id)
    const splitNumbers = photo.getSplitNumbers(scrambleId)

    await limitAll(
      photo.images.map((image) => async () => {
        const originPath = join(originDir, sanitizeFileName(image))
        if (await isNonEmptyFile(originPath)) return

        const data = Buffer.from(await this.client.downloadImage(photo.id, image))
        if (data.byteLength === 0) {
          throw new ArtifactError(`图片为空：${photo.id}/${image}`)
        }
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

    if (this.config.debug) {
      this.logger.info(`章节 ${photo.id} 下载解密完成`)
    }
  }

  private async buildPdf(
    album: JmAlbumEntity,
    albumDir: string,
    outputDir: string,
    outputBaseName: string,
    password?: string
  ): Promise<string> {
    const imagePaths = await this.listDecodedImages(album, albumDir)
    const outputPath = join(outputDir, `${outputBaseName}.pdf`)
    await createPdfFromImages(imagePaths, outputPath, password)
    return outputPath
  }

  private async ensureFreeDiskSpace(): Promise<void> {
    if (this.config.minimumFreeDiskMb <= 0) return

    await mkdir(this.root, { recursive: true })
    const stats = await statfs(this.root)
    const freeMb = (Number(stats.bavail) * Number(stats.bsize)) / 1024 / 1024
    if (freeMb < this.config.minimumFreeDiskMb) {
      throw new ArtifactError(`可用磁盘空间不足：当前约 ${Math.floor(freeMb)} MB，至少需要 ${this.config.minimumFreeDiskMb} MB`)
    }
  }

  private async buildZip(
    album: JmAlbumEntity,
    albumDir: string,
    outputDir: string,
    outputBaseName: string,
    password?: string
  ): Promise<string> {
    const decodedRoot = join(albumDir, 'decoded')
    const outputPath = join(outputDir, `${outputBaseName}.zip`)
    const sources: ZipSource[] = album.photos.length > 1
      ? album.photos.map((photo, index) => ({
          directory: join(decodedRoot, photo.id),
          destpath: `第${index + 1}章`
        }))
      : [{ directory: decodedRoot, destpath: false }]

    await createZipFromDirectory(sources, outputPath, password, this.config.zipLevel)
    return outputPath
  }

  private async listDecodedImages(album: JmAlbumEntity, albumDir: string): Promise<string[]> {
    const decodedRoot = join(albumDir, 'decoded')
    const nested = album.photos.length > 1

    const paths: string[] = []
    for (const photo of album.photos) {
      const dir = nested ? join(decodedRoot, photo.id) : decodedRoot
      paths.push(...photo.images.map((image) => join(dir, sanitizeFileName(image))))
    }

    return paths
  }
}

async function isNonEmptyFile(path: string): Promise<boolean> {
  try {
    const stats = await stat(path)
    return stats.isFile() && stats.size > 0
  } catch {
    return false
  }
}
