// 插件配置定义。
// 这里集中维护默认值，入口文件只负责装配 Koishi Schema。

export type OutputFormat = 'pdf' | 'zip'
export type FileMethod = 'buffer' | 'file' | 'url'

export interface Config {
  enableTools: boolean
  defaultFormat: OutputFormat
  fileMethod: FileMethod
  publicBaseUrl?: string
  password?: string
  fileName: string
  retryCount: number
  concurrentDownloadLimit: number
  concurrentDecodeLimit: number
  concurrentTaskLimit: number
  zipLevel: number
  cache: boolean
  fileExpireHours: number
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
  cache: true,
  fileExpireHours: 24,
  debug: false
}
