本文记录 koishi-plugin-chatluna-jmcomic 的第一版设计。
目标是做一个纯 Koishi 插件，不要求用户额外部署 Python 或 HTTP 后端。

# ChatLuna JMComic 插件设计

## 背景

用户希望写一个 Koishi 插件，为 ChatLuna 提供 JMComic 搜索、下载、并导出为 PDF 或压缩包的模型工具。

参考项目结论：

- `koishi-plugin-jmcomic-master` 已经验证了纯 TypeScript 实现 JM 移动端 API、图片下载、图片解密、PDF 和 ZIP 导出是可行的。
- `JMComic-Api-master` 的独立后端方案更稳，但需要额外部署服务，不适合希望低门槛安装的 Koishi 用户。
- `JMComic-Crawler-Python-master` 的能力完整，但引入 Python 运行时会增加安装复杂度。

因此第一版采用纯 Koishi 实现。

## 目标

第一版必须支持：

1. 在 Koishi 中作为一个普通插件安装和启用。
2. 注册 ChatLuna 工具，让模型可以搜索 JMComic、查询本子信息、发起下载任务、查询任务状态。
3. 下载整本 album，并导出为 PDF 或 ZIP。
4. 下载任务进入队列，避免多个模型调用同时占满 Koishi 进程资源。
5. 下载完成后通过当前 Koishi 会话发送文件。
6. API 失败、ID 不存在、下载失败、文件生成失败时返回明确错误。
7. ZIP 支持可选密码；PDF 第一版只保证生成，不承诺密码加密。

第一版暂不支持：

- 独立 Python 后端。
- WebUI。
- 章节 photo 单独下载。
- blog 下载。
- 自动监听聊天中的 JM 号。
- 复杂的定时缓存清理。
- 登录账号、收藏夹导出等高级功能。

这些功能可以在第一版稳定后单独扩展。

## 插件形态

插件名建议使用：

```text
koishi-plugin-chatluna-jmcomic
```

Koishi 服务依赖：

- 必需：`http`
- 可选：`chatluna`

如果 ChatLuna 不存在，插件仍可加载，但只记录警告，不注册模型工具。

## 配置项

第一版配置保持最少：

```ts
interface Config {
  enableTools: boolean
  defaultFormat: 'pdf' | 'zip'
  fileMethod: 'buffer' | 'file'
  password?: string
  fileName: string
  retryCount: number
  concurrentDownloadLimit: number
  concurrentDecodeLimit: number
  concurrentTaskLimit: number
  zipLevel: number
  cache: boolean
  debug: boolean
}
```

默认值：

- `enableTools`: `true`
- `defaultFormat`: `pdf`
- `fileMethod`: `buffer`
- `fileName`: `{{name}} ({{id}})`
- `retryCount`: `5`
- `concurrentDownloadLimit`: `8`
- `concurrentDecodeLimit`: `4`
- `concurrentTaskLimit`: `1`
- `zipLevel`: `6`
- `cache`: `false`
- `debug`: `false`

说明：

- `fileMethod=buffer` 兼容性较好，但大文件占内存；`fileMethod=file` 更省内存，但依赖平台支持发送本地文件。
- `cache=false` 时任务结束后删除本次下载目录和生成文件目录。
- `password` 仅用于 ZIP 加密；PDF 第一版不使用密码，避免引入高风险 native 依赖。

## 模块划分

### 插件入口

文件：`src/index.ts`

职责：

- 定义插件名称、配置 Schema、依赖注入。
- 初始化数据目录：`ctx.baseDir/data/chatluna-jmcomic`。
- 创建 JM 客户端、任务队列、导出服务。
- 在 `ctx.on('ready')` 或 `ctx.inject(['chatluna'])` 后注册 ChatLuna 工具。
- 在插件卸载时注销工具。

### JM 客户端

文件：`src/jm/client.ts`

职责：

- 生成 JM 移动端 API token。
- 支持域名切换和请求重试。
- 搜索本子。
- 获取本子详情。
- 获取章节详情。
- 下载原始图片。

第一版复用 `koishi-plugin-jmcomic-master` 中已经验证过的移动端 API 思路，但代码需要整理成更小的模块。

### 实体模型

文件：

- `src/jm/types.ts`
- `src/jm/entities.ts`

职责：

- 定义 API 响应类型。
- 把原始 JSON 转成内部使用的 album / photo 对象。
- 提供必要字段：ID、标题、作者、标签、章节、图片名。

### 图片解密

文件：`src/jm/decode.ts`

职责：

- 根据章节 scramble id 计算切图数量。
- 使用 `sharp` 对图片进行重排并输出解密图片。
- 控制并发，避免同时解码大量图片。

### PDF 导出

文件：`src/artifact/pdf.ts`

职责：

- 把解密后的图片按顺序转换为 PDF。
- 返回生成文件路径和文件名。

实现取舍：

- 优先尝试 `pdf-lib` + `sharp`，减少 `muhammara` 安装失败风险。
- 第一版不支持 PDF 密码加密；如果用户请求 `format=pdf` 且传入 `password`，工具返回参数错误并提示改用 ZIP。
- ZIP 密码必须支持。

### ZIP 导出

文件：`src/artifact/zip.ts`

职责：

- 把解密后的图片目录打包为 ZIP。
- 支持可选密码。
- 支持压缩等级。
- 返回生成文件路径和文件名。

实现库：

- `archiver`
- `archiver-zip-encrypted`

### 任务队列

文件：`src/task/queue.ts`

职责：

- 管理下载任务。
- 状态包括：`pending`、`processing`、`completed`、`failed`。
- 限制同时处理的任务数。
- 支持通过 task id 查询状态。

任务内容：

```ts
interface DownloadTaskInput {
  albumId: string
  format: 'pdf' | 'zip'
  password?: string
  session: Session
}
```

任务输出：

```ts
interface DownloadTaskResult {
  taskId: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  fileName?: string
  error?: string
}
```

### ChatLuna 工具

文件：`src/chatluna/tools.ts`

注册工具：

#### `jmcomic_search`

输入：

```ts
{
  query: string
  page?: number
  limit?: number
}
```

输出：

- 本子 ID
- 标题
- 作者
- 分类
- 简介
- 当前页
- 总结果数

#### `jmcomic_info`

输入：

```ts
{
  albumId: string
}
```

输出：

- ID
- 标题
- 作者
- 标签
- 章节数
- 浏览数
- 点赞数

#### `jmcomic_download`

输入：

```ts
{
  albumId: string
  format?: 'pdf' | 'zip'
  password?: string
}
```

行为：

- 校验 album id。
- 如果 `format=pdf` 且传入 `password`，返回参数错误；第一版 PDF 不支持密码。
- 创建下载任务。
- 立即返回 task id 和排队状态。
- 任务完成后通过当前会话发送文件。

输出：

- task id
- 状态
- 排队位置
- 说明模型后续可调用 `jmcomic_task_status`

#### `jmcomic_task_status`

输入：

```ts
{
  taskId: string
}
```

输出：

- 当前状态
- 文件名
- 错误信息

## 数据流

搜索流程：

```text
ChatLuna 模型
  -> jmcomic_search
  -> JMClient.search()
  -> 返回结构化搜索结果
```

详情流程：

```text
ChatLuna 模型
  -> jmcomic_info
  -> JMClient.getAlbumById()
  -> 返回结构化本子信息
```

下载流程：

```text
ChatLuna 模型
  -> jmcomic_download
  -> TaskQueue.add()
  -> 立即返回 taskId
  -> 后台任务获取 album 和 photo
  -> 下载原图
  -> 解密图片
  -> 生成 PDF 或 ZIP
  -> session.send(h.file(...))
  -> 更新任务状态
```

## 错误处理

第一版只处理实际会出现的错误：

- album id 不是数字：直接返回参数错误。
- 搜索关键词为空：直接返回参数错误。
- JM API 返回空数据：返回“未找到本子”。
- 请求重试耗尽：返回“请求 JMComic 失败，请稍后再试”。
- 图片为空或解码失败：返回“图片下载或解码失败”。
- PDF/ZIP 生成失败：返回“文件生成失败”。
- ChatLuna 不存在：插件加载但不注册工具，并在日志中提示。

错误信息同时写入任务状态，方便 `jmcomic_task_status` 查询。

## 文件与缓存

数据根目录：

```text
data/chatluna-jmcomic
```

目录结构：

```text
data/chatluna-jmcomic/
  album/
    <albumId>/
      origin/
      decoded/
      output/
```

规则：

- `origin` 保存原始图片。
- `decoded` 保存解密后的图片。
- `output` 保存 PDF 或 ZIP。
- `cache=false` 时，任务完成并发送文件后删除对应 album 目录。
- `cache=true` 时保留文件，后续相同 album 可以复用已经下载和解码的图片。

## 依赖

运行依赖建议：

- `@langchain/core`
- `zod`
- `archiver`
- `archiver-zip-encrypted`
- `form-data`
- `sharp`
- `pdf-lib`

Koishi peer dependency：

- `koishi`: `^4.18.0`
- `koishi-plugin-chatluna`: 作为可选 peer dependency 或普通 peer dependency，需要在实现阶段按 ChatLuna 类型导入方式确认。

## 测试计划

单元测试：

- album id 校验。
- 文件名清理。
- 队列状态转换。
- ChatLuna 工具输入 schema。
- JM 客户端响应解析。

集成测试：

- 使用 mock HTTP 返回搜索结果。
- 使用 mock HTTP 返回 album 和 photo。
- 使用本地小图片验证 ZIP 生成。
- 使用本地小图片验证 PDF 生成。

人工验证：

1. 在 Koishi 中启用插件。
2. 确认 ChatLuna 工具列表出现 4 个 JMComic 工具。
3. 让模型搜索一个关键词。
4. 让模型查询一个 album id。
5. 让模型下载 PDF。
6. 让模型下载 ZIP。
7. 关闭网络或使用错误 ID，确认工具返回明确错误。

## 风险

### PDF 加密取舍

PDF 加密在 Node.js 生态中比 ZIP 更容易遇到依赖安装问题，尤其容易引入 native 依赖。

处理方式：

- 第一版只保证 PDF 生成。
- 需要密码保护时使用 ZIP。
- 后续如果找到稳定的纯 JS PDF 加密方案，再单独增加 PDF 密码支持。

### 文件过大风险

大本子生成的 PDF/ZIP 可能超过平台发送限制。

处理方式：

- 第一版先返回明确错误，不做自动分片。
- 后续可以增加“按章节拆分 PDF/ZIP”。

### 并发资源风险

图片下载和解码会消耗 CPU、内存和网络。

处理方式：

- 默认任务并发为 1。
- 下载和解码分别限制并发。
- 大文件发送优先支持 `fileMethod=file`。

## 后续扩展

第一版稳定后可增加：

- 章节下载。
- blog 下载。
- 自动监听 JM 号并预览封面。
- 定时缓存清理。
- 文件过大自动分片。
- 管理员权限控制。
- 命令行入口，方便非 ChatLuna 用户手动调用。
