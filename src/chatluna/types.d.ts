// ChatLuna 子路径类型桥接。
// 当前 tsconfig 使用 Node 解析，这里复用安装包已有类型而不重声明结构。

declare module 'koishi-plugin-chatluna/llm-core/platform/types' {
  export type ChatLunaTool = import('koishi-plugin-chatluna/lib/llm-core/platform/types').ChatLunaTool
  export type ChatLunaToolRunnable = import('koishi-plugin-chatluna/lib/llm-core/platform/types').ChatLunaToolRunnable
}

declare module 'koishi-plugin-chatluna/services/chat' {
  export type ChatLunaService = import('koishi-plugin-chatluna/lib/services/chat').ChatLunaService
}
