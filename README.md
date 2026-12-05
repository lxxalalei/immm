# immm

协同即时通讯（IM）与任务/智能体平台全栈项目，包含两个核心子目录：

- `HXIM/` — 飞书风格企业协同桌面端与 Web 客户端（Electron + React + TypeScript + Tailwind + Card V2 渲染）
- `multica/` — Multica 后端服务（Go + PostgreSQL + SSE 实时通道 + 声明式 Card V2 模板引擎）、Web 后台（Next.js）、智能体与本地 Daemon 运行时

## 快速启动

1. **后端与 Web 后台 (`multica/`)**：参考 `multica/.env.example` 配置 `.env` 中的数据库连接，运行数据库迁移并启动 Go 服务端（`:8080`）与 `@multica/web`（`:3100`）。
2. **IM 客户端 (`HXIM/`)**：在 `HXIM/` 中安装依赖后执行 `npm run dev` 启动 Vite（`:5173`）与 Electron 客户端。
