# koishi-plugin-chatluna-jmcomic
为 ChatLuna 提供 JMComic 搜索、详情、整本下载 PDF/ZIP 的 Koishi 插件。

## 功能

- `jmcomic_search`：按关键词搜索 JMComic 本子。
- `jmcomic_info`：查询指定本子的详情信息。
- `jmcomic_download`：下载整本内容并生成 PDF 或 ZIP 文件。
- `jmcomic_task_status`：查询下载任务状态。

## 说明

- 插件为纯 Koishi 实现，不需要额外部署 Python 后端。
- ZIP 支持可选密码。
- PDF 第一版不支持密码。
- 下载默认通过任务队列处理，适合避免长时间任务阻塞会话。

## 配置建议

- OneBot 发送文件建议配置 Koishi 的 `server.selfUrl`，插件会为下载结果生成临时 HTTP 地址供 OneBot 下载后上传。
- 如果 OneBot 与 Koishi 共享同一个文件系统，才建议将 `fileMethod` 设置为 `file`。
- 服务器磁盘空间较小时，保持 `cache=false`，避免长期保留下载缓存。
- 并发参数不要盲目调高，过高可能导致网络请求失败、内存占用升高或触发站点限制。

## 配置项

- `enableTools`：是否注册 ChatLuna 工具。
- `defaultFormat`：默认输出格式，可选 `pdf` 或 `zip`。
- `fileMethod`：文件发送方式，可选 `buffer`、`url` 或 `file`。`buffer` 在 OneBot 下会优先使用临时 HTTP 地址。
- `password`：ZIP 默认密码；PDF 暂不支持密码。
- `fileName`：输出文件名模板，默认 `{{name}} ({{id}})`。
- `retryCount`：网络请求失败后的重试次数。
- `concurrentDownloadLimit`：图片下载并发数。
- `concurrentDecodeLimit`：图片解码并发数。
- `concurrentTaskLimit`：下载任务队列并发数。
- `zipLevel`：ZIP 压缩等级，范围 `0` 到 `9`。
- `cache`：是否保留下载缓存。
- `debug`：是否输出调试日志。
