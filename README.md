<p align="center">
  <img src="docs/logo-rounded.png" alt="Shumai Logo" width="65" />
</p>

<h1 align="center">Shumai</h1>

<p align="center">
  <strong>The best open-source Frame.io alternative for all your creative work.</strong>
</p>

<p align="center">
  <a href="https://hub.docker.com/r/shumaione/shumai"><img alt="Docker pulls" src="https://img.shields.io/docker/pulls/shumaione/shumai" /></a>
  <a href="https://github.com/shumaiOne/shumai/releases"><img alt="GitHub latest release" src="https://img.shields.io/github/v/release/shumaiOne/shumai" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-blue" /></a>
  <a target="_blank" href="https://deepwiki.com/shumaiOne/shumai"><img alt="Ask DeepWiki" src="https://img.shields.io/badge/Ask-DeepWiki-6E56CF" /></a>
  <a target="_blank" href="https://docs.qq.com/doc/DUmJRWndFVWJPQVRI"><img alt="微信群" src="https://img.shields.io/badge/WeChat-%E5%BE%AE%E4%BF%A1%E7%BE%A4-07C160" /></a>
</p>

<p align="center">
  <a target="_blank" href="https://shumai.one/">Website</a> | <a target="_blank" href="https://docs.shumai.one/getting-started/overview">Docs</a> | <a target="_blank" href="https://staging.shumai.one">Demo</a> | <a target="_blank" href="https://shumai.discourse.group/">Discourse Forum</a> | <a target="_blank" href="README_CN.md">中文</a>
</p>

![Shumai App Screenshot](docs/screenshot.webp)

> If you try Shumai and find it useful, don't forget to give us a ⭐ — it really means a lot!

## Features

Shumai is an open-source Frame.io alternative built for creative teams to collaborate and share media with ease:

* **S3-Compatible & Local Storage**: Store and serve creative assets securely using the local filesystem or any S3-compatible storage service, including AWS S3, Cloudflare R2, and MinIO.
* **Archive Storage & Auto-Archival**: Offload original master media files to secondary local storage or cold S3 storage—manually or automatically via team lifecycle policies—to save on storage costs while keeping proxies for instant browsing and playback. See [Archive Storage documentation](https://docs.shumai.one/configuration/archive-storage).
* **Frame-by-Frame Annotations & Comments**: Leave precise feedback with frame-specific drawing tools and timestamped comments on both video and image assets.
* **Secure Sharing & Collections**: Create private share links and curated media collections for clients, stakeholders, and collaborators.
* **Granular Access Control**: Manage workspace permissions with team-level and project-level role-based access control.
* **Durable Workflows via DBOS**: Run background tasks and AI agent workflows orchestrated reliably by DBOS on PostgreSQL with automatic recovery and fault tolerance.
* **Scalable Deployment on Docker or Kubernetes**: Horizontally autoscale video transcoding on multiple instances. See [EKS Deployment Example](eks/README.md).
* **Custom Asset Metadata**: Define dynamic metadata fields tailored to your production pipeline.
* **Share Link Watermarking**: Protect shared media with customizable text and image watermarks, and save watermark as reusable templates.
* **Wide File Format Support**: Preview common creative file formats, including images (with PSD support), videos, audio, and documents, while allowing any file type to be uploaded and stored.
* **3D Asset Turntable Previews**: Generate interactive 3D model turntable previews and videos for formats like GLB, FBX, OBJ, STL, USD, and DAE using [turntable-renderer](https://docs.shumai.one/using-shumai/3d-asset-support).
* **Office & Document PDF Proxying via Gotenberg**: Convert Word, PowerPoint, Excel, Markdown, HTML, and CSV documents to high-quality PDF proxies for in-browser previewing using [Gotenberg](https://docs.shumai.one/using-shumai/gotenberg).
* **Semantic Search**: Find assets by visual or conceptual meaning using vector embeddings. See [documentation](https://docs.shumai.one/using-shumai/semantic-search).
* **Video Transcription**: Generate timestamped video transcripts locally (currently powered by `whisper-small`) with automatic language detection or language selection, follow playback, click to seek, search text, and edit segments inline. See [documentation](https://docs.shumai.one/using-shumai/transcription).
* **NLE Export & Premiere Pro Plugin (Experimental)**: Export timestamped review comments to your favorite non-linear editor (Premiere Pro XML, DaVinci Resolve EDL, Final Cut Pro, Avid Media Composer) or use the experimental Premiere Pro UXP plugin to import media assets and auto-sync comments directly to sequence timeline markers. See [documentation](https://docs.shumai.one/using-shumai/nle-and-premiere).
* **Built-in MCP Server & CLI**: Connect external AI agents to Shumai via `/mcp` or manage projects, assets, comments, and metadata from the terminal with `shumai-cli`.

But Shumai goes beyond being a Frame.io alternative. With modern models like GPT-Image-2 and Seedance 2.5, AI can already handle a surprising amount of creative work. That means you can create or update videos and images from a simple prompt without having to jump back into Photoshop, Premiere or Houdini. That is why Shumai includes a powerful agent system:

> **AI is optional.** You can use Shumai as a traditional Frame.io alternative and completely ignore the AI features if they aren't useful for your team.

* **Agent as a Team Member**: Mention a context-aware AI agent with `@mentions` directly in asset comments, just like a real teammate.
* **Agent as a One-to-One Assistant**: Chat privately with the agent and ask it to help with tasks.
* **Custom Skills & Tools**: Extend the agent by registering custom scripts, tools, and automation skills.
* **Model Context Protocol (MCP)**: Connect agents to external tools and APIs through remote MCP servers, with OAuth authentication and per-agent MCP access.
* **Isolated Sandbox Execution**: Run agent-submitted scripts safely in a sandboxed environment.
* **AI Metadata Autofill**: Automatically fill in custom metadata for new assets.
* **Resource Quotas**: Set usage limits on AI tokens, costs, and tool execution per member, role, or team-wide, with real-time tracking.

Shumai also brings project management into the creative workflow. A built-in Kanban board helps teams organize tasks, track progress, and collaborate in one place.

The ultimate goal is an **agentic Kanban**, where agents and team members can work together on tasks. This is still a **work in progress**: you can already create tasks for AI agents, but agents cannot act on those tasks yet.

<img width="2880" height="2160" alt="localhost_3000_teams_01M0HQR3EEBS0B46K4FK39X2C8_kanban(1080p-2) (1)" src="https://github.com/user-attachments/assets/cd0648d0-c69a-4398-958b-8d15a33378b0" />



> [!NOTE]
> **Media Processing & Storage:** When uploading media, Shumai always preserves and stores your original raw file. Note that the file size shown in the system represents the original file size and does not include the size of any transcoded files. For all media types (both images and videos), Shumai creates a 300p WebP poster image to serve as the preview in the file list view. Additionally:
> * **For Images:** Shumai generates a high-quality WebP proxy at the exact same resolution as your original file for optimized viewing.
> * **For Videos:** It generates at least one proxy video (depending on your transcoding settings), alongside a sprite image and a small preview video (capped at 1600 frames) to enable fast timeline scrubbing and lightning-quick previews.

Have feedback or ideas? [Share them with us](https://github.com/shumaiOne/shumai/issues/328), and if you find Shumai useful, please give us a ⭐ or recommend Shumai to someone who might find it useful, it really helps!



## Installation

Below is a quickstart guide for running Shumai with local storage. For advanced configuration options (including S3-compatible storage and distributed worker orchestration), see our [Documentation](https://docs.shumai.one/getting-started/overview).

### Option 1: Docker Compose

Docker Compose is the fastest way to get Shumai running. You do not need to clone the repository or install packages manually. Ensure you have [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/) installed, then follow these steps:

1. Create and navigate to a new directory for your configuration and data volumes:
   ```bash
   mkdir shumai && cd shumai
   ```
2. Download your preferred `docker-compose.yaml` configuration based on your needs and available RAM:

   * **Lite (Suggested RAM: 2 GB+)**: Minimal deployment containing Shumai and PostgreSQL database.
     ```bash
     curl -o docker-compose.yaml https://raw.githubusercontent.com/shumaiOne/shumai/main/docker-compose/local/docker-compose.yaml
     ```

   * **With Embedding Server (Suggested RAM: 4 GB+)**: Adds local multimodal semantic search and video transcription powered by `shumaiOne/embedding-server` (`EmbeddingGemma 2 740M` for embeddings, currently `whisper-small` for transcription).
     ```bash
     curl -o docker-compose.yaml https://raw.githubusercontent.com/shumaiOne/shumai/main/docker-compose/local/docker-compose.embedding.yaml
     ```

   * **Full (Suggested RAM: 8 GB+)**: All-in-one setup including `embedding-server`, `turntable-renderer` (3D previews), and `Gotenberg` (document PDF proxying).
     ```bash
     curl -o docker-compose.yaml https://raw.githubusercontent.com/shumaiOne/shumai/main/docker-compose/local/docker-compose.full.yaml
     ```

   > [!NOTE]
   > By default, the Docker Compose setups use CPU software transcoding. If your server has a GPU (NVIDIA NVENC, Intel QuickSync, AMD/Intel VA-API, or Rockchip RKMPP) and you want to enable GPU hardware acceleration, check the [Hardware Transcoding Guide](https://docs.shumai.one/configuration/hardware-transcoding).
3. Configure environment variables:

   * `SITE_URL` sets the public address (e.g. `https://shumai.example.com`) for password resets, notification emails, the MCP resource and the default outbound OAuth callback. Remote MCP OAuth requires HTTPS. Share links use `SITE_URL` when set and otherwise use the browser address. Invitations always use the browser address.
   * Shumai uses Better Auth for authentication. By default, Shumai uses `SITE_URL` as Better Auth’s base URL. Set `BETTER_AUTH_URL` only if authentication uses a different address.
   * `BETTER_AUTH_SECRET`: A random secret key used to sign session cookies, JWTs, and presigned file upload/download URLs (in local storage mode). A default placeholder is included in the template for instant local trials, but **you must generate a unique secret for production or public deployments** (e.g., run `openssl rand -base64 32`).
   * `AWS_ENDPOINT_URL_S3`: By default, `AWS_ENDPOINT_URL_S3` is set to `http://localhost:{SHUMAI_SERVER_PORT}`. When you use local storage (the default storage backend with `STORAGE_BACKEND: local`) and expose Shumai on a remote server, custom domain, or custom host/port combination, set `AWS_ENDPOINT_URL_S3` to the external URL of the server. It is used for file links opened outside the Web UI, such as copied download links, comment exports, API clients, agents and MCP.

     For example, if you change the port mapping in `docker-compose.yaml` from `3000:3000` to `12345:3000` and deploy on a server with IP address `12.34.56.78`, set:

     ```yaml
     AWS_ENDPOINT_URL_S3: http://12.34.56.78:12345
     ```

     This value must be reachable by the people and tools that use those links, and should include the externally exposed port.

     With local storage, the Web UI and share pages upload and download files through the address they were opened on, not through `AWS_ENDPOINT_URL_S3`. If Shumai is behind a reverse proxy, each address must serve `/files/*` and accept your largest upload at `/api/upload/local`, so check the proxy's request size limit.
   * `SHUMAI_SERVER_PORT`: Controls the port the Shumai server listens on. The default is `3000`.
   * **External S3 Storage**: By default, Shumai uses the bundled local storage service in this Docker Compose setup. To use an external S3-compatible storage instead, configure the environment variables for your S3 provider. Here are examples for AWS S3 and Cloudflare R2:

     **AWS S3 Example:**
     ```yaml
     STORAGE_BACKEND: s3
     S3_BUCKET: your-bucket-name
     S3_ACCESS_KEY_ID: your-access-key-id
     S3_SECRET_ACCESS_KEY: your-secret-access-key
     AWS_ENDPOINT_URL_S3: https://s3.us-east-1.amazonaws.com
     ```

     **Cloudflare R2 Example:**
     ```yaml
     STORAGE_BACKEND: s3
     S3_BUCKET: your-bucket-name
     S3_REGION: auto
     S3_ACCESS_KEY_ID: your-access-key-id
     S3_SECRET_ACCESS_KEY: your-secret-access-key
     AWS_ENDPOINT_URL_S3: https://<account-id>.r2.cloudflarestorage.com
     ```

4. Start the services in detached mode:
   ```bash
   docker compose up -d
   ```
5. Open your browser and access Shumai at `http://localhost:3000` (or `http://<your-server-ip>:3000` for remote deployments).

#### **Scaling Transcode Workers (Parallel Processing)**

By default, the Docker Compose deployment transcodes videos one-by-one. This is by design, as video transcoding is compute-intensive and can saturate available CPU or GPU resources.

However, when uploading large batches (e.g., 100+ videos at once) or massive raw camera files that take hours to process and block subsequent uploads, you can scale transcoding throughput across additional machines. Each machine still processes tasks sequentially, but adding more worker instances increases overall parallel capacity.

Shumai makes this seamless with a dedicated [`shumaione/shumai-transcode`](https://hub.docker.com/r/shumaione/shumai-transcode) Docker image:

1. **Connect**: Launch a temporary machine and ensure network access to your PostgreSQL database and storage backend (e.g., S3 or shared storage).
2. **Start the worker**: Run the container with matching database and storage credentials:

   ```bash
   docker run -d --name shumai_transcode_worker \
     -e DATABASE_URL="postgres://shumai:shumai_password@<postgres-host>:5432/shumai_db?sslmode=disable" \
     -e STORAGE_BACKEND="s3" \
     -e S3_BUCKET="your-bucket-name" \
     -e AWS_ENDPOINT_URL_S3="https://s3.us-east-1.amazonaws.com" \
     -e S3_ACCESS_KEY_ID="your-access-key-id" \
     -e S3_SECRET_ACCESS_KEY="your-secret-access-key" \
     shumaione/shumai-transcode:latest
   ```

   The worker will automatically attach to the task queue and begin processing pending transcode jobs in parallel with your primary instance.

3. **Stop anytime**: Once the transcoding backlog finishes (or whenever you no longer need the extra compute), simply stop or remove the worker:

   ```bash
   docker stop shumai_transcode_worker
   ```

   There is no downtime or impact on the main Shumai application.

### Option 2: Docker Compose with native transcoding

Read [Option 1: Docker Compose](#option-1-docker-compose) first. Most settings, including storage and authentication, are the same. This section covers only the differences for native transcoding.

Run the Shumai web server and PostgreSQL with pgvector in Docker, and run the transcoder directly on your host. This setup is designed primarily for Apple silicon Macs because Linux containers on macOS cannot use Apple VideoToolbox for hardware encoding. It also works on Linux and Windows.

#### 1. Start the Shumai web server and pgvector

Install Docker Compose, then create a deployment directory, download the Compose file and start the services. In Windows PowerShell, use `curl.exe` in place of `curl`.

```sh
mkdir shumai
cd shumai
curl -fsSL https://raw.githubusercontent.com/shumaiOne/shumai/main/docker-compose/local/docker-compose.native.yaml -o docker-compose.yaml
docker compose up -d
```

Open [Shumai](http://localhost:3000). PostgreSQL listens on localhost port 5433. The default credentials are public and intended for local testing. Before sharing this deployment, change the database password and authentication secret in both the Compose file and the worker commands.

#### 2. Install the native transcoder

> [!IMPORTANT]
> With local storage (the default), install and start the transcoder in the directory containing `docker-compose.yaml`. Docker creates `./data` automatically. The worker needs read and write access to that same directory. With S3-compatible storage, you can start the worker from any directory as long as both services use the same bucket.

The installers provide a private copy of Jellyfin FFmpeg and FFprobe matching the Docker release and leave your system FFmpeg unchanged.

**macOS and Linux**

On macOS, install Homebrew first so the script can install missing ImageMagick, Poppler, LibRaw and ExifTool utilities. Linux requires glibc. The script uses `apt-get` when available to install missing tools.

```sh
curl -fsSL https://github.com/shumaiOne/shumai/releases/latest/download/install-transcode.sh | \
  DATABASE_URL='postgres://shumai:shumai_password@127.0.0.1:5433/shumai_db?sslmode=disable' \
  BETTER_AUTH_SECRET='qSxs9DxzHDZBbeeTNPEwBuspYwipBqz5Gk5XdBjNhWw=' \
  sh
```

Before running the command, adjust the environment variables to match your `docker-compose.yaml`. Set `BETTER_AUTH_SECRET` to the same value as the web server. In `DATABASE_URL`, use the PostgreSQL username, password and database name from Compose. The worker runs on the host, so use the published PostgreSQL address and port (`127.0.0.1:5433` by default).

**Windows**

Run these commands in PowerShell. The installer uses WinGet when available to install missing media tools. For RAW files without embedded previews, add the folder containing LibRaw’s `dcraw_emu.exe` to `PATH`.

```powershell
$env:DATABASE_URL='postgres://shumai:shumai_password@127.0.0.1:5433/shumai_db?sslmode=disable'
$env:BETTER_AUTH_SECRET='qSxs9DxzHDZBbeeTNPEwBuspYwipBqz5Gk5XdBjNhWw='
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://github.com/shumaiOne/shumai/releases/latest/download/install-transcode.ps1 | iex"
```

#### 3. Choose how to run the transcoder

Press Enter on any platform to select **3**. Keep the terminal open.

| Option | Behavior |
| --- | --- |
| 1 (macOS only) | Start in the background now, at login and after crashes |
| 2 | Run in the background without automatic restarts |
| 3 (default) | Run in the foreground and show logs |
| 4 | Install only |

To skip the prompt, replace the final `sh` in the shell command with `sh -s -- --foreground`, or use `--daemon`, `--install-only` or `--service` (macOS only). When running the downloaded PowerShell script directly, pass `-Mode Foreground`, `-Mode Daemon` or `-Mode InstallOnly`.

If you chose **4**, start the worker manually from the deployment directory. On macOS and Linux, run the following command.

```sh
DATABASE_URL='postgres://shumai:shumai_password@127.0.0.1:5433/shumai_db?sslmode=disable' \
  BETTER_AUTH_SECRET='qSxs9DxzHDZBbeeTNPEwBuspYwipBqz5Gk5XdBjNhWw=' \
  ~/.local/bin/shumai-transcode
```

On Windows, run `& "$env:LOCALAPPDATA\Shumai\bin\shumai-transcode.cmd"` in the PowerShell session where you set the two environment variables above.

#### 4. Verify hardware acceleration

Open **Team Settings → Transcode Settings → Hardware Acceleration**, select **Auto Detect**, and upload a video. Check the encoder name in the worker logs. On a Mac, `h264_videotoolbox` or `hevc_videotoolbox` indicates hardware encoding. Unsupported encodes fall back to software.

#### 5. Stop the transcoder

- **Foreground** — Press Ctrl+C.
- **Background daemon** — Use `shumai-transcode logs` to view logs and `shumai-transcode stop` to stop the worker.
- **macOS login service** — Logs are in `~/Library/Logs/one.shumai.transcode.log`. Run `launchctl bootout gui/$(id -u)/one.shumai.transcode` to stop the service. To disable login startup, remove `~/Library/LaunchAgents/one.shumai.transcode.plist`.

To stop the web server and database too, run `docker compose down` in the deployment directory.

#### 6. Upgrade Shumai

Upgrade the web server and native transcoder together. Stop the transcoder as described in step 5, then run these commands in the deployment directory to pull and start the latest Shumai image.

```sh
docker compose pull shumai
docker compose up -d
```

Rerun the install command from step 2 with your existing settings and choose your usual run mode in step 3. The command downloads the latest installer, which replaces the worker binary automatically. A saved installer targets its original release.

### Option 3: Run from Source (Development)

To set up Shumai locally for development:

1. Clone the repository and install dependencies:
   ```bash
   git clone https://github.com/shumaiOne/shumai.git
   cd shumai
   bun install
   ```
2. Start the `pgvector` database container:
   ```bash
   docker run --name shumai_postgres \
     -e POSTGRES_USER=shumai \
     -e POSTGRES_PASSWORD=shumai_password \
     -e POSTGRES_DB=shumai_db \
     -p 5432:5432 \
     -d pgvector/pgvector:1.0.0-pg18-bookworm
   ```
3. Create a `.env` file at the root of the workspace:
   ```env
   DATABASE_URL=postgresql://shumai:shumai_password@localhost:5432/shumai_db?schema=public
   BETTER_AUTH_SECRET=ySxs7DxzHDZBbeeHNPEwBuspYwipBqz5Gk5XdBjNhWw=
   SITE_URL=http://localhost:3000
   STORAGE_BACKEND=local
   SHUMAI_SERVER_PORT=3000
   AWS_ENDPOINT_URL_S3=http://localhost:3000
   ```
4. Generate i18n translation files:
   ```bash
   bun run i18n:compile
   ```
   > [!TIP]
   > During frontend development, you can run `bun run i18n:watch` in a separate terminal to automatically recompile translation files whenever you edit strings in `packages/webui/messages/`.
5. Apply the database schema migrations:
   ```bash
   bun run db:migrate
   ```
6. Start the local development server:
   ```bash
   bun run dev
   ```

> [!NOTE]
> Looking to install Shumai globally via NPM or your package manager? See our [NPM Installation Guide](https://docs.shumai.one/getting-started/quickstart).

---

## Command Line Interface (CLI)

Shumai provides a Command Line Interface (CLI) tool to manage projects, folders, and assets, upload files/folders, and create new versions directly from your terminal.

Install the standalone CLI on macOS/Linux without Node.js or Bun:

```sh
curl -fsSL https://github.com/shumaiOne/shumai/releases/latest/download/install.sh | sh
```

On Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://github.com/shumaiOne/shumai/releases/latest/download/install.ps1 | iex"
```

The npm installation remains available: `npm install -g @shumai-one/shumai-cli` (Node.js 22.12+).

For more details on installation and usage, see the [CLI Readme](apps/cli/README.md).

## MCP Server

Shumai includes a built-in MCP server at `/mcp`, so external agents such as Claude Code, Cursor, or Kiro can browse and organize your projects with OAuth or an API token. See the [MCP server guide](docs/developer/mcp-server.mdx) for setup.

---

## Contributing

We welcome contributions to Shumai!

**Please [open an issue](https://github.com/shumaiOne/shumai/issues/new) first** to discuss your idea, even if you've already asked your AI agent to implement it in your local instance of Shumai.

A solution that works perfectly for your workflow may need a different approach to benefit the broader community or align with Shumai's design. Discussing it first helps us agree on the problem and the best solution, saving everyone time and unnecessary rework.

When opening an issue, tell us what you're trying to achieve, why it matters, and how you currently work around it. Feel free to share your proposed solution or existing implementation as well.

**Open a pull request directly only if you're confident that your approach is the best solution, aligns with Shumai's design, and will benefit a broad range of Shumai users.**

---

## Community

Thanks to [LINUX DO](https://linux.do/) for providing a community for open-source discussions and feedback.
