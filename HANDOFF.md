# 栖页（GroveRead）项目交接说明

## 目标与分支

- **目标、输入和预期交付物**：
  - 为用户打造一款零成本、零构建、零广告的个人森系纸书感 PWA 电子书阅读器 **「栖页 · GroveRead」**，适配电脑宽屏、iPad 横屏双页与 iPhone 单手阅读，并支持通过三层 GitHub 隐私架构跨设备同步及与「森屿（GroveDay）」手动联动种下阅读银杏树。
  - **六项已定稿核心设计决策**（详见 [work/design/design_plan.md](work/design/design_plan.md)）：
    1. **森系纸书美学与纯粹书架**：沿用森屿温润米纸（`#f5f1e7`）+ 林绿（`#4e805b`）+ 银杏金（`#e0ad38`）视觉体系；零预置示例书、零在线搜书或广告界面，保留简洁导入引导与合法找书说明。
    2. **零构建零依赖纯前端 PWA**：纯 HTML5 + CSS3 + 模块化 Vanilla JS（`window.GroveRead`）+ IndexedDB（自动回退 `localStorage`/内存）+ Web Crypto API + 纯 JS ZIP/RFC 1951 Inflate/EPUB 2&3/GB18030 TXT/Markdown 解析器 + Service Worker（`groveread-cache-v1`）。
    3. **跨终端沉浸阅读与知识留存**：5 套护眼主题、4 种中文字体、字号/行距/页边距/首行 2em 缩进实时调节；CSS 多栏水平分页（`≥900px` 宽屏支持双栏摊开纸书 + 中缝阴影）与流畅滚动切换；4 色森系划线、批注、书签、全书检索与 Markdown 笔记导出。
    4. **三层 GitHub 隐私存储架构**：Public GitHub Pages 仅存空白代码；Secret GitHub Gist（`groveread-library-sync.json`，可选 `groveread-e2ee-v1` 端到端加密）同步进度与笔记；Private GitHub Repo（`books/<sha256>.<ext>`，单本 `≤20 MB`，连接与传输前强校验 `data.private === true`）可选同步电子书本体。
    5. **温和 20 分钟活跃阅读计时与统计**：前台活跃计时（2 分钟无操作与切后台自动暂停，15 秒落盘），每日达标温柔提醒一次（无惩罚机制），配套 KPI、月度热力图与近 14 天 SVG 趋势图。
    6. **严格手动、协议级兼容的森屿联动**：零修改 `GroveDay_Program` 任何文件；绝不后台自动写入森屿，仅在用户弹窗预览并确认后读写森屿既有私有 Gist（`groveday-forest-sync.json` / `groveday-e2ee-v1`），按完全一致的 FNV-1a 种子与 `computeGroveDayGrowthLevel` 算法更新 `${date}__reading`（银杏树/嫩芽），100% 保留森屿其余习惯与数据。
- **当前可编辑源、已验收交付物和验证证据的相对路径**：
  - 根目录 PWA 与工作台入口：`index.html`、`manifest.json`、`sw.js`、`.gitignore`、`AGENTS.md`、`README.md`、`HANDOFF.md`
  - 可维护样式源码：`src/css/style.css`、`src/css/reader.css`
  - 可维护脚本源码：`src/js/{models,storage,crypto,zip,parser-epub,parser-txt,book-engine,timer,stats,sync-gist,sync-repo,sync-groveday,reader-view,app}.js`
  - Windows 零依赖本地启动脚本：`src/scripts/start-local.ps1`、`src/scripts/start-local.bat`
  - 自制复用图标资源：`assets/icons/{icon.svg,apple-touch-icon.png,icon-512.png}`
  - 设计蓝图归档：`work/design/design_plan.md`
  - 独立验收报告：`results/verification_summary.md`
- **仓库、分支、最后验证的提交**：
  - 独立 Git 仓库位于项目根目录（`APP/.git`），远端 `origin` 为用户明确授权并创建的 `https://github.com/Rootsign1/GroveRead.git`（主分支 `main`，仅包含空白阅读器代码与脱敏文档）。
- **同步状态、远端分支和本机独有材料**：
  - 本地 `main` 已推送并与 `origin/main` 同步；目录内置 `.gitignore` 严格排除 `BOOK/`、`book/`、`books/`、`.epub`/`.pdf`/`.mobi`/`.azw3`/`.txt`/`.local.json`/`.env*`/`secrets/`，确保本机购买的电子书与个人凭据绝不进入代码仓库。
  - 用户后续配置的 GitHub Token、E2EE 暗号及导入电子书均仅存用户本机浏览器或个人私有 Gist/私有仓库，绝不进入程序仓库。

## 执行与协作记录

- **Gemini / Antigravity（总控架构、并发编排与验收闭环）**：
  - 按严格文件所有权切分 6 个实施角色与 1 个独立验收角色协同交付，全程零修改既有 `GroveDay_Program` 及其他隔离工作区：
    - `core-storage`：`src/js/{models,storage,timer,stats}.js`（核心模型、IndexedDB + 回退存储、无冲突同步合并、活跃计时、统计与森屿公式对齐）。
    - `book-parser`：`src/js/{zip,parser-epub,parser-txt,book-engine}.js`（纯 JS ZIP + RFC 1951 Inflate 回退、EPUB 2/3 解析与严格 XSS 清洗、GB18030/UTF-8 TXT 与 Markdown 解析、SHA-256 跨设备一致 `bookId`）。
    - `cloud-sync`：`src/js/{crypto,sync-gist,sync-repo,sync-groveday}.js`（PBKDF2 120,000 + AES-256-GCM、分块 Base64、私有 Gist、强校验私有 Repo 与森屿手动无损桥接）。
    - `reader-engine-ui`：`src/css/reader.css`、`src/js/reader-view.js`（5 主题、iPad 双栏摊开纸书、分页/滚动排版、划线批注双锚点恢复与 4 标签抽屉）。
    - `ui-shell`：`index.html`、`src/css/style.css`、`src/js/app.js`（纯净书架、响应式网格、4 大弹窗、SW 注册与应用总控）。
    - `pwa-infra-docs`：`manifest.json`、`sw.js`、`assets/icons/*`（矢量与 180×180 / 512×512 高清抗锯齿 PNG）、`src/scripts/start-local.{ps1,bat}`、`AGENTS.md`、`README.md`、`work/design/design_plan.md`、`.gitignore`、`HANDOFF.md` 与工作台 `memory/PROJECTS.md` 登记。
    - `verifier`（独立验收者，只读源码）：生成真实 EPUB / GBK-TXT / Markdown 合成测试样本，执行真实 Chrome CDP 三端 E2E、协议与安全测试及逐图视觉审查；第一轮发现并精准定位 4 项阅读器缺陷（见下节），由 `reader-engine-ui` 一次性修复后完成第二轮 35/35 全绿回归，并落盘 `results/verification_summary.md`。

## 本轮改动

- **从 0 到 1 完成「栖页 · GroveRead」PWA 全量源码、资源与文档交付**：
  - 根目录：`index.html`、`manifest.json`、`sw.js`（22 项同源静态资源网络优先缓存，跳过跨源 `api.github.com`）、`.gitignore`、`AGENTS.md`、`README.md`、`HANDOFF.md`。
  - 源码：`src/css/{style,reader}.css`、`src/js/` 下全部 14 个零依赖模块化脚本、`src/scripts/start-local.{ps1,bat}`（默认端口 `8766`，回退 `8789`，含 11 种 UTF-8 MIME 与路径穿越 403 守卫）。
  - 图标：`assets/icons/icon.svg`、`assets/icons/apple-touch-icon.png`（180×180）、`assets/icons/icon-512.png`（512×512）。
  - 归档与索引：`work/design/design_plan.md`、`results/verification_summary.md`，并同步登记至上级工作台项目索引（`../../../memory/PROJECTS.md`）。

## 验证证据与未验证事项

- **已验证事项（详见 [results/verification_summary.md](results/verification_summary.md)）**：
  - **静态与 PWA 合规**：15/15 `.js` 文件 `node --check` 通过；`manifest.json`、`icon.svg`、真实 `180×180` / `512×512` PNG 图标尺寸与视觉复核通过；`sw.js` 22/22 静态清单零缺漏且在真实 Chrome 中完成缓存；`start-local.ps1` PowerShell AST 0 语法错误；零外部 CDN、零书籍/凭据泄露、`GroveDay_Program` 零改动。
  - **三端真实 Chrome CDP 端到端（35/35 全绿，0 控制台错误，0 异常，0 个 404/5xx）**：
    - Desktop（`1280×800`）：纯净空书架、导入与合法找书说明弹窗、EPUB/GBK-TXT/Markdown 导入与 XSS 防护、内链跳转与内嵌 Blob 插图、活跃 20 分钟计时 + 2 分钟空闲暂停（0 次自动请求森屿）、阅读统计热力图与 14 天 SVG 图。
    - iPad 横屏（`1024×768`）：双栏摊开书页与书脊阴影、5 套主题与排版控制、分页/滚动切换、书签、划线批注、全书检索跳转、Markdown 笔记导出与 `Page.reload` IndexedDB 持久化。
    - iPhone（`390×844`）：无横向溢出、单行不换行顶栏、双列响应式书架与单栏分页/滚动阅读。
  - **Mocked `window.fetch` + 真实 Web Crypto 协议与安全验证**：`GistSync` E2EE 加解密/错暗号拒绝/无冲突合并；`RepoSync` 公开仓库（`private: false`）与超 20 MB 文件硬拦截 + 私有仓库逐字节一致上传下载；`GroveDayBridge` 弹窗预览与手动无损写入 `groveday-e2ee-v1`（保留其余习惯与手写小记、逐位对齐森屿 `growthLevel` 与 FNV-1a `seed`、清理当日墓碑）。
- **未验证事项与边界说明**：
  1. **真实 iPhone / iPad Safari「添加到主屏幕」冷启动与离线缓存**：需发布至 HTTPS（如 GitHub Pages）后在真机 Safari 实测主屏图标、安全区手势与断网冷启动。
  2. **用户真实 GitHub 账号线上 API 联调**：端到端测试采用真实 Web Crypto + Mocked `window.fetch` 验证协议与安全门禁，尚未在用户真实 GitHub 账号下执行真实 Secret Gist / Private Repo / 森屿线上 Gist 实测。
  3. **Windows 沙盒外 `HttpListener` 本地服务实跑**：受 Windows AppContainer 沙盒内核限制，Chrome E2E 期间由临时本地 Node HTTP 服务承载静态文件；用户本机普通环境下双击 `src/scripts/start-local.bat` 的实际端口绑定与浏览器拉起待本机首次启动确认。

## 可复用的修正（沉淀经验）

1. **组件子树内的按钮重置必须使用零优先级 `:where()`**：`src/css/reader.css` 初始使用 `.reader-view button { background: none; border: none; }`（优先级 `(0,1,1)`），导致所有单类按钮（如 `.reader-drawer-primary-btn`、`.reader-search-btn`、`.reader-goal-cta`）的背景与边框被覆盖而变成白底白字；修正为 `:where(.reader-view button)` 后所有按钮样式正常生效。今后凡对组件作用域内原生标签做重置，一律采用 `:where(...)`。
2. **全局 `window` 事件监听调用 `Node.contains` 前必须校验 `instanceof Node`**：`src/js/reader-view.js` 在 `window` 级 `keydown` 监听中直接调用 `dom.root.contains(e.target)`，当事件目标为 `window`（非 `Node`）时抛出 `TypeError`；修正为先判断 `e.target instanceof Node`（及 `document` 情形）后再调用 `.contains()`。
3. **段首缩进段落内的 `inline-block` 伪元素必须显式归零 `text-indent`**：阅读正文开启 `.reader-indent p { text-indent: 2em; }` 后，划线末尾 `::after` 批注徽标（`display: inline-block`）会继承 `2em` 缩进而产生约 36px 空白间隙；显式设置 `text-indent: 0` 后视觉紧贴文字。
4. **私有 GitHub 仓库二进制同步必须在「绑定」与「每次上传/下载」双节点强校验 `data.private === true`**：防止仓库绑定后被手动改公开导致个人电子书意外公开泄露；`src/js/sync-repo.js` 已在 `connect` 与每次 `uploadBook`/`downloadBook`/`deleteBook`/`listRemoteBooks` 前执行二次校验并支持强制熔断。

## 下一步

1. **本机试运行**：
   - 双击 [`src/scripts/start-local.bat`](src/scripts/start-local.bat)（或命令行运行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\src\scripts\start-local.ps1 -Port 8766`），在桌面浏览器访问 `http://localhost:8766/` 导入自己的 EPUB / TXT / Markdown 电子书体验书架、双页排版、划线批注与 20 分钟计时。
2. **按需部署上线（仅在用户明确决定后执行）**：
   - 如需在 iPhone / iPad 上跨设备使用，可先复核 `git status` 确认无任何书籍或密钥文件，再经用户明确授权初始化 Git 并推送空白阅读器代码至个人新建的 Public GitHub Pages 仓库，并在 iPhone / iPad Safari 执行「添加到主屏幕」验证冷启动。
3. **配置三层私有云同步与森屿联动**：
   - 在应用内打开「多设备云同步与私有书库」：
     - **进度与笔记**：粘贴仅含 `gist` 权限的 PAT（可直接复用森屿密钥）及可选 E2EE 暗号；
     - **电子书本体（可选）**：新建一个 **Private** GitHub 仓库并生成仅授权该单仓 `Contents: Read and Write` 的 Fine-grained PAT 完成绑定；
     - **森屿手动联动**：点击顶部 20 分钟阅读圆环打开「同步到森屿」弹窗，勾选复用 Gist 密钥并填入森屿暗号（如有），预览确认后手动种下当日阅读银杏树。
