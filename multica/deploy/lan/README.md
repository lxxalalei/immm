# 内网团队试用一键部署指南（Windows / macOS / Linux）

本目录提供了一套 **开箱即用、同域单入口** 的内网部署方案，通过 **Nginx** 将三个组件汇总到同一个内网地址下：

| 路径 | 指向服务 | 用途 |
| :--- | :--- | :--- |
| `/im/` | `HXIM/dist/`（静态文件） | 同事日常使用的 IM 群聊、卡片交互与智能体对话 |
| `/` | Multica Web（`127.0.0.1:3100`） | 工作区后台、智能体/模型配置、卡片模板 Studio、外部推送通道管理 |
| `/api/`、`/v1/`、`/ws`、`/uploads/` | Go 后端（`127.0.0.1:8080`） | 所有接口、SSE 实时消息流、WebSocket 与文件存储 |

---

## 一、Windows 上部署（推荐 PowerShell）

### 1. 前置准备
1. 已安装 PostgreSQL、Go、Node.js + pnpm（确保 `multica\.env` 中已配好 `DATABASE_URL`）。
2. 安装 **Windows 版 Nginx**：
   - 可执行 `winget install -e --id NginxInc.nginx`（或从 [nginx.org](https://nginx.org/en/download.html) 下载解压到 `C:\nginx\` 或 `deploy\lan\nginx\`）。

### 2. 启动与停止
```powershell
# 进入 multica 目录后执行：
# 1.（可选）按需自定义端口或域名
Copy-Item deploy\lan\lan.env.example deploy\lan\lan.env

# 2. 一键迁移数据库、编译 Go (server.exe)、构建 Web 与 HXIM，并拉起全部服务
.\deploy\lan\start-lan.ps1

# 后续仅重启（跳过编译）：
.\deploy\lan\start-lan.ps1 -SkipBuild

# 3. 停止全部服务
.\deploy\lan\stop-lan.ps1
```

> **Windows 防火墙放行**：如果同事电脑访问 `http://<你的Windows局域网IP>:8088/im/` 超时，请以管理员身份运行：
> ```powershell
> New-NetFirewallRule -DisplayName "HXIM-LAN-8088" -Direction Inbound -Protocol TCP -LocalPort 8088 -Action Allow
> ```

> **Windows 同事桌面端小技巧**：同事用 Chrome 或 Edge 打开 `http://<内网IP>:8088/im/` 后，点浏览器地址栏右侧的 **「安装应用 / 安装站点」**，就能直接作为独立桌面窗口固定到 Windows 任务栏，省去额外打包 `.exe`。

---

## 二、macOS / Linux 上部署（Bash）

1. 安装 Nginx：`brew install nginx`（macOS）或 `sudo apt install -y nginx`（Ubuntu/Debian）。
2. 启动服务：
   ```bash
   cp deploy/lan/lan.env.example deploy/lan/lan.env   # 可选
   ./deploy/lan/start-lan.sh
   # 仅重启不重编：
   ./deploy/lan/start-lan.sh --skip-build
   # 停止：
   ./deploy/lan/stop-lan.sh
   ```

---

## 三、启动后会输出两个访问地址

- **发给同事的 HXIM 群聊端**：`http://<内网IP>:8088/im/`
- **你管理的后台入口**：`http://<内网IP>:8088/hxim-lab/settings?tab=hxim-connectors`
