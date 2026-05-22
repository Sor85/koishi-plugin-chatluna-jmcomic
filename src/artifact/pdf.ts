// PDF 导出器。
// 使用 pdfkit 和 sharp 生成 PDF，支持可选密码加密。

import { createWriteStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'

type PDFDocumentConstructor = new (options?: PDFKit.PDFDocumentOptions) => PDFKit.PDFDocument

// 将图片列表按顺序导出为单个 PDF 文件。
export async function createPdfFromImages(
  imagePaths: string[],
  outputPath: string,
  password?: string
): Promise<void> {
  const PDFDocument = await loadPdfDocument()
  const doc = new PDFDocument({
    autoFirstPage: false,
    margin: 0,
    ...(password ? { userPassword: password, ownerPassword: password } : {})
  })
  const output = createWriteStream(outputPath)
  const done = new Promise<void>((resolve, reject) => {
    output.on('finish', resolve)
    output.on('error', reject)
    doc.on('error', reject)
  })
  doc.pipe(output)

  for (const imagePath of imagePaths) {
    const { data, info } = await sharp(await readFile(imagePath))
      .png()
      .toBuffer({ resolveWithObject: true })
    doc.addPage({ size: [info.width, info.height], margin: 0 })
    doc.image(data, 0, 0, { width: info.width, height: info.height })
  }

  doc.end()
  await done
}

async function loadPdfDocument(): Promise<PDFDocumentConstructor> {
  const module = await import('pdfkit')
  return ((module as { default?: PDFDocumentConstructor }).default ?? module) as PDFDocumentConstructor
}
