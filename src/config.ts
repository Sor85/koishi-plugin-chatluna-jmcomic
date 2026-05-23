// 插件配置定义。
// 这里集中维护默认值，入口文件只负责装配 Koishi Schema。

export type OutputFormat = 'pdf' | 'zip'
export type FileMethod = 'buffer' | 'file' | 'url'
export type ToolConfigKey = 'searchTool' | 'browseTool' | 'infoTool' | 'downloadTool' | 'taskStatusTool'

export interface ToolConfig {
  enabled: boolean
  toolName: string
  description: string
}

export interface Config {
  defaultFormat: OutputFormat
  fileMethod: FileMethod
  publicBaseUrl?: string
  password?: string
  fileName: string
  allowAIChangeFormat: boolean
  retryCount: number
  minimumFreeDiskMb: number
  maxDownloadPages: number
  concurrentDownloadLimit: number
  concurrentDecodeLimit: number
  concurrentTaskLimit: number
  zipLevel: number
  cache: boolean
  fileExpireHours: number
  returnPasswordToAI: boolean
  debug: boolean
  searchTool: ToolConfig
  browseTool: ToolConfig
  infoTool: ToolConfig
  downloadTool: ToolConfig
  taskStatusTool: ToolConfig
}

export const defaultConfig: Config = {
  defaultFormat: 'pdf',
  fileMethod: 'buffer',
  fileName: '{{name}} ({{id}})',
  allowAIChangeFormat: true,
  retryCount: 5,
  minimumFreeDiskMb: 3000,
  maxDownloadPages: 300,
  concurrentDownloadLimit: 8,
  concurrentDecodeLimit: 4,
  concurrentTaskLimit: 1,
  zipLevel: 6,
  cache: true,
  fileExpireHours: 24,
  returnPasswordToAI: true,
  debug: false,
  searchTool: {
    enabled: true,
    toolName: 'jmcomic_search',
    description: '搜索 JMComic 本子，返回 ID、标题、作者、分类和简介。'
  },
  browseTool: {
    enabled: true,
    toolName: 'jmcomic_browse',
    description: '按分类、时间范围和排序方式浏览 JMComic 本子。'
  },
  infoTool: {
    enabled: true,
    toolName: 'jmcomic_info',
    description: '根据 JMComic 本子 ID 查询详情。'
  },
  downloadTool: {
    enabled: true,
    toolName: 'jmcomic_download',
    description: '将一个或多个 JMComic 本子下载为 PDF 或 ZIP，任务完成后按配置发送文件或生成链接。'
  },
  taskStatusTool: {
    enabled: true,
    toolName: 'jmcomic_task_status',
    description: '根据任务 ID 查询 JMComic 下载任务状态。'
  }
}
