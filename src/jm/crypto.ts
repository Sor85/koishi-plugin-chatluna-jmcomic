// JM 移动端加密工具。
// token 用于请求头，AES 解密用于解析 API 返回的 base64 data。

import { createDecipheriv, createHash } from 'node:crypto'
import type { Encoding } from 'node:crypto'
import { JM_APP_DATA_SECRET, JM_APP_TOKEN_SECRET, JM_APP_VERSION } from './constants'

// 计算字符串的 MD5 十六进制摘要。
export function md5Hex(input: string, inputEncoding: Encoding = 'utf-8') {
  return createHash('md5').update(input, inputEncoding).digest('hex')
}

// 生成 JM 移动端 API 请求所需的 token 头。
export function createTokenHeaders(timestamp: number, secret = JM_APP_TOKEN_SECRET) {
  return {
    token: md5Hex(`${timestamp}${secret}`),
    tokenparam: `${timestamp},${JM_APP_VERSION}`
  }
}

// 解密 JM API 返回的 base64 AES JSON 数据。
export function decodeEncryptedJson<T>(base64: string, timestamp: number | string, secret = JM_APP_DATA_SECRET): T {
  const key = Buffer.from(md5Hex(`${timestamp}${secret}`))
  const decipher = createDecipheriv('aes-256-ecb', key, null)
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(base64, 'base64')),
    decipher.final()
  ])

  return JSON.parse(decrypted.toString('utf-8')) as T
}
