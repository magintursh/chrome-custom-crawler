/**
 * background.js — Service Worker
 *
 * 核心职责：
 *   1. 读取/监听用户配置（支持多个目标页面）
 *   2. 定时（或启动时）批量打开目标页面
 *   3. 向 content script 发指令提取数据 + 注入 API 拦截器
 *   4. 接收数据并转发到用户服务器
 *   5. 记录抓取历史和捕获历史（含 API 响应体）
 */

// ==================== 常量 ====================
const MAX_HISTORY = 500;
let crawlState = 'idle';
let crawlCaptureCount = 0;

// 分组抓取上下文
let activeGroupContext = null; // { groupId, pushUrl, currentApiMap, isLoop }
let groupResults = {};        // { apiCode: responseBody | [responseBody, ...] }

// ==================== 默认配置 ====================
const DEFAULT_CONFIG = {
  groups: [{ id: 'g_default', name: '默认分组', intervalMinutes: 30, enabled: true, pushUrl: '', targets: [
    { id: 'default', label: '示例站点', url: 'https://example.com', apis: [] }
  ]}],
  enabled: true,
  openInBackground: true
};
const DEFAULT_WAIT_SECONDS = 5;

// ==================== 配置 ====================
async function getConfig() {
  const result = await chrome.storage.sync.get(DEFAULT_CONFIG);
  const config = { ...DEFAULT_CONFIG, ...result };
  // 兼容旧版 targets 格式
  if (!config.groups && config.targets) {
    config.groups = [{ id: 'g_legacy', name: '旧配置', intervalMinutes: null, targets: config.targets }];
    await chrome.storage.sync.set({ groups: config.groups });
  }
  if (!config.groups || config.groups.length === 0) {
    config.groups = [{ id: 'g_default', name: '默认分组', intervalMinutes: null, targets: [] }];
  }
  return config;
}

// ==================== 工具 ====================
function log(lvl, ...args) { (lvl === 'error' ? console.error : lvl === 'warn' ? console.warn : console.log)('[Crawler]', ...args); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function uid() { return Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8); }
function nowISO() { return new Date().toISOString(); }

function matchKeywords(url, kwStr) {
  if (!kwStr?.trim()) return false;
  const kws = kwStr.split(',').map(k => k.trim()).filter(Boolean);
  return kws.length > 0 && kws.some(k => url.toLowerCase().includes(k.toLowerCase()));
}

// ==================== 历史记录 ====================

async function pushHistory(key, entry) {
  try {
    const stored = await chrome.storage.local.get(key);
    let list = stored[key] || [];
    list.unshift({ id: uid(), timestamp: nowISO(), ...entry });
    if (list.length > MAX_HISTORY) list = list.slice(0, MAX_HISTORY);
    await chrome.storage.local.set({ [key]: list });
  } catch (err) { log('error', `写入 ${key} 失败:`, err.message); }
}

async function recordCrawlHistory(entry) { return pushHistory('crawlHistory', entry); }
async function recordCaptureHistory(entry) { return pushHistory('captureHistory', entry); }

// ==================== 数据发送到服务器 ====================
async function sendToServer(data, serverUrl) {
  if (!serverUrl) return { success: false, error: '未配置服务器地址' };
  try {
    const resp = await fetch(serverUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timestamp: nowISO(), source: 'chrome-extension-background', data }),
      mode: 'cors'
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const body = await resp.json().catch(() => null);
    return { success: true, status: resp.status, data: body };
  } catch (err) { return { success: false, error: err.message }; }
}

// ==================== webRequest 监听（仅日志，不写入捕获历史） ====================
// MV3 webRequest 无法获取响应体，所以不作为捕获来源
// 实际捕获由 interceptor (fetch/XHR wrapper) 完成
chrome.webRequest.onCompleted.addListener(
  (details) => {
    getConfig().then(config => {
      if (!config.enabled) return;
      const allKws = new Set();
      for (const g of (config.groups || [])) {
        for (const t of (g.targets || [])) {
          for (const a of (t.apis || [])) {
            if (a.apiKeyword?.trim()) allKws.add(a.apiKeyword.trim());
          }
        }
      }
      if (allKws.size === 0) return;

      const matched = Array.from(allKws).some(k => details.url.toLowerCase().includes(k.toLowerCase()));
      if (matched) {
        log('log', 'webRequest 检测到 API:', details.method, details.statusCode, details.url.substring(0, 100));
        // 仅记录到日志，不写入捕获历史
      }
    }).catch(() => {});
  },
  { urls: ['<all_urls>'] }
);

// ==================== 标签页管理 ====================
async function openTargetTab(url, background = true) {
  // 先记住当前活跃的标签页
  let previousTabId = null;
  if (background) {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    previousTabId = activeTab?.id;
  }

  // 每次创建新标签页，不复用
  const tab = await chrome.tabs.create({ url, active: !background });
  log('log', `新建标签页: ${tab.id} (后台=${background})`);

  // 标记为抓取标签页，tabs.onUpdated 会在页面开始加载时立即注入拦截器
  crawlTabIds.add(tab.id);

  // 如果后台模式，确保切回之前的标签页
  if (background && previousTabId) {
    await chrome.tabs.update(previousTabId, { active: true });
  }

  return { tabId: tab.id, previousTabId };
}

async function closeTargetTab(tabId) {
  crawlTabIds.delete(tabId);
  try {
    await chrome.tabs.remove(tabId);
    log('log', `已关闭标签页: ${tabId}`);
  } catch (err) {
    // 标签页可能已被用户关闭
  }
}

// ==================== 等待页面开始加载目标 URL ====================
/**
 * 创建/复用标签页后，页面可能还在 about:blank。
 * 等待页面真正开始加载目标 URL（status === 'loading'）后再返回，
 * 确保 executeScript 注入到正确的页面而非 about:blank。
 */
function waitForPageLoading(tabId, targetUrl) {
  return new Promise((resolve) => {
    const targetOrigin = (() => { try { return new URL(targetUrl).origin; } catch { return targetUrl; } })();

    const listener = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId !== tabId) return;
      // 页面正在加载 且 不是 about:blank
      if (changeInfo.status === 'loading' && tab.url && !tab.url.startsWith('about:')) {
        // 确认是目标页面
        if (tab.url.includes(targetOrigin) || tab.url === targetUrl) {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      }
    };

    // 先检查当前状态（可能在 addListener 之前就已就绪）
    chrome.tabs.get(tabId).then(tab => {
      if (tab.url && !tab.url.startsWith('about:') && tab.status === 'loading') {
        if (tab.url.includes(targetOrigin) || tab.url === targetUrl) {
          resolve();
          return;
        }
      }
      // 还没就绪，等待
      chrome.tabs.onUpdated.addListener(listener);
    });

    // 超时兜底（5秒后无论如何继续）
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, 5000);
  });
}

// ==================== 向 content script 发指令并等待响应 ====================
function sendToTab(tabId, message, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; resolve(null); }
    }, timeoutMs);

    chrome.tabs.sendMessage(tabId, message).then(resp => {
      if (!settled) { settled = true; clearTimeout(timer); resolve(resp); }
    }).catch(() => {
      if (!settled) { settled = true; clearTimeout(timer); resolve(null); }
    });
  });
}

// ==================== 单个 target 抓取（仅打开页面等待 API 调用） ====================
// API 捕获由 interceptor（tabs.onUpdated 注入）自动完成，写入 captureHistory
async function crawlSingleTarget(target, config) {
  const startTime = Date.now();
  log('log', `--- [${target.label || target.url}] 开始 ---`);

  try {
    // 设置当前 target 的 api 映射表 { keyword: apiCode }
    crawlCaptureCount = 0;
    if (activeGroupContext) {
      const map = {};
      for (const a of (target.apis || [])) {
        if (a.apiKeyword && a.apiCode) map[a.apiKeyword] = a.apiCode;
      }
      activeGroupContext.currentApiMap = map;
    }

    const { tabId } = await openTargetTab(target.url, config.openInBackground);

    const waitMs = DEFAULT_WAIT_SECONDS * 1000;
    log('log', `[${target.label}] 等待 ${DEFAULT_WAIT_SECONDS}s 收集 API 调用...`);
    await sleep(waitMs);

    // 排空 interceptor 队列
    let rawCount = 0;
    try {
      const drainResults = await chrome.scripting.executeScript({
        target: { tabId },
        files: ['drain-interceptor.js'],
        world: 'MAIN'
      });
      rawCount = drainResults[0]?.result || 0;
      log('log', `[${target.label}] drain: ${rawCount} 条原始捕获`);
    } catch (err) {
      log('warn', `[${target.label}] drain 注入失败:`, err.message);
    }

    // 等 content.js 过滤后上报到 background（crawlCaptureCount 在消息处理中累加）
    await sleep(500);

    // 用完就关
    await sleep(500); // 给 postMessage 一点时间飞到 content.js
    await closeTargetTab(tabId);

    const duration = Date.now() - startTime;
    const matchedCount = crawlCaptureCount;
    log('log', `[${target.label}] 完成 (${duration}ms) — 原始 ${rawCount} 条, 匹配 ${matchedCount} 条, 标签页已关闭`);
    return { targetId: target.id, label: target.label, url: target.url, success: true, capturedCount: matchedCount, duration };
  } catch (err) {
    await closeTargetTab(tabId);
    log('error', `[${target.label}] 异常:`, err.message);
    return { targetId: target.id, label: target.label, url: target.url, success: false, capturedCount: crawlCaptureCount, duration: Date.now() - startTime, error: err.message };
  }
}

// ==================== JSONPath 解析器（支持嵌套数组展平） ====================
function jsonPathGet(obj, path) {
  if (!obj || !path) return undefined;
  const parts = path.match(/[\w]+|\[\d+\]/g);
  if (!parts) return undefined;
  return _walkPath(obj, parts);
}

function _walkPath(cur, parts) {
  if (parts.length === 0) return cur;
  const p = parts[0];
  const rest = parts.slice(1);

  if (p.startsWith('[')) {
    const idx = parseInt(p.slice(1, -1), 10);
    if (!Array.isArray(cur) || idx >= cur.length) return undefined;
    return _walkPath(cur[idx], rest);
  }

  if (cur == null || typeof cur !== 'object') return undefined;
  const next = cur[p];

  // 中间遇到数组且还有后续路径 → 展平
  if (Array.isArray(next) && rest.length > 0) {
    return next.flatMap(item => {
      const r = _walkPath(item, rest);
      return (r !== undefined) ? (Array.isArray(r) ? r : [r]) : [];
    });
  }

  return _walkPath(next, rest);
}

// ==================== URL 模板解析 ====================
function applyTemplate(url, vars) {
  return url.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (match, path) => {
    const parts = path.split('.');
    let cur = vars;
    for (const p of parts) {
      if (cur == null || typeof cur !== 'object') return match;
      cur = cur[p];
    }
    return cur != null ? String(cur) : match;
  });
}

// ==================== 单个 target 抓取（处理 paramSource 循环） ====================
async function crawlTargetWithParams(target, config) {
  log('log', `crawlTargetWithParams: label=${target.label}, paramSource=`, JSON.stringify(target.paramSource));
  // 无 paramSource：直接抓取一次
  if (!target.paramSource || !target.paramSource.apiCode) {
    log('log', `crawlTargetWithParams: 无 paramSource，直接抓取`);
    return [await crawlSingleTarget(target, config)];
  }

  const { apiCode, jsonPath } = target.paramSource;
  log('log', `crawlTargetWithParams: apiCode=${apiCode}, jsonPath=${jsonPath}, groupResults keys=`, Object.keys(groupResults));
  const sourceBody = groupResults[apiCode];
  log('log', `crawlTargetWithParams: sourceBody exists=${!!sourceBody}, length=${sourceBody ? sourceBody.length : 0}`);

  if (!sourceBody) {
    log('warn', `[${target.label}] paramSource: apiCode "${apiCode}" 在 groupResults 中不存在，用原始 URL 抓取`);
    return [await crawlSingleTarget(target, config)];
  }

  let extracted;
  try {
    const parsed = JSON.parse(sourceBody);
    extracted = jsonPathGet(parsed, jsonPath);
  } catch (err) {
    log('warn', `[${target.label}] paramSource: JSON 解析或路径提取失败: ${err.message}，用原始 URL 抓取`);
    return [await crawlSingleTarget(target, config)];
  }

  if (extracted === undefined || extracted === null) {
    log('warn', `[${target.label}] paramSource: jsonPath "${jsonPath}" 返回空值，用原始 URL 抓取`);
    return [await crawlSingleTarget(target, config)];
  }

  // 数组：循环
  if (Array.isArray(extracted)) {
    if (extracted.length === 0) {
      log('warn', `[${target.label}] paramSource: 提取的数组为空，跳过`);
      return [];
    }
    log('log', `[${target.label}] paramSource: 数组循环 ${extracted.length} 次`);
    if (activeGroupContext) activeGroupContext.isLoop = true;
    const results = [];
    const origApiMap = activeGroupContext?.currentApiMap || {};
    for (const item of extracted) {
      const resolvedUrl = applyTemplate(target.url, { prev: item });
      log('log', `[${target.label}] 循环 URL: ${resolvedUrl.substring(0, 100)}`);
      if (activeGroupContext) activeGroupContext.currentApiMap = { ...origApiMap };
      const r = await crawlSingleTarget({ ...target, url: resolvedUrl }, config);
      results.push(r);
      await sleep(1000);
    }
    if (activeGroupContext) activeGroupContext.isLoop = false;
    return results;
  }

  // 标量：一次
  const resolvedUrl = applyTemplate(target.url, { prev: extracted });
  log('log', `[${target.label}] paramSource: 标量, URL: ${resolvedUrl.substring(0, 100)}`);
  return [await crawlSingleTarget({ ...target, url: resolvedUrl }, config)];
}

// ==================== 按分组抓取 ====================
async function runGroupCrawl(groupId) {
  const config = await getConfig();
  if (!config.enabled) return;
  const g = (config.groups || []).find(x => x.id === groupId);
  if (!g || !g.targets?.length) return;

  log('log', `========== 分组 [${g.name}] 定时触发, ${g.targets.length} 个目标 ==========`);
  crawlState = 'running';

  // 初始化分组抓取上下文
  activeGroupContext = { groupId, pushUrl: g.pushUrl || '', currentApiMap: {}, isLoop: false };
  groupResults = {};

  for (const t of g.targets) {
    if (!t.url) continue;
    const results = await crawlTargetWithParams(t, config);
    for (const result of results) {
      await recordCrawlHistory({
        targetId: t.id, label: `[${g.name}] ${t.label}`, url: result.url || t.url,
        success: result.success, capturedCount: result.capturedCount || 0,
        duration: result.duration, error: result.error || null
      });
    }
    await sleep(1500);
  }

  // 组装结果并推送
  const apiCodes = Object.keys(groupResults);
  if (apiCodes.length > 0 && g.pushUrl) {
    log('log', `[${g.name}] 组装结果: ${apiCodes.join(', ')}, 推送到 ${g.pushUrl}`);
    const resp = await sendToServer({ group: g.name, results: groupResults }, g.pushUrl);
    log('log', `[${g.name}] 推送:`, resp.success ? 'OK' : resp.error);
  } else if (apiCodes.length > 0 && !g.pushUrl) {
    log('log', `[${g.name}] 未配置推送地址，结果:`, JSON.stringify(groupResults).substring(0, 200));
  }

  activeGroupContext = null;
  groupResults = {};
  crawlState = 'idle';
  log('log', `========== 分组 [${g.name}] 完成 ==========`);
}

// ==================== 批量抓取（立即执行全部） ====================
async function runCrawlTask() {
  const config = await getConfig();
  if (!config.enabled) { log('log', '自动抓取已禁用'); crawlState = 'idle'; return { skipped: true, reason: 'disabled' }; }

  const groups = config.groups || [];
  if (groups.length === 0) { log('warn', '未配置分组'); crawlState = 'idle'; return { skipped: true, reason: 'no groups' }; }

  log('log', `========== 手动抓取 ${groups.length} 个分组 ==========`);
  crawlState = 'running';

  const allResults = [];
  for (const g of groups) {
    if (!g.targets?.length) continue;
    if (g.enabled === false) { log('log', `[${g.name}] 已停用，跳过`); continue; }
    activeGroupContext = { groupId: g.id, pushUrl: g.pushUrl || '', currentApiMap: {}, isLoop: false };
    groupResults = {};
    for (const t of g.targets) {
      if (!t.url) continue;
      const results = await crawlTargetWithParams(t, config);
      for (const result of results) {
        allResults.push(result);
        await recordCrawlHistory({
          targetId: t.id, label: `[${g.name}] ${t.label}`, url: result.url || t.url,
          success: result.success, capturedCount: result.capturedCount || 0,
          duration: result.duration, error: result.error || null
        });
      }
      await sleep(1500);
    }
    const codes = Object.keys(groupResults);
    if (codes.length > 0 && g.pushUrl) {
      log('log', `[${g.name}] 推送到 ${g.pushUrl}: ${codes.join(', ')}`);
      await sendToServer({ group: g.name, results: groupResults }, g.pushUrl);
    } else if (codes.length > 0 && !g.pushUrl) {
      log('log', `[${g.name}] 无推送地址，跳过推送`);
    }
  }

  activeGroupContext = null; groupResults = {};
  const successCount = allResults.filter(r => r.success).length;
  const totalCaptured = allResults.reduce((s, r) => s + (r.capturedCount || 0), 0);
  log('log', `========== 结束: ${successCount}/${allResults.length} 成功, 捕获 ${totalCaptured} 条 ==========`);

  crawlState = 'idle';
  showNotification('抓取完成', `${successCount}/${allResults.length} 页，捕获 ${totalCaptured} 条 API`);
  return { successCount, totalCaptured, results: allResults };
}

// ==================== 通知 ====================
function showNotification(title, msg) {
  chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon48.png', title, message: msg, priority: 1 }).catch(() => {});
}

// ==================== 消息处理 ====================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  switch (message.type) {

    // ---- content script 检测到 interceptor 未安装，请求兜底注入 ----
    case 'REQUEST_INTERCEPTOR_INJECTION':
      {
        const tabId = sender.tab?.id;
        if (tabId) {
          chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            files: ['interceptor-main.js'],
            world: 'MAIN'
          }).then(() => {
            log('log', '兜底注入 interceptor-main.js 到 tab:', tabId);
            sendResponse({ success: true });
          }).catch(err => {
            sendResponse({ success: false, error: err.message });
          });
        } else {
          sendResponse({ success: false, error: '无 tabId' });
        }
      }
      return true;

    // ---- fetch/XHR 拦截器捕获的 API 响应体（唯一写入 captureHistory 的来源） ----
    case 'API_RESPONSE_CAPTURED':
      {
        const p = message.payload || {};
        log('log', `API 捕获 [${p.source}]: ${p.method} ${p.status} ${(p.url || '').substring(0, 80)}`);
        crawlCaptureCount++;

        // 分组抓取中：匹配 URL 找到对应 apiCode，存入 groupResults
        if (activeGroupContext && activeGroupContext.currentApiMap) {
          const map = activeGroupContext.currentApiMap;
          const lower = (p.url || '').toLowerCase();
          for (const [kw, code] of Object.entries(map)) {
            if (lower.includes(kw.toLowerCase())) {
              if (activeGroupContext.isLoop) {
                // 循环模式：累积为数组
                if (!groupResults[code]) groupResults[code] = [];
                groupResults[code].push(p.responseBody || '');
              } else {
                groupResults[code] = p.responseBody || '';
              }
              break;
            }
          }
        }

        recordCaptureHistory({
          source: 'interceptor',
          subSource: p.source,
          url: p.url || '',
          method: p.method || 'GET',
          status: p.status,
          statusText: p.statusText || '',
          responseBody: p.responseBody || '',
          responseHeaders: p.responseHeaders || null,
          responseType: p.responseType || null,
          error: p.error || null,
          count: p.responseBody ? p.responseBody.length : 0,
          summary: `[API响应] ${p.method || 'GET'} ${p.status || 'ERR'} body:${(p.responseBody || '').length} 字节 — ${(p.url || '').substring(0, 80)}`
        });

      }
      // 无需 sendResponse（fire-and-forget）
      return false;

    // ---- 手动执行 ----
    case 'TEST_TARGET':
      {
        log('log', 'TEST_TARGET 收到:', message.target?.label);
        const { target, groupPushUrl, testResults } = message;
        const ctx = { groupId: 'test', pushUrl: groupPushUrl || '', currentApiMap: {}, isLoop: false };
        const prevCtx = activeGroupContext;
        const prevResults = groupResults;
        activeGroupContext = ctx;
        groupResults = testResults || {}; // 使用传入的已有测试结果（支持跨页引用）
        crawlCaptureCount = 0;
        getConfig().then(config => {
          log('log', 'TEST_TARGET 开始抓取:', target.url);
          return crawlTargetWithParams(target, config); // 走 paramSource 解析
        }).then(results => {
          const captured = { ...groupResults };
          activeGroupContext = prevCtx;
          groupResults = prevResults;
          const totalCaptured = results.reduce((s, r) => s + (r.capturedCount || 0), 0);
          log('log', 'TEST_TARGET 完成:', totalCaptured, '条');
          for (const result of results) {
            recordCrawlHistory({
              targetId: target.id, label: '[测试] ' + target.label, url: result.url || target.url,
              success: result.success, capturedCount: result.capturedCount || 0,
              duration: result.duration, error: result.error || null
            });
          }
          sendResponse({ success: true, result: results[0], captured });
        }).catch(err => {
          activeGroupContext = prevCtx;
          groupResults = prevResults;
          log('error', 'TEST_TARGET 失败:', err.message);
          sendResponse({ success: false, error: err.message });
        });
      }
      return true;

    case 'RUN_NOW':
      runCrawlTask().then(r => sendResponse({ success: true, result: r }))
        .catch(err => sendResponse({ success: false, error: err.message }));
      return true;

    // ---- 状态查询 ----
    case 'GET_ALARMS':
      chrome.alarms.getAll().then(alarms => {
        sendResponse(alarms.map(a => ({ name: a.name, scheduledTime: a.scheduledTime, periodMinutes: a.periodInMinutes })));
      });
      return true;

    case 'GET_STATUS':
      getConfig().then(async config => {
        const alarms = await chrome.alarms.getAll();
        const nextTime = alarms.length > 0 ? Math.min(...alarms.map(a => a.scheduledTime)) : null;
        sendResponse({
          enabled: config.enabled,
          targetCount: (config.groups || []).reduce((s, g) => s + (g.targets?.length || 0), 0),
          crawlState: crawlState,
          nextAlarmTime: nextTime
        });
      }).catch(err => sendResponse({ error: err.message }));
      return true;

    // ---- 历史查询 ----
    case 'GET_CRAWL_HISTORY':
      chrome.storage.local.get('crawlHistory').then(d => sendResponse({ success: true, data: d.crawlHistory || [] })).catch(err => sendResponse({ success: false, error: err.message }));
      return true;

    case 'GET_CAPTURE_HISTORY':
      chrome.storage.local.get('captureHistory').then(d => sendResponse({ success: true, data: d.captureHistory || [] })).catch(err => sendResponse({ success: false, error: err.message }));
      return true;

    // ---- 清空历史 ----
    case 'CLEAR_CRAWL_HISTORY':
      chrome.storage.local.set({ crawlHistory: [] }).then(() => sendResponse({ success: true }));
      return true;

    case 'CLEAR_CAPTURE_HISTORY':
      chrome.storage.local.set({ captureHistory: [] }).then(() => sendResponse({ success: true }));
      return true;

    case 'CLEAR_ALL_HISTORY':
      chrome.storage.local.set({ crawlHistory: [], captureHistory: [] }).then(() => sendResponse({ success: true }));
      return true;

    // ---- content script 请求注入 drain 文件 ----
    case 'DRAIN_CAPTURES':
      {
        const tabId = sender.tab?.id;
        if (tabId) {
          chrome.scripting.executeScript({
            target: { tabId },
            files: ['drain-interceptor.js'],
            world: 'MAIN'
          }).catch(() => {});
        }
      }
      return false; // fire-and-forget

    default:
      sendResponse({ success: false, error: '未知消息类型' });
      return false;
  }
});

// ==================== 注入拦截器（仅在抓取/测试的标签页中） ====================
const crawlTabIds = new Set(); // 正在抓取的标签页

async function injectInterceptorToTab(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['interceptor-main.js'],
      world: 'MAIN',
      injectImmediately: true
    });
    log('log', `拦截器注入 tab[${tabId}], ${results?.length || 0} frames`);
  } catch (err) {
    log('warn', `拦截器注入 tab[${tabId}] 失败: ${err.message}`);
  }
  // 同时注入 content.js
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });
  } catch (err) { /* 非致命 */ }
}

// 只对抓取标签页注入拦截器（在页面刚开始加载时立即注入）
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && tab.url && !tab.url.startsWith('about:') && crawlTabIds.has(tabId)) {
    injectInterceptorToTab(tabId);
  }
});

// ==================== 定时任务 ====================
async function setupAlarms(groups) {
  await chrome.alarms.clearAll();
  for (const g of groups) {
    if (g.enabled === false) { log('log', `定时器[${g.name}]: 已停用`); continue; }
    const mins = g.intervalMinutes || 30;
    await chrome.alarms.create('grp_' + g.id, { periodInMinutes: mins });
    log('log', `定时器[${g.name}]: ${mins} 分钟`);
  }
}

chrome.alarms.onAlarm.addListener(a => {
  if (a.name.startsWith('grp_')) {
    const groupId = a.name.slice(4);
    runGroupCrawl(groupId);
  }
});

// ==================== 生命周期 ====================
// 启动/安装时只设置定时器，不自动触发抓取（避免干扰用户正常浏览）
chrome.runtime.onStartup.addListener(() => {
  getConfig().then(c => setupAlarms(c.groups));
});

chrome.runtime.onInstalled.addListener(d => {
  if (d.reason === 'install') { chrome.storage.sync.set(DEFAULT_CONFIG).then(() => chrome.runtime.openOptionsPage()); }
  getConfig().then(c => setupAlarms(c.groups));
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.groups) setupAlarms(changes.groups.newValue);
});

log('log', 'Service Worker 已启动');
