# 栖页（GroveRead）项目工作台入口

本项目位于个人 AI 工作台的 `projects/CasualWork/APP/` 目录，已按工作台 [PROJECT_LAYOUT.md](../../../workflows/PROJECT_LAYOUT.md) 规范组织，接入上级[工作台规则](../../../AGENTS.md)与[项目索引](../../../memory/PROJECTS.md)。

## 新对话接手必读顺序

1. 先读 [README.md](README.md)（项目概览、目录映射、本地运行与三层 GitHub 存储说明）。
2. 再读 [work/design/design_plan.md](work/design/design_plan.md)（全部六项设计定稿、数据模型、同步协议、森屿兼容规则与安全边界）。
3. 核对 [results/verification_summary.md](results/verification_summary.md)（如已生成）与当前仓库状态（`git status -sb`），如有交接文档亦先阅读 `HANDOFF.md`。

## 关键架构与维护红线

1. **零构建、零依赖纯前端 PWA 架构**：
   - 运行在原生 HTML5 + CSS3 + 模块化 Vanilla JS（统一挂载在 `window.GroveRead` 命名空间）+ IndexedDB + Web Crypto API + 纯 JS ZIP/RFC 1951 Inflate/EPUB/TXT/Markdown 解析器 + Service Worker 上。
   - **禁止引入 Node/npm/打包器或任何外部 CDN 依赖**，确保 Windows 本地双击即可运行，且可零构建部署至 GitHub Pages。
2. **根目录入口与 Service Worker 缓存维护规则**：
   - `index.html`、`manifest.json`、`sw.js` 必须保留在项目根目录，保证 GitHub Pages 访问及 Service Worker 全站作用域生效。
   - 任何涉及 `src/` 或 `assets/` 文件的新增、重命名、删除或路径变更，**必须同步更新** `index.html`、`manifest.json`（若涉及图标）和 `sw.js` 中的 `ASSETS` 静态清单，并递增 `sw.js` 的 `CACHE_NAME` 版本号（如 `groveread-cache-v2`）。
   - `sw.js` 仅缓存同源 `GET` 静态资源，**严禁拦截或缓存跨源请求（尤其是 `https://api.github.com`）**。
3. **最高优先级隐私与安全红线**：
   - **公开仓库仅存空白阅读器代码**：若部署至 Public GitHub Pages 仓库，仓库中**严禁提交任何个人 GitHub Token、E2EE 暗号、电子书文件（EPUB/TXT/MD）、真实阅读记录、批注笔记或本机敏感路径**。
   - **私有电子书仓库强校验**：通过 `src/js/sync-repo.js` 上传或下载电子书前，必须通过 `verifyPrivateRepo()` 校验目标仓库 `data.private === true`，非私有仓库一律硬拦截拒绝；单本电子书大小严格限制 `≤ 20 MB`，超大书籍仅留本机离线缓存。
   - **API 白名单与凭据本地化**：所有同步模块仅直连官方 `https://api.github.com`，严禁加入第三方中转或允许通过 URL 参数重定向 API 地址；同步凭据与暗号仅存于浏览器 `localStorage`，严禁写入任何 Gist 或仓库载荷。
   - **与森屿（`GroveDay_Program`）完全解耦且零改动**：**严禁修改** `../GroveDay_Program` 内的任何文件；栖页与森屿的联动**严格手动触发**（用户弹窗预览并确认后才写入森屿私有 Gist 的 `${date}__reading` 条目），绝不后台自动写入，且必须保留森屿既有习惯、打卡与设置完全不变。
   - **与外部隔离工作区严格隔离**：遵循上级工作台隔离红线，严禁对任何外部只读参考工作区执行写、改、删或可能修改 `.git/index` 的命令。
   - **未经用户明确批准严禁 `git push`**：任何情况下不得擅自向远端推送；获批推送前必须复核暂存文件、确认无隐私/书籍泄露并核验目标仓库可见性。
4. **产品纯粹性与交互约定**：
   - **纯粹极简书架**：不预置任何示例书籍、不内置在线找书/爬虫/盗版搜索界面，仅保留本地导入与简明合法找书说明。
   - **温和正向阅读计时**：活跃计时器具备 2 分钟无操作暂停与切后台自动暂停；每日 20 分钟达标仅以柔和横幅提醒并由用户自主决定是否同步到森屿，无惩罚机制。
5. **改后必验证**：
   - 任何源码改动后，通过 `src/scripts/start-local.ps1 -Port 8766 -NoBrowser` 启动本地静态服务，确认桌面端、iPad 横屏双页与手机端均无控制台报错、无 404，并复核静态清单与同步边界。
