# koishi-plugin-chatluna-jmcomic
为 ChatLuna 提供 JMComic 搜索、分类浏览、详情、整本下载 PDF/ZIP 的 Koishi 插件。

## 功能

- `jmcomic_search`：按关键词搜索 JMComic 本子。
- `jmcomic_browse`：按分类、时间范围和排序方式浏览 JMComic 本子。
- `jmcomic_info`：查询指定本子的详情信息。
- `jmcomic_download`：下载一个或多个整本内容并生成 PDF 或 ZIP 文件。
- `jmcomic_task_status`：查询下载任务状态。

## 说明

- 插件为纯 Koishi 实现，不需要额外部署 Python 后端。
- PDF 和 ZIP 均支持可选密码。
- 下载默认通过任务队列处理，适合避免长时间任务阻塞会话。
- `jmcomic_download` 支持传入单个 `albumId`，也支持传入 `albumIds` 一次性提交多个本子下载任务。
- `fileMethod=url` 时，`jmcomic_download` 会返回短数字任务 ID；批量下载会返回多个任务 ID，AI 需要继续调用 `jmcomic_task_status` 分别等待结果；状态工具默认最多等待 3 分钟，完成后返回 `fileUrl`。

## 配置建议

- 需要让 AI 发下载链接时，将 `fileMethod` 设置为 `url`，并配置 `publicBaseUrl` 或 Koishi 的 `server.selfUrl`。
- 大文件发送失败时，可将 `fileMethod` 设置为 `file`。
- Docker 部署且使用 `fileMethod=file` 时，需要把 Koishi 的数据目录也映射给 OneBot/NapCat，并保持容器内路径一致。否则 OneBot/NapCat 读不到 `/koishi/data/...` 下的下载文件，可能返回 `upload_group_file` 的 `1200` 错误。
- 如果不方便共享目录，保持默认的 `fileMethod=buffer`，它不需要 OneBot/NapCat 访问 Koishi 数据目录。
- 默认会保留缓存，并按 `fileExpireHours` 自动清理过期下载文件。服务器磁盘空间较小时，可缩短 `fileExpireHours` 或关闭 `cache`。
- Docker 部署时，磁盘空间检查会读取 Koishi 容器内下载目录所在文件系统的可用空间；如果数据目录挂载到宿主机目录或 Docker volume，检查结果对应这个挂载点。
- 并发参数不要盲目调高，过高可能导致网络请求失败、内存占用升高或触发站点限制。

## 配置项

- `searchTool`：搜索工具设置，可配置开关、工具名称和工具描述。
- `browseTool`：分类浏览工具设置，可配置开关、工具名称和工具描述。
- `infoTool`：详情工具设置，可配置开关、工具名称和工具描述。
- `downloadTool`：下载工具设置，可配置开关、工具名称和工具描述。
- `taskStatusTool`：任务状态工具设置，可配置开关、工具名称和工具描述。
- `defaultFormat`：默认输出格式，可选 `pdf` 或 `zip`。
- `fileMethod`：文件发送方式，可选 `buffer`、`file` 或 `url`。`buffer` 不需要共享目录；`file` 会把本地文件路径交给平台；`url` 会生成 HTTP(S) 文件链接并返回给模型。
- `publicBaseUrl`：HTTP(S) 文件链接的公开基础地址；留空时使用 Koishi 的 `server.selfUrl`。
- `password`：PDF 和 ZIP 默认密码；留空则不加密。
- `fileName`：输出文件名模板，默认 `{{name}} ({{id}})`。
- `allowAIChangeFormat`：是否允许模型自行更改默认导出格式，默认开启；关闭后下载工具不会向模型暴露 `format` 参数。
- `retryCount`：网络请求失败后的重试次数。
- `minimumFreeDiskMb`：开始下载前要求下载目录所在磁盘至少保留的可用空间，单位 MB，默认 `3000`，设为 `0` 可关闭检查。
- `maxDownloadPages`：单个本子允许下载的最大页数，超过后会直接拒绝任务，默认 `300`
- `concurrentDownloadLimit`：图片下载并发数。
- `concurrentDecodeLimit`：图片解码并发数。
- `concurrentTaskLimit`：下载任务队列并发数。
- `zipLevel`：ZIP 压缩等级，范围 `0` 到 `9`。
- `cache`：是否保留下载缓存，默认开启。
- `fileExpireHours`：下载文件和缓存的保留小时数，超过后自动清理。
- `returnPasswordToAI`：PDF 或 ZIP 使用密码时，是否在任务状态工具结果中返回密码给 AI，默认开启。
- `debug`：是否输出调试日志。

## 开发

本项目使用 Yarn Berry，并固定为传统 `node_modules` 模式。请使用 `yarn install`、`yarn test`、`yarn typecheck` 和 `yarn pack`，不要在本项目中使用 `npm install`。
