# 栖页（GroveRead）PWA 独立验证报告

- **验证日期**：2026-12-25
- **项目路径**：`projects/CasualWork/APP`（本仓库根目录）
- **验证角色**：独立验证者（`verifier`，未修改任何作者源码文件，仅交付本报告）
- **总体结论**：**全部通过（PASS）** — 静态完整性、Service Worker 缓存、图标规格、安全/隐私边界、森屿（GroveDay）协议双向兼容、三端真实 Chrome 浏览器端到端（35/35 项断言全绿）及全窗口视觉审查均无未决缺陷；零控制台报错、零未捕获异常、零 404/5xx。

---

## 1. 静态文件清单与架构合规检查

| 检查项 | 结果 | 证据详情 |
| --- | --- | --- |
| 零构建 / 零外部 CDN 依赖 | PASS | `index.html`、`src/css/*`、`src/js/*`、`sw.js` 无任何外部脚本/样式/字体 CDN 引用；同步模块硬编码直连 `https://api.github.com`（截断 Gist 原文白名单仅含 `https://gist.githubusercontent.com/` 与 `https://api.github.com/`）。 |
| JavaScript 语法检查 | PASS | 全部 15 个 `.js` 文件（14 个 `src/js/*.js` + 根目录 `sw.js`）通过 `node --check`，0 语法错误。 |
| `manifest.json` 与 PWA 图标 | PASS | `manifest.json` UTF-8 JSON 合法（`short_name: "栖页"`, `start_url: "./index.html"`, `display: "standalone"`）；`assets/icons/apple-touch-icon.png` 为真实 `180x180` PNG（41,355 B），`assets/icons/icon-512.png` 为真实 `512x512` PNG（155,002 B），`assets/icons/icon.svg` 为合法 XML 且已视觉核验。 |
| `sw.js` 缓存清单与跨域隔离 | PASS | `CACHE_NAME = 'groveread-cache-v1'`；`ASSETS` 共 22 项，与磁盘全部静态资源 100% 精确一致（缺失 0 项、多余 0 项）；明确跳过非 `GET` 与跨源请求（`reqUrl.origin !== self.location.origin`，绝不拦截/缓存 `api.github.com`）。真实 Chrome 中成功注册并缓存全部 22 项资源。 |
| 本地静态服务脚本 | PASS | `src/scripts/start-local.ps1` PowerShell AST 解析 0 错误；默认端口 `8766`（占用回退 `8789`），支持 `-Port` / `-NoBrowser`，包含 11 种 UTF-8 MIME 类型及根目录前缀路径穿越 `403` 守卫（Windows AppContainer 沙盒内禁止内核 `HttpListener` 绑定，因此 Chrome E2E 期间使用沙盒内临时 Node `http.createServer` 提供静态服务）。 |
| 隐私与仓库清洁度 | PASS | 项目目录内零电子书样本文件（`.epub`/`.txt`/`.pdf` 等）、零个人 Token/暗号泄露；`GroveDay_Program` 全程严格只读零改动，未执行 `git push`。 |

---

## 2. 合成测试样本（Stage 1）

全部临时样本生成于验证者独立沙盒目录，未污染项目仓库：

1. `test_book.epub`（16,228 B）：符合 EPUB 3 / NCX 规范的真实 ZIP 归档（`mimetype` 为真正方法 0 `STORED` 无压缩 20/20 B，其余 9 项为方法 8 `DEFLATE`），含 `META-INF/container.xml`、`OEBPS/content.opf`、`toc.ncx`、`nav.xhtml`、真实 PNG 封面 `cover.png`（360×520）、真实章节内嵌 PNG 插图 `images/inline-leaf.png`（280×160）、3 个中英双语长章节、嵌套目录、跨章节锚点内链 `ch2.xhtml#sec-autumn`，以及 `<script>` / `onclick` XSS 净化探针。
2. `test_gbk.txt`（1,211 B）：真实代码页 936（GBK/GB18030）编码中文小说（已验证 `TextDecoder('utf-8', {fatal:true})` 必报错、GB18030 解码无乱码），含 `序言`、`第一章 清风入林`、`第二章 银杏落叶`、`第三章 静夜听雨`。
3. `test_notes.md`（1,617 B）：UTF-8 Markdown 读书札记，含 `#` / `##` 章节标题、引用块、有序/无序列表、粗体/斜体、行内代码、围栏代码块、分割线及 `<script>` HTML 转义探针。

---

## 3. 真实 Chrome 多端 E2E 验证矩阵（35/35 通过）

测试环境：Google Chrome 159（headless CDP）+ 真实本地 HTTP 服务 + 真实 IndexedDB / Web Crypto（PBKDF2 120,000 + AES-256-GCM）/ Service Worker。

### 3.1 Desktop（`1280×800`）核心链路
- **纯净空书架首屏**：0 本预置示例书、无在线搜书界面、14 个 `window.GroveRead` 模块完整挂载。
- **导入与合法找书说明弹窗**：清晰呈现 iPhone/iPad/桌面导入步骤、4 大合法无 DRM 来源（Standard Ebooks、Project Gutenberg、维基文库、ctext）及私有仓库安全提醒；`Escape` 键关闭正常。
- **三格式真实文件导入**：通过 `<input id="book-file-input">` 一次导入 3 份样本全部成功：
  - EPUB 正确提取书名《松风栖页录 · Grove Tales》、作者 `林清言 / Lin Qingyan`、3 章，封面缩放至 `220×318`（Data URL 仅 7,543 字符，轻量适配 Gist 同步）。
  - GBK TXT 正确无乱码解码中文（0 个 `\uFFFD`），准确拆分为 4 章（`序言` + 第 1–3 章）且目录跳转正常。
  - Markdown 正确分章并渲染引用、列表、粗斜体、围栏代码块；`<script>` 探针完全被转义未执行。
- **书架本地搜索**：按关键词过滤并一键清空恢复 3 本藏书。
- **EPUB 安全净化、分页、内链与内嵌图**：`<script>` 与 `onclick` 被完全剥离；键盘 `ArrowRight`/`ArrowLeft` 流畅翻页；点击内链 `ch2.xhtml#sec-autumn` 精准跳转至第二章；内嵌 `images/inline-leaf.png` 经 Blob URL 完整加载（`naturalWidth > 0`）。
- **活跃阅读计时与 20 分钟温和提醒**：模拟阅读跨过 1,200 秒（20 分钟）阈值时，顶部温和横幅正常展示、圆环更新为 `20/20分 ✓`；2 分钟无操作自动暂停并在新交互后恢复；全程对 `api.github.com` 发起 **0 次**网络请求，证实绝不后台自动写入森屿。
- **阅读统计弹窗**：KPI 卡片（今日 20 分钟、连续 3 天、藏书 3 本）、月度热力图及带 20 分钟虚线参考线的近 14 天 SVG 柱状图全部正常渲染。

### 3.2 iPad 横屏（`1024×768`）双栏纸书与批注持久化
- **双栏摊开书页**：`reader-dual-page` 激活，`column-count: 2`，中央书脊折痕阴影可见，单章分页 `第 1 / 2 页`，顶栏/底栏与正文零重叠。
- **5 套主题与排版实时控制**：`paper` / `parchment` / `bamboo` / `dusk` / `night` 五套背景与配色均即时生效；字体、字号、行距、页边距、段首缩进及「左右分页 ↔ 上下滚动」切换实时生效并保持阅读位置。
- **书签、划线批注、抽屉与 Markdown 导出**：真实文本选区弹出四色划线浮层，创建银杏黄划线并写入中文批注，书签与划线均显示于右侧抽屉对应标签；点击「导出 Markdown 笔记」生成含书名、原句与批注的合法 `.md` 文件（317 B）。
- **全书检索跳转**：在抽屉搜索 `静谧书香独特检索词`，精准命中并一键跳转至第二章高亮闪烁定位。
- **整页刷新持久化**：执行 `Page.reload` 后，3 本书、第二章阅读进度、书签及第一章划线+批注全部从 IndexedDB 完整还原并重新挂载至 DOM。

### 3.3 iPhone（`390×844`）移动端适配
- **书架响应式与零换行**：页面横向零溢出（`scrollWidth <= 390`），顶栏高度 `57px` 单行无换行无遮挡，书架呈整齐双列卡片布局。
- **移动端单栏阅读**：自动切为单栏分页（`isDual: false`, `column-count: 1`），顶栏高度 `51px` 无溢出，顶/底悬浮栏与正文零遮挡，划线批注 `✎` 图标紧贴文字无异常缩进空隙；滚动模式同样横向零溢出。

### 3.4 Mocked `window.fetch` 云同步、安全护栏与森屿双向兼容
- **`GistSync`（私有进度与笔记）**：创建 `public: false` 私有 Gist（`groveread-library-sync.json`）并以 `groveread-e2ee-v1` 加密，密文中零 Token/暗号泄露；错误暗号被中文错误提示明确拒绝；正确暗号可解密并无冲突合并跨设备新增书签与更高今日阅读时长（1,500 秒 / 25 分钟），且保留本地 `localCached: true`。
- **`RepoSync`（私有电子书库安全红线）**：
  - 公开仓库（`private: false`）在连接时即触发**硬拦截**（`安全拦截：目标仓库不是私有仓库（Private）...`），0 次 `PUT` 请求；即便已连接仓库后续变为公开，上传前二次 `verifyPrivateRepo()` 依然硬拦截。
  - 超 20 MB 文件（`20MB + 1B`）被硬拦截并提示仅留本机离线阅读，0 次 `PUT` 请求。
  - 私有仓库（`private: true`）成功上传 `test_book.epub`（16,228 B）至 `books/<sha256>.epub`，模拟另一设备清空本地缓存后下载回传 **100% 逐字节一致**。
- **`GroveDayBridge`（森屿手动联动协议兼容）**：
  - 预置真实 `groveday-e2ee-v1` 加密森屿 Gist（含 `reading`/`exercise`/`sleep`/`mindset` 4 个习惯、当日运动 35 分钟与睡眠 8.5 小时条目、当日原阅读 15 分钟嫩芽与手写备注“早上在地铁读了一章”，以及当日阅读删除墓碑）。
  - 在真实「同步今日阅读到森屿」弹窗内完成内联配置与预览：正确解密原记录、建议时长取最大值 `25 分钟`、保留原手写备注、预览将长成「银杏树（×1.17）」。
  - 点击「确认同步到森屿」后，使用独立复现的森屿参考解密与模型公式核验 PATCH 后的密文：`format === 'groveday-e2ee-v1'`；4 个习惯及运动/睡眠条目 100% 原样保留；`${today}__reading` 状态为 `completed`、树种 `ginkgo`、`value: 25`、原 `createdAt` 与手写备注完整保留、`growthLevel: 1.17` 与 `seed` FNV-1a 哈希与 `GroveDay_Program/src/js/models.js` **逐位一致**；当日阅读墓碑已清除且历史其他墓碑完整保留；本地 `readingLogs` 同步更新 `groveSyncedMinutes: 25`；载荷零凭据泄露。

### 3.5 网络与控制台健康度
- 全程 HTTP 请求 64 次：**0 次 4xx/5xx，0 次资源加载失败**。
- 全程浏览器控制台：**0 条 `console.error`，0 个未捕获异常**。

---

## 4. 验证期间发现并闭环修复的缺陷记录

第一轮端到端与逐图视觉审查共发现 4 项缺陷（均位于 `@reader-engine-ui` 负责的阅读视口模块），报告后作者一次性修复，第二轮回归（35/35）及全部新鲜截图二次视觉复核全部通过：

1. **运行期 `TypeError`（`src/js/reader-view.js`）**：`keydown` 监听器对非 `Node` 目标（如 `window`）调用 `dom.root.contains(e.target)` 抛出异常 -> 已补全 `e.target instanceof Node` 守卫，复测 0 异常且键盘翻页正常。
2. **CSS 选择器优先级覆盖按钮背景（`src/css/reader.css`）**：`.reader-view button { background: none; border: none; }` 优先级 `(0,1,1)` 覆盖了 `.reader-drawer-primary-btn`（导出 Markdown 笔记）、`.reader-search-btn`、`.reader-goal-cta` 等所有单类按钮，导致白字隐身于白底 -> 已改为零优先级 `:where(.reader-view button)`，复测所有主按钮/胶囊按钮/筛选芯片恢复完整视觉对比度（`rgb(78, 128, 91)`）。
3. **顶/底悬浮控制栏遮挡分页正文（`src/css/reader.css`）**：`.reader-stage` 上下内边距不足导致初始打开时顶栏切掉首行标题/文字、底栏压住末行 -> 已增大上下安全内边距（`+70px` / `+96px`，移动端 `+64px` / `+94px`），三端程序化几何边界与截图复核均零重叠。
4. **批注图标 `✎` 继承段落首行缩进（`src/css/reader.css`）**：`mark.reader-hl[data-has-note="1"][data-hl-last="1"]::after` 在缩进段落内产生约 2em 空白间隙 -> 已显式设置 `text-indent: 0`，复测 `getComputedStyle(...,'::after').textIndent === '0px'` 且视觉紧贴自然。

---

## 5. 关键全窗口验证截图清单

全部全窗口验证截图由独立验证者在隔离临时目录内逐张视觉核验（不纳入公开代码仓库）：

- `desktop_empty_shelf.png` — Desktop（1280×800）纯净空书架首屏
- `desktop_shelf_3books.png` — Desktop（1280×800）导入 EPUB / GBK-TXT / Markdown 三本书架
- `desktop_reader_epub.png` — Desktop（1280×800）EPUB 双栏阅读与内嵌银杏插图
- `desktop_stats_modal.png` — Desktop（1280×800）阅读统计弹窗（KPI + 月度热力图 + 14 天趋势）
- `desktop_groveday_sync_modal.png` — Desktop（1280×800）森屿手动同步实时预览弹窗
- `desktop_guide_modal.png` — Desktop（1280×800）导入与合法找书说明弹窗
- `ipad_dual_page_paper.png` — iPad 横屏（1024×768）米纸双栏摊开书页与书脊阴影
- `ipad_dual_page_night.png` — iPad 横屏（1024×768）星夜深墨双栏主题
- `ipad_drawer_highlights.png` — iPad 横屏（1024×768）右侧抽屉划线笔记与 Markdown 导出按钮
- `iphone_shelf.png` — iPhone（390×844）移动端双列书架、无换行顶栏与 20 分钟达标横幅
- `iphone_reader.png` — iPhone（390×844）移动端单栏分页阅读与带批注划线排版
