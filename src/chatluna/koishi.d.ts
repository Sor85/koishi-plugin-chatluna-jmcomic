// Koishi ChatLuna 服务类型增强。
// 让入口文件能在当前 tsconfig 下识别 ctx.chatluna。

import type { ChatLunaService } from 'koishi-plugin-chatluna/services/chat'

declare module 'koishi' {
  interface Context {
    chatluna: ChatLunaService
  }
}
