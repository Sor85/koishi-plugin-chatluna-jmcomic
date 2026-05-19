// ZIP 导出器。
// 支持普通 ZIP 和带密码 ZIP，密码能力只用于 ZIP 文件。

import fs from 'node:fs'
import { basename } from 'node:path'
import archiver from 'archiver'

const archiverZipEncrypted = require('archiver-zip-encrypted') as Function

// ZIP 输入目录描述。
export interface ZipSource {
  directory: string
  destpath: string | false
}

type ZipOptions = archiver.ArchiverOptions & {
  encryptionMethod?: 'aes256'
  password?: string
}

function registerEncryptedZip() {
  if (!archiver.isRegisteredFormat('zip-encrypted')) {
    archiver.registerFormat('zip-encrypted', archiverZipEncrypted)
  }
}

function createOptions(password: string | undefined, level: number): ZipOptions {
  const options: ZipOptions = { zlib: { level } }

  if (password) {
    options.encryptionMethod = 'aes256'
    options.password = password
  }

  return options
}

async function writeZip(
  outputPath: string,
  password: string | undefined,
  level: number,
  append: (archive: archiver.Archiver) => void
) {
  if (password) {
    registerEncryptedZip()
  }

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(outputPath)
    const archive = archiver.create(password ? 'zip-encrypted' : 'zip', createOptions(password, level))

    output.on('close', resolve)
    output.on('error', reject)
    archive.on('error', reject)
    archive.on('warning', reject)
    archive.pipe(output)

    append(archive)
    void archive.finalize()
  })
}

// 将一个或多个目录导出为 ZIP 文件，可选密码。
export async function createZipFromDirectory(
  sources: ZipSource[],
  outputPath: string,
  password: string | undefined,
  level: number
): Promise<void> {
  for (const source of sources) {
    const stat = await fs.promises.stat(source.directory)

    if (!stat.isDirectory()) {
      throw new Error(`ZIP source is not a directory: ${source.directory}`)
    }
  }

  await writeZip(outputPath, password, level, (archive) => {
    for (const source of sources) {
      archive.directory(source.directory, source.destpath)
    }
  })
}

// 将单个文件导出为 ZIP 文件，可选密码。
export async function createZipFromFile(
  inputPath: string,
  outputPath: string,
  password: string | undefined,
  level: number
): Promise<void> {
  await writeZip(outputPath, password, level, (archive) => {
    archive.file(inputPath, { name: basename(inputPath) })
  })
}
