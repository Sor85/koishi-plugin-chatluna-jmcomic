// ChatLuna 子路径类型声明。
// 当前 tsconfig 使用 Node 解析，这里只补本任务需要的工具注册接口。

declare module 'koishi-plugin-chatluna/llm-core/platform/types' {
  import type { ToolRunnableConfig } from '@langchain/core/tools'
  import type { Session } from 'koishi'

  export interface ChatLunaTool {
    createTool: (params: unknown) => unknown
    selector: (history: unknown[]) => boolean
    authorization?: (session: Session) => boolean
    description?: string
    name?: string
    id?: string
    meta?: unknown
  }

  export type ChatLunaToolRunnable = ToolRunnableConfig & {
    configurable?: {
      session?: Session
      [key: string]: unknown
    }
  }
}

declare module 'koishi-plugin-chatluna/services/chat' {
  import type { ChatLunaTool } from 'koishi-plugin-chatluna/llm-core/platform/types'

  export interface ChatLunaService {
    platform: {
      registerTool(name: string, tool: ChatLunaTool): () => void
    }
  }
}
