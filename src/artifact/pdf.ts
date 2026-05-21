// PDF 导出器。
// 使用 pdf-lib 和 sharp 生成 PDF，避免引入额外原生 PDF 依赖。

import { readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

// 将图片列表按顺序导出为单个 PDF 文件。
export async function createPdfFromImages(imagePaths: string[], outputPath: string): Promise<void> {
  const { PDFDocument } = await import('pdf-lib')
  const doc = await PDFDocument.create()

  for (const imagePath of imagePaths) {
    const pngBuffer = await sharp(await readFile(imagePath)).png().toBuffer()
    const png = await doc.embedPng(pngBuffer)
    const page = doc.addPage([png.width, png.height])
    page.drawImage(png, { x: 0, y: 0, width: png.width, height: png.height })
  }

  await writeFile(outputPath, await doc.save())
}
