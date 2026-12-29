<p align="center">
  <img src="docs/logo-rounded.png" alt="Shumai Logo" width="65" />
</p>

<h1 align="center">Shumai</h1>

<p align="center">
  <strong>开源版 阅流 / 分秒帧 - 专为创意与视频团队打造的审片与管理平台。</strong>
</p>

<p align="center">
  <a href="https://hub.docker.com/r/shumaione/shumai"><img alt="Docker pulls" src="https://img.shields.io/docker/pulls/shumaione/shumai" /></a>
  <a href="https://github.com/shumaiOne/shumai/releases"><img alt="GitHub latest release" src="https://img.shields.io/github/v/release/shumaiOne/shumai" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-blue" /></a>
  <a target="_blank" href="https://deepwiki.com/shumaiOne/shumai"><img alt="Ask DeepWiki" src="https://img.shields.io/badge/Ask-DeepWiki-6E56CF" /></a>
  <a target="_blank" href="https://docs.qq.com/doc/DUmJRWndFVWJPQVRI"><img alt="微信群" src="https://img.shields.io/badge/WeChat-%E5%BE%AE%E4%BF%A1%E7%BE%A4-07C160" /></a>
</p>

<p align="center">
  <a target="_blank" href="https://shumai.one/">官方网站</a> | <a target="_blank" href="https://docs.shumai.one/getting-started/overview">文档(英文)</a> | <a target="_blank" href="https://staging.shumai.one">在线演示</a> | <a target="_blank" href="https://shumai.discourse.group/">Discourse 论坛</a> | <a target="_blank" href="README.md">English</a>
</p>

![Shumai 应用截图](docs/screenshot.webp)

> 如果你试用后觉得 Shumai 有用，别忘了回来点个 ⭐，这对我们意义重大！

## 功能

Shumai 是一个专为广告，短剧，漫剧等各类创意团队打造的开源协作管理平台，功能上类似阅流和分秒帧，提供了协作、审片和分享等各种功能：

* **支持 S3 和本地存储**：你可以把创意素材安全地存放在本地硬盘或者任意兼容 S3 的存储服务里，比如 阿里云 OSS 或 MinIO 等。
* **冷归档存储**：支持将原始大文件移至冷存储（如本地挂载的 NAS、AWS S3 Glacier、Google Cloud Storage Coldline 等归档存储类型）以节省主存储成本，同时保留主存储中的预览图、代理流和元数据，不影响网页浏览与即时播放。详情请参阅[归档存储文档](https://docs.shumai.one/configuration/archive-storage)。
* **帧级别标注和评论**：支持按帧进行精确反馈，同时支持直接在视频上进行标注，让团队成员能更精确地Get到你的想法。
* **安全的分享**：可以生成私密分享链接，同时还支持给分享的图片/视频添加自定义水印，并将水印配置保存为模板以便重复使用。方便给客户、同事和合作方查看。
* **细粒度权限控制**：支持按团队、项目设置角色权限，方便管理不同成员的访问范围。
* **基于 DBOS 的持久化工作流**：视频转码任务由 DBOS 统一持久化编排与调度，具备自动恢复和容错能力。
* **Docker/K8s 弹性扩缩容部署**：支持在多个实例上横向自动扩缩容视频转码工作负载。详见 [EKS 部署示例](eks/README.md)。
* **自定义素材元数据**：可以按你的制作流程，自由定义动态元数据字段。
* **丰富的文件格式支持**：支持预览常见创意文件格式，包括图片（支持 PSD）、视频、音频和文档，同时可上传和存储任意类型的文件。
* **3D 素材预览**：通过集成 [turntable-renderer](https://docs.shumai.one/using-shumai/3d-asset-support) 支持给 GLB、FBX、OBJ、STL、USD 和 DAE 等 3D 模型生成高质量的交互式转盘预览。
* **Office 与文档在线预览**：通过集成 [Gotenberg](https://docs.shumai.one/using-shumai/gotenberg)，自动将 Word、PPT、Excel、Markdown、HTML 和 CSV 高质量转换为 PDF，直接在浏览器里丝滑预览。
* **语义搜索**：支持按画面内容或概念含义搜索素材，详见[相关文档](https://docs.shumai.one/using-shumai/semantic-search)。
* **视频转录**：支持在本地离线生成带时间戳的视频转录（当前使用 `whisper-small` 模型，支持自动识别语言或搜索选择语言），并在播放器中跟随播放、点击跳转、搜索关键词及在线编辑文本。详见[相关文档](https://docs.shumai.one/zh/using-shumai/transcription)。
* **非编剪辑导出与 Premiere 插件（测试版）**：支持将时间戳审阅评论导出至常用非编软件（Premiere Pro XML、DaVinci Resolve EDL、Final Cut Pro、Avid Media Composer），或使用实验性的 Premiere Pro 原生 UXP 插件导入媒体素材并将评论自动同步为时间轴标记。详见[相关文档](https://docs.shumai.one/using-shumai/nle-and-premiere)。
* **内置 MCP 服务端与 CLI 工具**：支持通过 `/mcp` 将外部 AI Agent 接入 Shumai，或使用 `shumai-cli` 在终端中管理项目、素材、评论与元数据。

Shumai 不仅仅只满足于「阅流」和「分秒帧」的开源替代。随着 GPT-Image-2、Seedance 2.5 这类强大视频/图片生成模型的问世，AI已经能够生成产品级的创意素材。只需要一句提示词，AI就能直接生成或修改图片和视频，而不用再打开 Photoshop、Premiere 或者 Houdini。因此Shumai也添加了Agent相关功能：

> **AI 功能完全可选。** 你完全可以把 Shumai 当作纯粹的开源版「阅流 / 分秒帧」来用；如果团队不需要 AI，直接忽略即可。

* **Agent 是你的团队成员**：你可以在素材评论区里直接用 `@` 提到 AI Agent，像拉一个真实同事进来一起看稿一样。
* **Agent 也能当你的私聊助手**：你可以单独和它聊天，让它帮你查东西、做任务。
* **自定义技能和工具**：你可以给 Agent 添加自己的脚本、工具和自动化能力。
* **接入外部 MCP 工具 (Model Context Protocol)**：通过远程 MCP 服务端为 Agent 接入外部工具与 API，支持 OAuth 鉴权与按 Agent 独立分配访问权限。
* **沙箱隔离执行**：Agent 生成的脚本会在隔离环境里运行，更安全。
* **AI 自动打标与补全元数据**：新素材上传后，AI 可根据画面内容自动识别并填写自定义元数据字段，省去手动归档打标的麻烦。
* **资源配额**：支持按成员、角色或全团队对 AI Token、成本和工具调用设置使用上限与实时用量监控。

Shumai 也将项目管理融入了创意工作流程。 内置的看板可以帮助团队整理任务以及跟踪进度。

最终目标是打造一个 Agentic看板，让 Agent 和团队成员能够围绕同一个目标协同工作。目前这一功能仍在开发中: 你已经可以在看板中为 Agent 创建任务，但 Agent 目前还无法自动执行这些任务。

<img width="2880" height="2160" alt="localhost_3000_teams_01M0HQR3EEBS0B46K4FK39X2C8_kanban(1080p-2) (1)" src="https://github.com/user-attachments/assets/29ff1db1-2d65-4e3c-b467-754b777b406f" />


> [!NOTE]
> **媒体处理与存储机制：** 上传媒体文件后，Shumai 始终会保留并存储原始文件。请注意，系统中显示的文件大小为原始文件的大小，不包含转码后生成的代理文件大小。无论图片还是视频，都会额外生成一张 300p 的 WebP 封面图，作为文件列表中的预览图。此外：
>
> * **图片：** 会生成一份与原图分辨率完全一致的高质量 WebP 转码版本，在保证画质的同时提升浏览性能。
> * **视频：** 会根据转码配置生成至少一个代理视频，同时生成雪碧图（Sprite）和一段最长 1600 帧的低分辨率转码视频，用于实现快速拖动时间轴和即时视频预览。

如果你有任何反馈或想法，欢迎在 [Issue #329](https://github.com/shumaiOne/shumai/issues/329) 中和我们交流。如果 Shumai 对你有帮助，希望能给我们点个 ⭐，或者安利给身边做视频/创意的朋友。

---

## 安装指南

以下是使用本地存储的快速安装指南。如需了解高级配置（包括 S3 兼容存储配置、分布式 worker 编排等），请参阅我们的[官方文档](https://docs.shumai.one/getting-started/overview)。

### 方案一：使用 Docker Compose（推荐）
<details>

<summary>复制这个提示词，让agent帮你安装</summary>

```
请帮我在本机使用 Docker Compose 一键部署 Shumai。

请严格参考官方文档：
https://gh-proxy.com/https://raw.githubusercontent.com/shumaiOne/shumai/main/README_CN.md

要求：

1. 只能使用 Docker Compose local方式部署，不要使用其他部署方式。
2. 部署前请先检查本机是否已安装并可正常使用 Docker 和 Docker Compose。
3. 如果本机未安装 Docker，请立即提醒用户先安装 Docker，并停止后续部署操作。不要自行安装 Docker，也不要采用其他方式部署。
4. 获取 `docker-compose-aliyun.yaml` 文件内容时，必须通过 `https://gh-proxy.com` 加速访问，不要直接访问 GitHub Raw 地址。
```
</details>

使用 Docker Compose 是运行 Shumai 最快的方式。你无需克隆仓库，也不需要手动安装依赖包。请确保电脑上已安装 [Docker](https://docs.docker.com/get-docker/) 和 [Docker Compose](https://docs.docker.com/compose/install/)，然后按照以下步骤操作：

1. 创建一个新文件夹，用于存放配置文件和数据：
   ```bash
   mkdir shumai && cd shumai

   ```

2. 根据你的需求和机器可用内存，下载对应的 `docker-compose.yaml` 配置文件（注意所有镜像都是阿里云源，想要使用dockerhub源请参考不带aliyun的compose文件）：

   * **轻量版（建议内存：2 GB+）**：包含 Shumai 核心应用与 PostgreSQL 数据库。
     ```bash
     curl -o docker-compose.yaml https://raw.githubusercontent.com/shumaiOne/shumai/main/docker-compose/local/docker-compose-aliyun.yaml
     ```

   * **集成语义搜索版（建议内存：4 GB+）**：新增基于 `shumaiOne/embedding-server`（向量模型 `EmbeddingGemma 2 740M`，语音转录当前使用 `whisper-small`）的本地多模态语义搜索与视频转录能力。
     ```bash
     curl -o docker-compose.yaml https://raw.githubusercontent.com/shumaiOne/shumai/main/docker-compose/local/docker-compose-aliyun.embedding.yaml
     ```

   * **完整版（建议内存：8 GB+）**：一站式全功能版本，包含 `embedding-server`、`turntable-renderer`（3D 模型交互转盘预览）与 `Gotenberg`（文档与表格 PDF 代理转码）。
     ```bash
     curl -o docker-compose.yaml https://raw.githubusercontent.com/shumaiOne/shumai/main/docker-compose/local/docker-compose-aliyun.full.yaml
     ```

   > [!NOTE]
   > 默认的 Docker Compose 配置使用基于 CPU 的软件转码。如果你的服务器支持硬件加速（NVIDIA NVENC、Intel QuickSync、AMD/Intel VA-API 或 Rockchip RKMPP），请参考 [硬件加速转码配置文档](https://docs.shumai.one/configuration/hardware-transcoding)。


3. 配置环境变量：
  * `SITE_URL`：Shumai 的公开访问地址（例如 `https://shumai.example.com`），用于密码重置链接、通知邮件、MCP 资源地址及默认 OAuth 回调。远程 MCP OAuth 需要 HTTPS。分享链接优先使用此地址，未设置时使用浏览器当前地址。邀请链接始终使用浏览器当前地址。
  * Shumai 使用 Better Auth 进行身份验证，默认将 `SITE_URL` 作为 Better Auth 的基础地址。只有在身份验证使用不同地址时，才需要单独设置 `BETTER_AUTH_URL`。
  * `BETTER_AUTH_SECRET`：用于对浏览器会话 Cookie、JWT 以及本地存储模式下的预签名上传/下载链接进行 HMAC 签名加密的随机密钥。模板中提供了一个默认占位值以便本地快速体验，**但在生产或公开部署环境中务必生成独立的随机密钥**（例如通过命令 `openssl rand -base64 32` 生成）。
  * `AWS_ENDPOINT_URL_S3`：默认情况下指向 `http://localhost:{SHUMAI_SERVER_PORT}`。当你使用本地存储（即默认配置 `STORAGE_BACKEND: local`）并在远程服务器、自定义域名或自定义端口上公开访问 Shumai 时，请将 `AWS_ENDPOINT_URL_S3` 设置为服务器的外部访问 URL。该地址用于在 Web UI 之外打开的文件链接，例如复制的下载链接、评论导出、API 客户端、Agent 和 MCP。

    例如，如果你将 `docker-compose.yaml` 中的端口映射从 `3000:3000` 修改为了 `12345:3000`，且服务部署在 IP 为 `12.34.56.78` 的服务器上，请进行如下设置：

    ```yaml
    AWS_ENDPOINT_URL_S3: http://12.34.56.78:12345
    ```

    此地址必须能够被使用这些链接的用户和工具访问，且必须包含对外暴露的实际端口号。

    使用本地存储时，Web UI 和分享页面通过其打开时的地址上传和下载文件，而不是通过 `AWS_ENDPOINT_URL_S3`。如果 Shumai 部署在反向代理之后，每个访问地址都必须能够提供 `/files/*`，并允许向 `/api/upload/local` 上传你所需的最大文件，因此请检查代理的请求大小限制。
  * `SHUMAI_SERVER_PORT` 用于控制 Shumai 服务监听的端口，默认值为 `3000`。
  * **外部 S3 存储**：默认情况下，该 Docker Compose 部署会自动启用集成的本地存储。若想切换至外部 S3 兼容存储，请在 `environment` 中配置 S3 提供商的环境变量。以下是 AWS S3 和 Cloudflare R2 的配置示例：

    **AWS S3 示例：**
    ```yaml
    STORAGE_BACKEND: s3
    S3_BUCKET: your-bucket-name
    S3_ACCESS_KEY_ID: your-access-key-id
    S3_SECRET_ACCESS_KEY: your-secret-access-key
    AWS_ENDPOINT_URL_S3: https://s3.us-east-1.amazonaws.com
    ```

    **Cloudflare R2 示例：**
    ```yaml
    STORAGE_BACKEND: s3
    S3_BUCKET: your-bucket-name
    S3_REGION: auto
    S3_ACCESS_KEY_ID: your-access-key-id
    S3_SECRET_ACCESS_KEY: your-secret-access-key
    AWS_ENDPOINT_URL_S3: https://<account-id>.r2.cloudflarestorage.com
    ```


4. 在后台启动所有服务：
   ```bash
   docker compose up -d

   ```


5. 打开浏览器，访问 `http://localhost:3000` 即可开始使用（若是远程部署，请访问 `http://<你的服务器IP>:3000`）。

#### **扩展转码 Worker（并行处理）**

默认情况下，Docker Compose 部署会按顺序逐个处理视频转码任务。这是出于系统设计考虑，因为视频转码属于计算密集型任务，容易耗尽可用的 CPU 或 GPU 资源。

但在批量上传（例如一次性上传 100+ 个视频）或处理需要耗费数小时的大型原始视频素材时，长时间的转码任务可能会阻塞后续文件的处理。此时，你可以通过增加额外的机器来横向扩展转码吞吐量。每台机器依然按顺序执行任务，但增加 worker 实例能够显著提升整体的并行处理能力。

Shumai 提供了独立的转码 Worker 镜像（支持 Docker Hub 与阿里云镜像源）：

1. **连接准备**：启动一台临时机器，确保其能够正常访问你的 PostgreSQL 数据库和存储。
2. **启动 Worker**：配置相同的数据库与存储连接凭据并运行容器：

   **阿里云镜像（国内推荐）：**
   ```bash
   docker run -d --name shumai_transcode_worker \
     -e DATABASE_URL="postgres://shumai:shumai_password@<postgres-host>:5432/shumai_db?sslmode=disable" \
     -e STORAGE_BACKEND="s3" \
     -e S3_BUCKET="your-bucket-name" \
     -e AWS_ENDPOINT_URL_S3="https://s3.us-east-1.amazonaws.com" \
     -e S3_ACCESS_KEY_ID="your-access-key-id" \
     -e S3_SECRET_ACCESS_KEY="your-secret-access-key" \
     crpi-000nkafzu6xvpwsc.cn-hongkong.personal.cr.aliyuncs.com/shumai-one/shumai-transcode:latest
   ```

   Worker 启动后会自动接入任务队列，并与主实例并行消费并处理积压的转码任务。

3. **随时停止**：当转码队列处理完毕（或不再需要额外的算力）时，只需停止或移除 Worker 容器：

   ```bash
   docker stop shumai_transcode_worker
   ```

   主 Shumai 服务的运行不会受到任何影响，不需要停机。

### 方案二：Docker Compose 搭配原生转码

请先阅读[方案一：使用 Docker Compose](#方案一使用-docker-compose推荐)。存储、认证等大部分配置与方案一相同，这里只介绍原生转码的不同之处。

在 Docker 中运行 Shumai Web 服务和带 pgvector 的 PostgreSQL，在宿主机上运行转码程序。这个方案主要面向搭载 Apple 芯片的 Mac，因为 macOS 上的 Linux 容器无法调用 Apple VideoToolbox 进行硬件加速编码。Linux 和 Windows 也可以使用这个方案。

#### 1. 启动 Shumai Web 服务和 pgvector

安装 Docker Compose 后，新建部署目录，下载配置文件并启动服务。Windows 用户请在 PowerShell 中将 `curl` 换成 `curl.exe`。

```sh
mkdir shumai
cd shumai
curl -fsSL https://raw.githubusercontent.com/shumaiOne/shumai/main/docker-compose/local/docker-compose-aliyun.native.yaml -o docker-compose.yaml
docker compose up -d
```

打开 [Shumai](http://localhost:3000)。PostgreSQL 的 5433 端口仅限本机访问。默认密码和密钥已公开，仅供本地测试。对外开放服务前，请同时修改 Compose 文件和转码程序命令中的数据库密码与认证密钥。

#### 2. 安装原生转码程序

> [!IMPORTANT]
> 使用默认的本地存储时，请在 `docker-compose.yaml` 所在目录安装和启动转码程序。Docker 会自动创建 `./data`，转码程序也需要读写这个目录。使用兼容 S3 的对象存储时没有此目录限制，请确保 Web 服务和转码程序访问同一个存储桶。

安装脚本会为转码程序单独安装与 Docker 镜像版本一致的 Jellyfin FFmpeg 和 FFprobe，保留系统原有的 FFmpeg。

**macOS 和 Linux**

macOS 用户请先安装 Homebrew，脚本会用它补齐 ImageMagick、Poppler、LibRaw 和 ExifTool。Linux 需要 glibc，脚本会在可用时通过 `apt-get` 安装缺少的工具。

```sh
curl -fsSL https://github.com/shumaiOne/shumai/releases/latest/download/install-transcode.sh | \
  DATABASE_URL='postgres://shumai:shumai_password@127.0.0.1:5433/shumai_db?sslmode=disable' \
  BETTER_AUTH_SECRET='qSxs9DxzHDZBbeeTNPEwBuspYwipBqz5Gk5XdBjNhWw=' \
  sh
```

运行命令前，请根据实际使用的 `docker-compose.yaml` 调整环境变量。`BETTER_AUTH_SECRET` 应与 Web 服务的密钥一致。`DATABASE_URL` 中的用户名、密码和数据库名应与 PostgreSQL 配置一致。转码程序在宿主机上运行，请使用映射到宿主机的地址和端口（默认为 `127.0.0.1:5433`）。

**Windows**

在 PowerShell 中运行以下命令。安装脚本会在 WinGet 可用时自动安装缺少的媒体工具。如需处理不含内嵌预览的 RAW 文件，请将 LibRaw 的 `dcraw_emu.exe` 所在目录加入 `PATH`。

```powershell
$env:DATABASE_URL='postgres://shumai:shumai_password@127.0.0.1:5433/shumai_db?sslmode=disable'
$env:BETTER_AUTH_SECRET='qSxs9DxzHDZBbeeTNPEwBuspYwipBqz5Gk5XdBjNhWw='
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://github.com/shumaiOne/shumai/releases/latest/download/install-transcode.ps1 | iex"
```

#### 3. 选择转码程序的运行方式

在任一平台按回车即可选择 **3**。请保持终端开启。

| 选项 | 行为 |
| --- | --- |
| 1（仅限 macOS） | 立即在后台运行，登录时自动启动，崩溃后自动重启 |
| 2 | 在后台运行，不自动重启 |
| 3（默认） | 在前台运行并显示日志 |
| 4 | 仅安装，不启动 |

跳过提示时，将 Shell 命令最后的 `sh` 改为 `sh -s -- --foreground`，或使用 `--daemon`、`--install-only`、`--service`（仅限 macOS）。直接运行下载的 PowerShell 脚本时，可指定 `-Mode Foreground`、`-Mode Daemon` 或 `-Mode InstallOnly`。

如果选择了 **4**，请在部署目录手动启动转码程序。macOS 和 Linux 用户运行以下命令。

```sh
DATABASE_URL='postgres://shumai:shumai_password@127.0.0.1:5433/shumai_db?sslmode=disable' \
  BETTER_AUTH_SECRET='qSxs9DxzHDZBbeeTNPEwBuspYwipBqz5Gk5XdBjNhWw=' \
  ~/.local/bin/shumai-transcode
```

在 Windows 上，请在设置了上述两个环境变量的 PowerShell 窗口中运行 `& "$env:LOCALAPPDATA\Shumai\bin\shumai-transcode.cmd"`。

#### 4. 验证硬件加速

在「团队设置 → 转码设置」中将硬件加速设为「自动检测」，上传视频并查看转码日志中的编码器名称。Mac 上的 `h264_videotoolbox` 或 `hevc_videotoolbox` 表示正在使用硬件编码。不支持的编码任务会自动回退到软件编码。

#### 5. 停止转码程序

- **前台运行** — 按 Ctrl+C。
- **后台运行** — 用 `shumai-transcode logs` 查看日志，用 `shumai-transcode stop` 停止。
- **macOS 登录服务** — 日志位于 `~/Library/Logs/one.shumai.transcode.log`。运行 `launchctl bootout gui/$(id -u)/one.shumai.transcode` 停止服务。如需取消登录自启，删除 `~/Library/LaunchAgents/one.shumai.transcode.plist`。

如需同时停止 Web 服务和数据库，请在部署目录运行 `docker compose down`。

#### 6. 升级 Shumai

升级时，请同时更新 Web 服务和原生转码程序。先按第 5 步停止转码程序，再在部署目录运行以下命令，拉取并启动最新的 Shumai 镜像。

```sh
docker compose pull shumai
docker compose up -d
```

沿用现有配置，重新执行第 2 步的安装命令，并在第 3 步选择原来的运行方式。安装命令会下载最新的安装脚本，自动替换转码程序的可执行文件。之前保存的安装脚本仍会安装原来的版本。

### 方案三：源码编译运行（开发环境）

如果你希望在本地参与 Shumai 的开发，请按以下步骤配置开发环境：

1. 克隆代码仓库并安装依赖项：
   ```bash
   git clone https://github.com/shumaiOne/shumai.git
   cd shumai
   bun install
   ```

2. 启动 `pgvector` 数据库容器：
   ```bash
   docker run --name shumai_postgres \
     -e POSTGRES_USER=shumai \
     -e POSTGRES_PASSWORD=shumai_password \
     -e POSTGRES_DB=shumai_db \
     -p 5432:5432 \
     -d docker.m.daocloud.io/pgvector/pgvector:1.0.0-pg18-bookworm
   ```

3. 在项目根目录下创建一个 `.env` 文件，填入以下基础配置：
   ```env
   DATABASE_URL=postgresql://shumai:shumai_password@localhost:5432/shumai_db?schema=public
   BETTER_AUTH_SECRET=ySxs7DxzHDZBbeeHNPEwBuspYwipBqz5Gk5XdBjNhWw=
   SITE_URL=http://localhost:3000
   STORAGE_BACKEND=local
   SHUMAI_SERVER_PORT=3000
   AWS_ENDPOINT_URL_S3=http://localhost:3000
   ```

4. 生成多语言国际化（i18n）代码：
   ```bash
   bun run i18n:compile
   ```
   > [!TIP]
   > 在前端开发过程中，可以在单独的终端窗口中运行 `bun run i18n:watch`，在修改 `packages/webui/messages/` 下的翻译文案时自动重新编译。

5. 执行数据库结构迁移：
   ```bash
   bun run db:migrate
   ```

6. 启动本地开发服务器：
   ```bash
   bun run dev
   ```

> [!NOTE]
> 如需通过 NPM 或包管理器全局安装运行 Shumai，请参考[官方 NPM 安装指南](https://docs.shumai.one/getting-started/quickstart)。

---

## 命令行工具 (CLI)

Shumai 自带一个功能完备的命令行工具（CLI），支持你直接在终端里高效管理项目、文件夹、素材，批量上传文件/目录，以及快速创建新版本。

macOS/Linux 可直接安装独立 CLI，无需安装 Node.js 或 Bun：

```sh
curl -fsSL https://github.com/shumaiOne/shumai/releases/latest/download/install.sh | sh
```

Windows 用户可使用 PowerShell：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://github.com/shumaiOne/shumai/releases/latest/download/install.ps1 | iex"
```

仍可通过 npm 安装：`npm install -g @shumai-one/shumai-cli`（需要 Node.js 22.12 或更高版本）。

关于 CLI 的安装与详细使用指南，请参阅 [CLI Readme](apps/cli/README.md)。

## MCP 服务器

Shumai 内置 MCP 服务器（地址为 `/mcp`），Claude Code、Cursor、Kiro 等外部智能体可以使用 API 令牌连接，浏览并整理你的项目。配置方法请参阅 [MCP 服务器指南](docs/developer/mcp-server.mdx)。

---

## 参与贡献

欢迎大家参与 Shumai 的开发与改进！

**在提交 PR 之前，我们建议你先[创建一个 Issue](https://github.com/shumaiOne/shumai/issues/new)，和我们聊聊你的想法。** 即使你已经借助 AI 智能体在本地的 Shumai 中实现了这个功能，也不妨先从讨论开始。

一个完美契合你工作习惯的方案，未必适用于更多用户，也未必符合 Shumai 的整体设计。提前交流，有助于我们更好地理解彼此的需求，共同找到更合适的解决方案，也能避免你在投入了大量时间和精力之后，却不得不推倒重来。

在 Issue 中，你可以聊聊自己的使用场景、遇到的问题，以及希望达到的效果。如果已经有了初步方案或可用的实现，也欢迎一并分享。

**只有当你确信自己的方案已经是解决这一问题的最佳选择，符合 Shumai 的设计理念，并且能让广大 Shumai 用户受益时，才建议直接提交 PR。**

---

## 社区

感谢 [LINUX DO](https://linux.do/) 提供开源交流社区，欢迎佬友交流使用体验与改进建议。
