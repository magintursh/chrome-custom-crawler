/**
 * content.js — Content Script (isolated world, document_end)
 *
 * 职责：
 *   1. 接收 MAIN world 发来的 postMessage（API 捕获数据）
 *   2. 按 API 关键词过滤后上报 background
 *   3. 请求 background 注入 drain-interceptor.js 来读取捕获队列
 *
 * fetch/XHR 拦截：interceptor-init.js (document_start) + tabs.onUpdated 注入
 * 队列排空：background 注入 drain-interceptor.js（文件注入，不受 CSP 限制）
 */

(function () {
  'use strict';

  const TAG = '[Crawler-Content]';
  function log(l, ...a) { (l === 'error' ? console.error : l === 'warn' ? console.warn : console.log)(TAG, ...a); }

  // ==================== 去重 ====================
  const reportedKeys = new Set();

  // ==================== 关键词 ====================
  let _cachedKeywords = null;
  let _cacheTime = 0;

  async function getApiKeywords() {
    const now = Date.now();
    if (_cachedKeywords && now - _cacheTime < 30000) return _cachedKeywords;
    const config = await chrome.storage.sync.get(null);
    const groups = config.groups || [];
    const kwSet = new Set();
    for (const g of groups) {
      for (const t of (g.targets || [])) {
        for (const a of (t.apis || [])) {
          if (a.apiKeyword?.trim()) kwSet.add(a.apiKeyword.trim());
        }
      }
    }
    _cachedKeywords = Array.from(kwSet);
    _cacheTime = now;
    return _cachedKeywords;
  }

  function matchesUrl(url, keywords) {
    if (!keywords.length) return false;
    const lower = url.toLowerCase();
    return keywords.some(k => lower.includes(k.toLowerCase()));
  }

  // ==================== 上报（只上报匹配关键词的） ====================
  async function reportOne(payload) {
    const key = `${payload.url}|${payload.method}|${payload.status}|${payload.timestamp}`;
    if (reportedKeys.has(key)) return;
    reportedKeys.add(key);

    const keywords = await getApiKeywords();
    if (!matchesUrl(payload.url, keywords)) return; // 不匹配，静默丢弃

    log('log', `上报 [${payload.source}]: ${payload.method} ${payload.status} ${payload.url.substring(0, 100)}`);
    chrome.runtime.sendMessage({
      type: 'API_RESPONSE_CAPTURED',
      payload: payload
    }).catch(() => {});
  }

  // ==================== 接收 MAIN world 的 postMessage ====================
  // drain-interceptor.js (MAIN world, executeScript 注入) 读取队列后发过来的
  window.addEventListener('message', (event) => {
    if (event.data && event.data.source === 'crawler-interceptor-v2') {
      reportOne(event.data.payload);
    }
  });

  // ==================== 请求 background 注入 drain 文件 ====================
  function requestDrain() {
    chrome.runtime.sendMessage({ type: 'DRAIN_CAPTURES' }).catch(() => {});
  }

  // ==================== 消息处理 ====================
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'PING') {
      sendResponse({ status: 'ok', url: window.location.href });
      return true;
    }
    return false;
  });

  // ==================== 入口 ====================
  log('log', 'Content Script 已加载:', window.location.href);

  // 启动后立即请求排空（此时 interceptor 可能已有捕获）
  requestDrain();

  // 每 2 秒请求排空一次，持续 30 秒
  let rounds = 0;
  const intervalId = setInterval(() => {
    rounds++;
    requestDrain();
    if (rounds >= 15) {
      clearInterval(intervalId);
      log('log', 'drain 轮询结束');
    }
  }, 2000);
})();
