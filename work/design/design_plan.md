# 栖页（GroveRead）· 完整设计与架构规格（定稿归档）

> 本文档归档「栖页（GroveRead）」个人森系纸书感 PWA 阅读器的全部六项核心产品决策、模块架构、数据模型、三层 GitHub 同步协议、森屿（GroveDay）协议级兼容规则与安全隐私边界。

---

## 1. 六项核心设计决策

1. **产品定位与森系纸书美学**：
   * 命名为 **「栖页 · GroveRead」**，视觉体系与「森屿（GroveDay）」一脉相承：温润米纸底色（`#f5f1e7`）、森系林绿主色（`#4e805b`）、银杏金点缀（`#e0ad38`）与暖木色调（`#b88240`）。
   * 坚持**纯粹极简书架**：无预置示例书、无在线找书/广告/推荐流，首次打开仅呈现宁静书架引导、导入按钮、云同步恢复入口与简明「导入与合法找书说明」。
2. **零构建、零外部依赖纯前端 PWA 架构**：
   * 采用原生 HTML5 + CSS3 + 模块化 Vanilla JS（统一挂载在 `window.GroveRead` 命名空间），零 npm、零打包器、零外部 CDN，既可通过 Windows 内置 PowerShell/.NET 本地脚本离线运行，也可直接零构建托管于 GitHub Pages。
   * 内置纯 JS ZIP 读取器与 RFC 1951 `inflateRaw` 回退引擎（兼容所有浏览器/iOS Safari），完整离线解析 EPUB 2/3、TXT（自动识别 UTF-8 / UTF-16 / GB18030/GBK 编码与智能章节切分）与 Markdown。
3. **跨终端沉浸式阅读与知识留存体验**：
   * 适配桌面宽屏、iPad 横屏与 iPhone 竖屏，全面处理 iOS `safe-area-inset-*` 适配。
   * 提供 5 套森系阅读主题（米纸 `paper` / 羊皮纸 `parchment` / 护眼竹绿 `bamboo` / 暖昏纸墨 `dusk` / 星夜深墨 `night`）、4 套字体、字号（14–28px）、行距（1.5–2.2）、页边距与首行 2em 缩进实时调节。
   * 支持**CSS 多栏水平分页**（宽屏 `≥900px` 开启 `dualPageOnWide` 时呈现双栏对开纸书与中缝阴影，窄屏单栏）与**纵向平滑滚动**两种阅读模式，辅以点击三区翻页、触摸滑动翻页与键盘快捷键。
   * 内置 4 色森系划线（银杏黄 / 竹叶青 / 樱花绯 / 晴空蓝）、批注、书签、全书搜索与单书 Markdown 笔记导出。
4. **三层 GitHub 隐私存储架构**：
   * **Public GitHub Pages**：仅存空白阅读器前端代码，杜绝任何用户数据与书籍进入公开仓库。
   * **Secret GitHub Gist**（`groveread-library-sync.json`）：同步书目元数据、缩略封面（≤35 KB）、阅读进度、书签、划线批注、阅读统计与设置，支持可选本机 AES-256-GCM 端到端加密。
   * **Private GitHub Repo**（`books/<bookId>.<ext>`）：可选同步 ≤20 MB 电子书二进制文件；连接与传输前强制校验 `private === true`，公开仓库一律硬拦截。
5. **温和活跃阅读计时与个人阅读统计**：
   * 仅在打开书籍、前台可见（`document.visibilityState === 'visible'`）且 2 分钟内有交互（`IDLE_TIMEOUT_MS = 120000`）时累计有效阅读秒数，每 15 秒落盘一次，切后台或静置超时自动暂停。
   * 每日跨过目标（默认 20 分钟）时当日仅温柔弹出一次顶部横幅，不打断阅读；统计面板提供 KPI 卡片、交互式月历热力图与近 14 天 SVG 柱状/趋势图。
6. **严格手动、协议级兼容的森屿（GroveDay）联动**：
   * **零修改 `GroveDay_Program` 源码**，两款应用通过森屿既有私有 Gist（`groveday-forest-sync.json`）解耦互通。
   * **严格手动确认**：阅读器绝不在后台自动改写森屿数据；用户点击顶部 20 分钟阅读圆环或达标横幅进入「同步到森屿」弹窗，实时拉取并预览森屿当日阅读记录，确认时长与小记后再执行写入，并按森屿完全一致的算法生成银杏树或破土嫩芽。

---

## 2. 模块架构与加载顺序

所有脚本按显式顺序在 `index.html` 底部加载，并统一挂载至 `window.GroveRead`：

| 加载序号 | 文件路径 | 全局挂载 / 职责 |
|---|---|---|
| CSS 1 | `src/css/style.css` | 书架、顶部玻璃栏、统计与同步弹窗、移动端安全区与防换行样式 |
| CSS 2 | `src/css/reader.css` | 沉浸式纸书阅读视口、五套阅读主题、双栏纸书分页、划线与抽屉样式 |
| JS 1 | `src/js/models.js` | `GroveRead.Models`：常量（20MB 上限、5 主题、4 字体、4 划线色、默认设置）、日期/格式化工具、FNV-1a 哈希、SHA-256（含纯 JS 回退）及森屿兼容模型函数 |
| JS 2 | `src/js/storage.js` | `GroveRead.Storage`：IndexedDB `GroveReadDB` v1 持久化 + `localStorage`/内存自动回退、无冲突同步合并、JSON 备份与 Markdown 笔记导出 |
| JS 3 | `src/js/crypto.js` | `GroveRead.Crypto`：PBKDF2 (120,000 次, SHA-256) + AES-256-GCM 加密/解密与大文件安全分块 Base64 编解码 |
| JS 4 | `src/js/zip.js` | `GroveRead.Zip`：零依赖 ZIP 解析（EOCD/CD/UTF-8 标志/Data Descriptor/STORED/DEFLATE）+ 原生 `DecompressionStream` 与纯 JS RFC 1951 Inflate 回退 |
| JS 5 | `src/js/parser-epub.js` | `GroveRead.EpubParser`：EPUB 2/3（OPF、NCX/NAV 目录、封面缩略图 ≤35KB、懒加载章节、严格 DOM 清洗、Blob URL 管理与释放） |
| JS 6 | `src/js/parser-txt.js` | `GroveRead.TxtParser`：BOM + 严格 UTF-8 + GB18030/GBK 自动检测、中文/英文章节正则识别、段落分章与 Markdown 安全转义渲染 |
| JS 7 | `src/js/book-engine.js` | `GroveRead.BookEngine`：统一格式识别、基于 SHA-256 的跨设备一致 `bookId` 导入、统一 `BookSession` 章节/内链/全书搜索接口 |
| JS 8 | `src/js/timer.js` | `GroveRead.Timer`：活跃阅读计时器（2 分钟空闲暂停、15 秒落盘、每日一次达标通知） |
| JS 9 | `src/js/stats.js` | `GroveRead.Stats`：阅读汇总 KPI、连续达标天数、月度 0..4 级热力图与近 14 天趋势数据计算 |
| JS 10 | `src/js/sync-gist.js` | `GroveRead.GistSync`：Secret Gist 发现/双向合并/1600ms 防抖同步 |
| JS 11 | `src/js/sync-repo.js` | `GroveRead.RepoSync`：私有 GitHub 仓库强校验、≤20MB 门禁、电子书上传/下载/删除/列举 |
| JS 12 | `src/js/sync-groveday.js` | `GroveRead.GroveDayBridge`：森屿私有 Gist 手动预览与无损合并写入桥接 |
| JS 13 | `src/js/reader-view.js` | `GroveRead.ReaderView`：沉浸阅读 UI、分页/滚动排版、划线批注锚点恢复、目录/书签/笔记/搜索抽屉 |
| JS 14 | `src/js/app.js` | `GroveRead.App`：应用启动编排、Service Worker 注册、导入/云下载/弹窗交互与事件总控 |
| PWA | `manifest.json` / `sw.js` | 应用清单与 `groveread-cache-v1` 网络优先同源缓存（跳过 `api.github.com`） |

---

## 3. 数据模型与本地存储设计

### 3.1 IndexedDB (`GroveReadDB` v1) 对象仓库

| Store 名称 | `keyPath` | 索引 | 用途 |
|---|---|---|---|
| `books` | `id` | — | 书目元数据、轻量封面与当前阅读进度 |
| `bookFiles` | `id` | — | 电子书原始 `ArrayBuffer` 缓存（仅存本机，不进 Gist） |
| `bookmarks` | `id` | `by_bookId` | 书签记录 |
| `highlights` | `id` | `by_bookId` | 文本划线与批注记录 |
| `readingLogs` | `date` | — | 按日（`YYYY-MM-DD`）汇总阅读秒数、涉及书目与森屿同步状态 |
| `meta` | `key` | — | 阅读偏好设置、删除墓碑等元信息 |

> 若浏览器隐私模式或环境不支持 IndexedDB，元数据、笔记与日志自动回退至 `localStorage`，`bookFiles` 回退至会话内存 `Map`。

### 3.2 核心实体 Schema

* **`BookMeta`**：
  * `id`：文件二进制的 **SHA-256 十六进制摘要**（保证在 iPhone、iPad、电脑分别导入同一电子书时获得完全一致的 `bookId`，进度与划线无缝合并）。
  * `{ id, title, author, format ('epub'|'txt'|'md'), fileName, fileSize, coverDataUrl (<=35KB), chapterCount, totalChars, language, addedAt, lastOpenedAt, updatedAt, localCached, cloudPath, cloudSyncedAt, progress }`
  * `progress`：`{ chapterIndex, ratio, pageIndex, charOffset, excerpt, percent, updatedAt }`
* **`Bookmark`**：
  * `{ id, bookId, chapterIndex, chapterTitle, ratio, pageIndex, excerpt, createdAt, updatedAt }`
* **`Highlight`**：
  * `{ id, bookId, chapterIndex, chapterTitle, startOffset, endOffset, text, prefix, suffix, color ('ginkgo'|'bamboo'|'sakura'|'sky'), note, createdAt, updatedAt }`
  * 采用「章节纯文本偏移量 + 前后上下文 `prefix`/`suffix` 引用回退匹配」双锚点定位，确保跨屏幕排版和重新加载后划线准确还原。
* **`ReadingLog`**：
  * `{ date: 'YYYY-MM-DD', seconds, books: [{ bookId, title, seconds }], groveSyncedMinutes, groveSyncedAt, updatedAt }`
* **`Settings`**：
  * `{ appName: '栖页', theme: 'paper', fontFamily: 'serif', fontSize: 18, lineHeight: 1.85, margin: 'medium', pageMode: 'paginated', dualPageOnWide: true, indentFirstLine: true, dailyGoalMinutes: 20, shelfSort: 'recent', updatedAt }`

---

## 4. 同步协议与无冲突合并规则

### 4.1 进度与笔记私有 Gist 同步 (`sync-gist.js`)

* **本地配置键**：`groveread_gist_sync_config_v1`（仅存本地 `localStorage`）。
* **云端载体**：用户账号下的 Secret Gist（`public: false`），固定文件名 `groveread-library-sync.json`。
* **载荷结构（`schemaVersion: 1`）**：
  ```json
  {
    "app": "GroveRead",
    "schemaVersion": 1,
    "exportedAt": "ISO-8601",
    "settings": {},
    "books": [],
    "bookmarks": [],
    "highlights": [],
    "readingLogs": [],
    "deletedBooks": {},
    "deletedBookmarks": {},
    "deletedHighlights": {}
  }
  ```
* **端到端加密信封（可选）**：填写同步暗号后，使用 `PBKDF2(SHA-256, 120000 iterations)` + `AES-256-GCM`（随机 16 字节 `salt` + 12 字节 `iv`）封装为 `{ format: "groveread-e2ee-v1", salt, iv, ciphertext }`。
* **无冲突合并策略（`mergeRemoteSyncPayload`）**：
  1. `books` / `bookmarks` / `highlights`：按 `updatedAt` 取较新记录，并尊重 `deletedBooks` / `deletedBookmarks` / `deletedHighlights` 删除墓碑（较新时间戳胜出）。
  2. `books.localCached`：合并后始终根据本机 `hasBookFile(id)` 重算，绝不被远端设备的缓存状态覆盖。
  3. `readingLogs`：按 `date` 合并，保留 `max(local.seconds, remote.seconds)`、单书秒数取 `max`、保留 `max(groveSyncedMinutes)` 与最新 `groveSyncedAt`，防止多设备阅读时长互相回退。
  4. `settings`：按 `updatedAt` 合并。
* **防抖与排队**：普通变更触发 1600ms 防抖自动同步，并发触发时通过 `pendingResync` 排队顺序执行。

### 4.2 私有仓库电子书本体同步 (`sync-repo.js`)

* **本地配置键**：`groveread_repo_sync_config_v1`（`{ owner, repo, branch, token, verifiedPrivate, lastSyncedAt }`）。
* **远端路径约定**：`books/<bookId>.<ext>`（如 `books/a1b2c3....epub`）。
* **强制私有校验门禁（`verifyPrivateRepo`）**：
  * 请求 `GET https://api.github.com/repos/{owner}/{repo}`；
  * 若返回 `data.private !== true`，立即中断并抛出中文安全拦截提示，拒绝绑定与任何上传行为。
* **体积限制门禁**：拒绝超过 `20 * 1024 * 1024` 字节（20 MB）的电子书上传，给出明确中文提示并保留本机离线阅读。
* **传输方式**：上传采用分块安全 Base64 编码调用 Contents API `PUT`（自动探测已有 SHA）；下载先校验私有仓库，再以 `Accept: application/vnd.github.raw` 拉取二进制（必要时回退至 JSON Base64 或 Git Blobs API），写入本机 IndexedDB 后直接打开阅读。

---

## 5. 森屿（GroveDay）协议级兼容规范

为确保与已有「森屿（GroveDay）」100% 互通且零代码侵入，`sync-groveday.js` 与 `models.js` 严格对齐森屿 `schemaVersion: 1` 线缆协议：

1. **云端目标**：发现并读写森屿既有 Secret Gist 中的 `groveday-forest-sync.json`；若配置了森屿加密暗号，使用 `groveday-e2ee-v1` 信封（同样为 PBKDF2 120,000 次 SHA-256 + AES-256-GCM）。若尚未发现森屿 Gist，则提示用户先在森屿完成一次云同步初始化，绝不擅自创建异常 Gist。
2. **精确一致的哈希与生长算法**：
   * `hashString(str)`：严格使用 FNV-1a 32-bit（初始值 `2166136261 >>> 0`，乘数 `16777619`，最终 `(h >>> 0) / 4294967295`）。
   * 树木随机种子：`seed = hashString("${date}__reading:ginkgo")`。
   * 生长等级 `computeGroveDayGrowthLevel(minutes, threshold = 20)`：
     * 当 `minutes < threshold` 返回 `0`（对应森屿 `status: 'sprout'` 破土嫩芽）；
     * 当 `minutes >= threshold` 返回 `clamp(1.0, 2.3, 1.0 + Math.log(Math.max(1, minutes / threshold)) * 0.77)` 并四舍五入至 2 位小数（对应 `status: 'completed'` 银杏树）。
3. **无损合并写入条目**：
   * 仅更新/新增 `id = "${date}__reading"`（`habitId: 'reading'`，`speciesSnapshot: 'ginkgo'`，继承森屿 `reading` 习惯的 `name`/`unit`/`threshold` 快照及既有 `createdAt`），并清除可能存在的 `deletedEntries[id]` 墓碑。
   * 完整原样保留森屿中所有其他习惯（运动、睡眠、平和心态及自定义习惯）、历史打卡、删除墓碑与设置。
4. **手动两步闭环**：
   * 第一步 `previewTodaySync`：拉取森屿最新当日记录，计算建议时长 `max(森屿已有分钟, 栖页今日分钟)` 与默认小记（优先保留森屿手写小记，为空时自动预填今日所读书名 `阅读《...》`），展示将生长「银杏树」还是「破土嫩芽」。
   * 第二步 `syncTodayToGroveDay`：用户点击确认后再次读取最新 Gist（避免并发覆盖）、写入并重新加密 PATCH，完成后调用 `Storage.markGroveDaySynced(date, finalMinutes)` 记录同步状态。

---

## 6. 安全与隐私边界清单

| 风险面 | 防护机制 |
|---|---|
| 公开仓库泄露书籍或密钥 | Public GitHub Pages 仓库仅包含空白源码；所有 Token/暗号仅存在浏览器 `localStorage`；`sync-repo.js` 强校验 `private === true` |
| 恶意外链或 API 劫持 | 全部云同步模块硬编码 `https://api.github.com`，禁止 URL 参数覆写 API 基址；`sw.js` 跳过一切跨源请求，不缓存任何 GitHub API 响应 |
| 电子书恶意脚本 XSS | `parser-epub.js` 严格剥离 `<script>`/`<iframe>`/`<object>`/`<embed>`/`<link>`/`<style>`、所有 `on*` 事件属性与 `javascript:` 链接；`parser-txt.js` 全部 HTML 实体转义 |
| 内存泄漏（图片 Blob URL） | `parser-epub.js` 追踪每会话创建的所有 Blob URL，关闭书籍时调用 `session.dispose()` 统一 `URL.revokeObjectURL` |
| 本地静态服务越权访问 | `src/scripts/start-local.ps1` 使用标准化完整路径校验（`$FullPath.StartsWith($RootWithSep)` + 拒绝绝对盘符路径），任何路径穿越尝试直接返回 `403 Forbidden` |
| 跨项目误改与误推送 | 严禁触碰 `../GroveDay_Program` 及其他隔离工作区；严禁未经用户明确书面授权执行 `git push` |
