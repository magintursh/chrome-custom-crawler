# 🕷️ 自定义数据抓取器 (chrome-custom-crawler)

Chrome 扩展 — 按分组管理目标页面，自动捕获匹配的 fetch/XHR 响应数据，按 apiCode 组装后推送到自建服务器。

## 功能

- 📁 **分组管理** — 按分组组织页面，每组独立设置抓取间隔和推送地址
- 🔍 **API 拦截** — 自动包装页面 fetch/XHR，捕获匹配关键词的请求和响应体
- 📡 **组装推送** — 每组抓取完成后，按 apiCode 组装结果，POST 到分组推送地址
- ⏰ **独立定时** — 每个分组独立设置抓取间隔，互不干扰
- 🚀 **后台静默** — 后台打开标签页，用完自动关闭，不干扰正常浏览
- 📊 **历史记录** — 抓取执行历史 + API 捕获记录，响应体可展开查看
- ⚙️ **全幅配置页** — 左侧分组 + 右侧页面配置，全局配置弹窗

## 项目结构

```
chrome-custom-crawler/
├── manifest.json           # MV3 清单
├── background.js           # Service Worker — 定时任务、标签页管理、API 拦截注入、数据组装推送
├── content.js              # Content Script — 关键词过滤、API 捕获上报
├── drain-interceptor.js    # 注入到 MAIN world 的队列排空脚本（executeScript 文件注入）
├── interceptor-main.js     # fetch/XHR 包装器（注入到 MAIN world，不受页面 CSP 限制）
├── interceptor-init.js     # [未使用] 早期 document_start 注入方案（已被 tabs.onUpdated 替代）
├── options.html            # 全幅配置页面
├── options.js              # 配置页逻辑 — 分组增删改、页面配置、历史查看
├── options.css             # 配置页样式
├── popup.html              # 工具栏弹出窗口
├── popup.js                # 弹出窗口逻辑
├── icons/                  # 扩展图标
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── README.md
```

## 安装

1. 打开 Chrome → `chrome://extensions/`
2. 开启 **"开发者模式"**
3. 点击 **"加载已解压的扩展程序"** → 选择本项目文件夹
4. 安装完成后自动弹出配置页面

## 配置

### 分组管理

左侧栏管理分组：
- **新建分组** — 点击 `+ 新建分组`，自动进入改名
- **选择分组** — 点击分组行，右侧显示该分组的页面
- **改名** — 双击分组名编辑
- **设置间隔** — 点击间隔徽章（`30m` / `默认`），输入分钟数
- **删除** — hover 出现 ✕ 按钮

### 页面配置

每个页面包含：
- **页面名称** — 便于识别
- **URL** — 目标页面完整地址
- **API 配置** — 可添加多组 apiCode + 关键词对：
  - `apiCode` — 英文字母+数字+下划线，作为结果组装的 key
  - `API 关键词` — 单个关键词，URL 中包含此关键词的 fetch/XHR 才会被捕获

### 分组推送

每组顶部配置 **推送地址**，抓取完成后会将所有页面的捕获结果按 apiCode 组装为 JSON 并 POST：

```json
{
  "group": "体育赛事",
  "results": {
    "match_result": "{ ... API 响应 ... }",
    "match_detail": "{ ... API 响应 ... }"
  }
}
```

### 全局配置（顶栏 ⚙ 全局按钮）

| 设置 | 说明 |
|------|------|
| 后台打开标签页 | 开启后抓取时不抢焦点，用完自动关闭 |
| 后台打开标签页 | 开启后抓取时标签页不抢焦点，用完自动关闭 |

### 顶栏开关

| 控件 | 说明 |
|------|------|
| 启用开关 | 位于顶栏，切换后即时生效，无需保存 |
| 立即执行 | 手动触发所有分组的抓取 |
| 状态标识 | `⏸ 待机` / `⏳ 执行中`（动画） |
| 倒计时 | `mm:ss` 格式，距最近一次分组定时触发的时间 |

## 使用

- 保存配置后，每个分组按自己的间隔自动触发
- 点击 **"立即执行"** → 遍历所有分组 → 每个分组的页面按序号顺序打开 → 等 5 秒收集 API → 组装结果 → 推送到该分组的推送地址
- 在 `chrome://extensions/` → 点击 "Service Worker" 查看后台日志

## 捕获记录

「捕获记录」Tab 展示所有匹配 API 关键词的 fetch/XHR 记录：

| 列 | 说明 |
|----|------|
| 时间 | 捕获时间 |
| 来源 | Fetch / XHR |
| URL | 请求地址（可点击打开） |
| 摘要 | 请求摘要 |
| 方法 | GET / POST 等 |
| 状态 | HTTP 状态码 |
| 大小 | 响应体大小（如 5.3KB） |

点击行展开 → 白底代码块显示完整响应 JSON。

## 抓取历史

「抓取历史」Tab 展示每次抓取执行记录，包含页面、API 数量、状态、耗时等信息。

## 技术实现

### API 拦截原理

```
tabs.onUpdated (status='loading')
  → chrome.scripting.executeScript({ files: ['interceptor-main.js'], world: 'MAIN', injectImmediately: true })
  → 在页面 JS 执行前包装 window.fetch 和 window.XMLHttpRequest
  → 捕获响应 → 存入 __crawlerCapturesV2 队列
    ↓
content.js drain 轮询 → 读队列 → 关键词过滤 → 上报 background
    ↓
background → 写入 captureHistory → 匹配 apiCode → 存入 groupResults → 组装推送
```

### 三层保障

1. `tabs.onUpdated` + `executeScript(world:'MAIN', injectImmediately:true)` — 最可靠，浏览器保证在页面脚本前执行
2. 文件注入（`interceptor-main.js` / `drain-interceptor.js`）— 不受页面 CSP 限制
3. `interceptor-main.js` 内置 `__crawlerV2Installed` 守卫 — 安全重复注入


## 注意事项

| 事项 | 说明 |
|------|------|
| **CORS** | 推送目标服务器需配置 `Access-Control-Allow-Origin` |
| **登录态** | 先在浏览器登录目标网站，扩展会复用 Cookie |
| **CSP** | 使用文件注入方式不受页面 Content Security Policy 限制 |
| **合法性** | 遵守目标网站的 robots.txt 及服务条款 |

## 调试

1. **Service Worker 日志** — `chrome://extensions/` → 点击 "Service Worker"
2. **目标页面日志** — DevTools → Console
3. **配置页日志** — 右键选项页 → 检查 → Console

## 技术栈

- Manifest V3
- Service Worker + chrome.alarms（分组独立定时）
- chrome.tabs + chrome.scripting.executeScript（MAIN world 注入）
- chrome.storage.sync（配置）/ chrome.storage.local（历史）
- Content Script（关键词过滤 + 队列排空）
