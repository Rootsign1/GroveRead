# 栖页（GroveRead）· 个人森系纸书感 PWA 阅读器

一款**零成本、零构建、零广告、离线优先**的森系个人电子书阅读器 PWA，适配电脑宽屏、iPad 横屏双页纸书与 iPhone 单手阅读；支持通过**个人私有 GitHub Gist / 私有 GitHub 仓库**跨设备同步阅读进度、批注笔记与电子书本体，并支持**手动一键联动「森屿（GroveDay）」**种下每日阅读银杏树。

* **在线访问地址（GitHub Pages）**：https://rootsign1.github.io/GroveRead/
* **项目文档入口**：[HANDOFF.md](HANDOFF.md) · [AGENTS.md](AGENTS.md) · [完整设计与架构蓝图](work/design/design_plan.md) · [验证报告](results/verification_summary.md)

---

## 核心特性

* **纯净极简书架**：无示例书占位、无在线书城或广告干扰，打开即专属书架，支持本地搜索、状态筛选与排序。
* **零依赖多格式解析**：纯原生 JS 实现 ZIP/RFC 1951 解压、EPUB 2/3 解析（目录、封面压缩、插图、内链与严格 XSS 清洗）、TXT（自动识别 UTF-8 / UTF-16 / GB18030/GBK 中文编码与章节切分）与 Markdown 解析。
* **森系纸书阅读体验**：5 款护眼主题（米纸 / 羊皮纸 / 护眼竹绿 / 暖昏纸墨 / 星夜深墨）、4 种中文字体、字号/行距/页边距/首行缩进可调；支持**仿真分页（iPad/桌面宽屏 `≥900px` 双栏对开纸书 + 中缝阴影）**与**流畅滚动**自由切换。
* **划线批注、书签与全书搜索**：4 色森系荧光划线（银杏黄 / 竹叶青 / 樱花绯 / 晴空蓝）、随手批注、书签管理、全书关键词检索，并支持一键导出 Markdown 读书笔记。
* **温和 20 分钟活跃计时与森屿手动联动**：仅在阅读页前台且活跃时计时（2 分钟无操作或切后台自动暂停）；达标后柔和提示，由用户**手动预览并确认**后才将今日阅读时长同步至「森屿（GroveDay）」生长银杏树或嫩芽。

---

## 目录结构与工作台规则映射

本项目遵循工作台 [PROJECT_LAYOUT.md](../../../workflows/PROJECT_LAYOUT.md) 归置规范，同时满足 GitHub Pages 与 PWA 的根目录入口要求：

| 相对路径 | 对应规范用途 | 说明 |
|---|---|---|
| `index.html`、`manifest.json`、`sw.js` | 工具要求的根目录入口配置 | 应用主页、PWA 应用清单与离线缓存 Service Worker（`groveread-cache-v1`） |
| `AGENTS.md`、`README.md` | 项目根目录规范文档 | 工作台接手规则与项目总览 |
| `src/css/` | `src/` 可维护源码 | `style.css`（书架与弹窗森系样式）、`reader.css`（沉浸纸书阅读视口与五主题样式） |
| `src/js/` | `src/` 可维护源码 | 14 个零依赖模块化脚本（数据与统计：`models.js`、`storage.js`、`timer.js`、`stats.js`；解析引擎：`zip.js`、`parser-epub.js`、`parser-txt.js`、`book-engine.js`；加密与云同步：`crypto.js`、`sync-gist.js`、`sync-repo.js`、`sync-groveday.js`；视图与应用：`reader-view.js`、`app.js`） |
| `src/scripts/` | `src/` 工具与启动脚本 | Windows 零依赖 PowerShell/.NET 本地静态服务器（`start-local.ps1`、`start-local.bat`） |
| `assets/icons/` | `assets/` 自制复用图形资源 | PWA 矢量图标 `icon.svg`、iOS 主屏图标 `apple-touch-icon.png`（180×180）、高清图标 `icon-512.png`（512×512） |
| `work/design/` | `work/` 设计归档文档 | `design_plan.md`（六大产品决策、数据结构、同步协议、森屿兼容规格与安全边界） |
| `results/` | `results/` 验证报告与证据 | `verification_summary.md`（多端视口、解析引擎、计时与安全门禁独立验收记录） |

---

## 本地运行与 iOS / iPadOS 安装

### 1. Windows 本地运行（零依赖）

* **双击启动**：直接双击 [`src/scripts/start-local.bat`](src/scripts/start-local.bat)，自动调用系统自带 PowerShell/.NET 启动服务并打开默认浏览器（默认端口 `8766`，冲突时自动回落至 `8789`）。
* **命令行启动（不自动弹窗）**：
  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File .\src\scripts\start-local.ps1 -Port 8766 -NoBrowser
  ```
* 访问 `http://localhost:8766/` 即可使用完整 PWA 功能（含 Service Worker 离线缓存与 IndexedDB 持久化）。

### 2. iOS / iPadOS「添加到主屏幕」

1. 将本应用通过 GitHub Pages（或局域网 HTTPS）打开；
2. 在 **Safari** 中访问你的栖页网址；
3. 点击工具栏 **「分享」** 按钮 → 选择 **「添加到主屏幕」** → 确认名称 **「栖页」** 并点击 **「添加」**；
4. 之后即可像原生 App 一样独立全屏运行，支持断网离线阅读本地缓存书籍；在 iPad 上将书籍存入「文件」App / iCloud Drive 或通过隔空投送传入后，点「导入电子书」即可加入书架。

---

## 三层 GitHub 隐私存储架构

栖页将「应用代码」「个人阅读数据」「个人电子书文件」物理拆分为三层，彻底杜绝个人书籍或隐私意外公开：

| 层级 | 托管位置 | 存放内容 | 隐私与安全保障 |
|---|---|---|---|
| **第一层：应用前端** | **Public GitHub Pages 仓库** | 仅空白阅读器静态代码（HTML/CSS/JS/图标） | 零书籍、零笔记、零 Token、零用户数据，免费全球 HTTPS 访问与 PWA 更新 |
| **第二层：进度与笔记同步** | **个人 Secret（私有）GitHub Gist** | `groveread-library-sync.json`（书目元数据、≤35KB 缩略封面、阅读进度、书签、划线批注、每日阅读记录、设置与删除墓碑） | 仅需 `gist` 权限 PAT，可选本机 **AES-256-GCM + PBKDF2** 端到端加密（`groveday`/`groveread-e2ee-v1`）；可同时**手动桥接**森屿私有 Gist（`groveday-forest-sync.json`） |
| **第三层：电子书云书库（可选）** | **个人 Private（私有）GitHub 仓库** | `books/<sha256>.<ext>` 电子书二进制文件（**单本 ≤ 20 MB**） | 建议使用仅授权该单个私有仓库 `Contents: Read and Write` 的 Fine-grained PAT；每次连接与上传前**强制调用 GitHub API 校验 `private === true`**，非私有仓库硬拦截拒绝；超 20 MB 书籍仅存本机离线阅读，进度与笔记仍正常走第二层同步 |

> **离线与备份兜底**：即使不配置任何 GitHub 同步，栖页也可 100% 本地离线使用，并随时支持全量 JSON 备份导出/导入及单本书 Markdown 笔记导出。

---

## 合法与安全的电子书来源建议

为保护个人隐私与设备安全、尊重作者版权，请勿从不明弹窗或盗版聚合站下载带恶意脚本的文件。推荐通过以下合法无 DRM 渠道获取 EPUB / TXT / Markdown 电子书：

* **Standard Ebooks**（`standardebooks.org`）：高排版品质的英文公版名著精校 EPUB。
* **Project Gutenberg**（`gutenberg.org`）：涵盖多语种的经典公版电子书库（提供 EPUB / UTF-8 TXT）。
* **维基文库（Wikisource）** 与 **中国哲学书电子化计划（ctext.org）**：中文古典文献、史书与已入公版领域的中文名著。
* **正版无 DRM 书店与高校图书馆资源**：支持自由导出 EPUB/TXT 的正版电子书平台、个人合法购买的 DRM-free 书籍、开源技术书及个人 Markdown 学习笔记。
