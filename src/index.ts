// Koishi 插件入口。
// 第一阶段只暴露配置骨架，后续任务逐步接入 JM 客户端和 ChatLuna 工具。

import { Context, Schema } from 'koishi'
import { Config as PluginConfig, defaultConfig } from './config'

export const name = 'chatluna-jmcomic'

export const inject = {
  required: ['http'],
  optional: ['chatluna']
}

export const Config: Schema<PluginConfig> = Schema.object({
  enableTools: Schema.boolean().default(defaultConfig.enableTools),
  defaultFormat: Schema.union(['pdf', 'zip'] as const).default(defaultConfig.defaultFormat),
  fileMethod: Schema.union(['buffer', 'file'] as const).default(defaultConfig.fileMethod),
  password: Schema.string(),
  fileName: Schema.string().default(defaultConfig.fileName),
  retryCount: Schema.number().min(1).max(10).default(defaultConfig.retryCount),
  concurrentDownloadLimit: Schema.number().min(1).max(20).default(defaultConfig.concurrentDownloadLimit),
  concurrentDecodeLimit: Schema.number().min(1).max(20).default(defaultConfig.concurrentDecodeLimit),
  concurrentTaskLimit: Schema.number().min(1).max(5).default(defaultConfig.concurrentTaskLimit),
  zipLevel: Schema.number().min(0).max(9).default(defaultConfig.zipLevel),
  cache: Schema.boolean().default(defaultConfig.cache),
  debug: Schema.boolean().default(defaultConfig.debug)
})

export function apply(ctx: Context, config: PluginConfig) {
  const logger = ctx.logger(name)

  if (config.debug) {
    logger.info('chatluna-jmcomic loaded')
  }
}
