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
  inner?: number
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
  const id = findFieldId(schema, key)
  if (id === undefined) throw new Error(`missing schema field: ${key}`)
  return schema.refs[String(id)]
}

function hasField(schema: SchemaJson, key: string): boolean {
  return findFieldId(schema, key) !== undefined
}

function getRootGroups(schema: SchemaJson): SchemaNode[] {
  const root = schema.refs[String(schema.uid)]
  if (root.type === 'intersect') {
    return (root.list ?? []).map((id) => schema.refs[String(id)])
  }

  return [root]
}

function findFieldId(schema: SchemaJson, key: string): number | undefined {
  for (const group of getRootGroups(schema)) {
    const id = group.dict?.[key]
    if (id !== undefined) return id
  }
}

function getGroup(schema: SchemaJson, description: string): SchemaNode {
  const group = getRootGroups(schema).find((item) => item.meta?.description === description)
  if (!group) throw new Error(`missing schema group: ${description}`)
  return group
}

function getOption(schema: SchemaJson, field: SchemaNode, value: string): SchemaNode {
  const source = field.inner == null ? field : schema.refs[String(field.inner)]
  const id = source.list?.find((item) => schema.refs[String(item)]?.value === value)
  if (id === undefined) throw new Error(`missing schema option: ${value}`)
  return schema.refs[String(id)]
}

function getNestedField(schema: SchemaJson, parentKey: string, key: string): SchemaNode {
  const parent = getField(schema, parentKey)
  const id = parent.dict?.[key]
  if (id === undefined) throw new Error(`missing schema field: ${parentKey}.${key}`)
  return schema.refs[String(id)]
}

describe('Config schema', () => {
  it('默认保留缓存并配置文件过期时间', () => {
    expect(defaultConfig.cache).toBe(true)
    expect(defaultConfig.fileExpireHours).toBe(24)
    expect(defaultConfig.maxDownloadPages).toBe(300)
    expect(defaultConfig.minimumFreeDiskMb).toBe(3000)
    expect(defaultConfig.allowAIChangeFormat).toBe(true)
  })

  it('provides Chinese descriptions for every frontend option', () => {
    const schema = toSchemaJson()
    const descriptions: Record<string, string> = {
      defaultFormat: '默认导出格式',
      fileMethod: '发送下载结果时使用的文件传输方式；选择“通过本地文件路径发送文件”时，如果 Koishi 运行在 Docker 环境中，需要将 Koishi 的数据目录以相同路径挂载到 OneBot 容器中，确保 OneBot 能够访问到对应文件',
      publicBaseUrl: 'HTTP(S) 文件链接的公开基础地址，留空时使用 Koishi server.selfUrl',
      password: 'PDF 和 ZIP 默认密码；留空则不加密',
      fileName: '导出文件名模板，可使用 {{name}} 和 {{id}}',
      retryCount: 'JMComic API 和图片下载失败时的重试次数',
      minimumFreeDiskMb: '下载目录所在磁盘最少的可用空间(MB) ， 0 为关闭',
      maxDownloadPages: '单个本子允许下载的最大页数',
      allowAIChangeFormat: '是否允许模型自行更改默认导出格式',
      concurrentDownloadLimit: '单个下载任务内同时下载图片的最大数量',
      concurrentDecodeLimit: '单个下载任务内同时解密图片的最大数量',
      concurrentTaskLimit: '同时处理的整本下载任务数量',
      zipLevel: 'ZIP 压缩等级，0 最快但体积较大，9 最慢但体积较小',
      cache: '是否保留下载过程中的原图、解密图和导出文件缓存',
      fileExpireHours: '下载文件和缓存的保留小时数',
      debug: '是否输出更多调试日志',
      enabledTools: '选择要注册到 ChatLuna 的工具，工具名称和描述通常无需修改，可在下方高级设置中调整',
      searchTool: 'JMComic 搜索工具',
      browseTool: 'JMComic 分类浏览工具',
      infoTool: 'JMComic 查询工具',
      downloadTool: 'JMComic 下载工具'
    }

    for (const [key, description] of Object.entries(descriptions)) {
      expect(getField(schema, key).meta?.description).toBe(description)
    }

    const defaultFormat = getField(schema, 'defaultFormat')
    expect(getOption(schema, defaultFormat, 'pdf').meta?.description).toBe('PDF 文件')
    expect(getOption(schema, defaultFormat, 'zip').meta?.description).toBe('ZIP 压缩包')

    const fileMethod = getField(schema, 'fileMethod')
    expect(getOption(schema, fileMethod, 'buffer').meta?.description).toBe('通过消息缓冲发送文件')
    expect(getOption(schema, fileMethod, 'file').meta?.description).toBe('通过本地文件路径发送文件')
    expect(getOption(schema, fileMethod, 'url').meta?.description).toBe('生成 HTTP(S) 文件链接并返回给模型')

    const enabledTools = getField(schema, 'enabledTools')
    expect(getOption(schema, enabledTools, 'searchTool').meta?.description).toBe('JMComic 搜索')
    expect(getOption(schema, enabledTools, 'browseTool').meta?.description).toBe('JMComic 分类浏览')
    expect(getOption(schema, enabledTools, 'infoTool').meta?.description).toBe('JMComic 查询')
    expect(getOption(schema, enabledTools, 'downloadTool').meta?.description).toBe('JMComic 下载')
  })

  it('does not expose the old global tool switch', () => {
    expect(hasField(toSchemaJson(), 'enableTools')).toBe(false)
  })

  it('groups frontend options into four sections', () => {
    const schema = toSchemaJson()
    const groups = getRootGroups(schema)

    expect(groups.map((group) => group.meta?.description)).toEqual([
      '工具设置',
      '高级设置',
      '下载与导出',
      '发送与缓存',
      '性能与调试'
    ])
    expect(Object.keys(getGroup(schema, '工具设置').dict ?? {})).toEqual([
      'enabledTools'
    ])
    expect(Object.keys(getGroup(schema, '高级设置').dict ?? {})).toEqual([
      'searchTool',
      'browseTool',
      'infoTool',
      'downloadTool'
    ])
    expect(Object.keys(getGroup(schema, '下载与导出').dict ?? {})).toEqual([
      'defaultFormat',
      'fileName',
      'filterSensitiveFileName',
      'password',
      'allowAIChangeFormat',
      'zipLevel',
      'maxDownloadPages',
      'minimumFreeDiskMb',
      'retryCount'
    ])
    expect(Object.keys(getGroup(schema, '发送与缓存').dict ?? {})).toEqual([
      'fileMethod',
      'publicBaseUrl',
      'cache',
      'fileExpireHours'
    ])
    expect(Object.keys(getGroup(schema, '性能与调试').dict ?? {})).toEqual([
      'concurrentTaskLimit',
      'concurrentDownloadLimit',
      'concurrentDecodeLimit',
      'debug'
    ])
  })

  it('lists every ChatLuna tool as a collapsed advanced option', () => {
    const schema = toSchemaJson()
    const toolKeys = ['searchTool', 'browseTool', 'infoTool', 'downloadTool']

    expect(getField(schema, 'enabledTools').meta?.role).toBe('checkbox')
    for (const key of toolKeys) {
      const field = getField(schema, key)
      expect(field.meta?.collapse).toBe(true)
      expect(Object.keys(field.dict ?? {})).toEqual(['enabled', 'toolName', 'description'])
      expect(getNestedField(schema, key, 'enabled').meta?.hidden).toBe(true)
      expect(getNestedField(schema, key, 'toolName').meta?.description).toBe('工具名称')
      expect(getNestedField(schema, key, 'description').meta?.description).toBe('工具描述')
    }
  })
})
