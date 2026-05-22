// 配置 Schema 展示测试。
// 确保 Koishi 前端能看到每个配置项和枚举选项的中文说明。

import { describe, expect, it } from 'vitest'
import { vi } from 'vitest'

vi.mock('koishi', async () => {
  const mod = await vi.importActual<object>('schemastery')
  return { Schema: 'default' in mod ? mod.default : mod }
})

vi.mock('../src/chatluna/tools', () => ({
  registerChatLunaTools: vi.fn(),
  sendDownloadResult: vi.fn()
}))

import { defaultConfig } from '../src/config'
import { Config } from '../src/index'

interface SchemaNode {
  type: string
  meta?: Record<string, unknown>
  value?: unknown
  list?: number[]
  dict?: Record<string, number>
}

interface SchemaJson {
  uid: number
  refs: Record<string, SchemaNode>
}

function toSchemaJson(): SchemaJson {
  return JSON.parse(JSON.stringify(Config)) as SchemaJson
}

function getField(schema: SchemaJson, key: string): SchemaNode {
  const root = schema.refs[String(schema.uid)]
  const id = root.dict?.[key]
  if (id === undefined) throw new Error(`missing schema field: ${key}`)
  return schema.refs[String(id)]
}

function getOption(schema: SchemaJson, field: SchemaNode, value: string): SchemaNode {
  const id = field.list?.find((item) => schema.refs[String(item)]?.value === value)
  if (id === undefined) throw new Error(`missing schema option: ${value}`)
  return schema.refs[String(id)]
}

describe('Config schema', () => {
  it('默认保留缓存并配置文件过期时间', () => {
    expect(defaultConfig.cache).toBe(true)
    expect(defaultConfig.fileExpireHours).toBe(24)
  })

  it('provides Chinese descriptions for every frontend option', () => {
    const schema = toSchemaJson()
    const descriptions: Record<string, string> = {
      enableTools: '是否向 ChatLuna 注册 JMComic 搜索、详情和下载工具。',
      defaultFormat: '没有在工具调用中指定格式时使用的默认导出格式。',
      fileMethod: '发送下载结果时使用的文件传输方式；URL 模式会生成 HTTP(S) 下载链接返回给 AI。',
      publicBaseUrl: 'HTTP(S) 文件链接的公开基础地址，留空时使用 Koishi server.selfUrl。',
      password: 'ZIP 默认密码；留空则不加密，PDF 不支持密码。',
      fileName: '导出文件名模板，可使用 {{name}} 和 {{id}}。',
      retryCount: 'JMComic API 和图片下载失败时的重试次数。',
      concurrentDownloadLimit: '单个下载任务内同时下载图片的最大数量。',
      concurrentDecodeLimit: '单个下载任务内同时解密图片的最大数量。',
      concurrentTaskLimit: '同时处理的整本下载任务数量。',
      zipLevel: 'ZIP 压缩等级，0 最快但体积较大，9 最慢但体积较小。',
      cache: '是否保留下载过程中的原图、解密图和导出文件缓存；缓存会按文件过期时间自动清理。',
      fileExpireHours: '下载文件和缓存的保留小时数，超过后会自动清理。',
      debug: '是否输出更多调试日志。'
    }

    for (const [key, description] of Object.entries(descriptions)) {
      expect(getField(schema, key).meta?.description).toBe(description)
    }

    const defaultFormat = getField(schema, 'defaultFormat')
    expect(getOption(schema, defaultFormat, 'pdf').meta?.description).toBe('PDF 文件')
    expect(getOption(schema, defaultFormat, 'zip').meta?.description).toBe('ZIP 压缩包')

    const fileMethod = getField(schema, 'fileMethod')
    expect(getOption(schema, fileMethod, 'buffer').meta?.description).toBe('通过消息缓冲发送文件；不需要共享 Koishi 数据目录。')
    expect(getOption(schema, fileMethod, 'file').meta?.description).toBe('通过本地文件路径发送文件；Docker 部署时需把 Koishi 数据目录以相同路径映射到 OneBot/NapCat。')
    expect(getOption(schema, fileMethod, 'url').meta?.description).toBe('生成 HTTP(S) 文件链接并返回给 AI，不主动发送文件。')
  })
})
