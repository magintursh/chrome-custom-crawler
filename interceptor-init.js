/**
 * interceptor-init.js — Content Script (isolated world, run_at: document_start)
 *
 * 在任何页面 JS 执行前，以最高优先级注入 fetch/XHR 包装器到 MAIN world。
 *
 * 同步策略：
 *   作为 documentElement 的第一个子节点插入，确保在 <head>/<body> 及其内联脚本之前执行。
 *
 * 兜底策略：
 *   content.js (document_end) 会检测 wrapper 是否已安装，
 *   若未安装则通过 background 使用 chrome.scripting.executeScript(world:'MAIN') 再注入一次。
 */

(function () {
  'use strict';

  if (document.querySelector('script[data-crawler-interceptor-v2]')) return;

  const code = `
(function() {
  if (window.__crawlerV2Installed) return;
  window.__crawlerV2Installed = true;

  var CAPTURES = [];
  var MAX_CAPTURES = 50;
  var MAX_BODY = 50000;

  window.__crawlerCapturesV2 = CAPTURES;

  function store(entry) {
    CAPTURES.push(entry);
    if (CAPTURES.length > MAX_CAPTURES) CAPTURES.shift();
    // 不通过 postMessage 实时通知，避免与 drainInterceptorQueue 重复
    // 数据统一由 content.js 的 drainInterceptorQueue() 读取后上报
  }

  // ==================== fetch ====================
  var _fetch = window.fetch;
  window.fetch = function(url, init) {
    var method = (init && init.method) || 'GET';
    var urlStr = typeof url === 'string' ? url : (url && url.url ? url.url : String(url));
    var startTime = Date.now();
    return _fetch.apply(this, arguments).then(function(resp) {
      var clone = resp.clone();
      clone.text().then(function(body) {
        store({
          source: 'fetch', url: urlStr, method: method,
          status: resp.status, statusText: resp.statusText,
          requestBody: init && init.body ? String(init.body).substring(0, 2000) : null,
          responseBody: body.substring(0, MAX_BODY),
          responseHeaders: Array.from(resp.headers.entries()),
          duration: Date.now() - startTime,
          timestamp: new Date().toISOString()
        });
      }).catch(function() {});
      return resp;
    }).catch(function(err) {
      store({ source: 'fetch', url: urlStr, method: method, error: err.message, timestamp: new Date().toISOString() });
      throw err;
    });
  };

  // ==================== XMLHttpRequest ====================
  var OrigXHR = window.XMLHttpRequest;
  window.XMLHttpRequest = function() {
    var xhr = new OrigXHR();
    var _open = xhr.open;
    var _send = xhr.send;
    var _method = 'GET', _url = '', _body = null, _startTime = 0;

    xhr.open = function(method, url) {
      _method = method;
      _url = typeof url === 'string' ? url : String(url);
      return _open.apply(xhr, arguments);
    };

    xhr.send = function(body) {
      _body = body;
      _startTime = Date.now();

      function capture() {
        if (xhr.readyState === 4) {
          store({
            source: 'xhr', url: _url, method: _method,
            status: xhr.status, statusText: xhr.statusText,
            requestBody: _body ? String(_body).substring(0, 2000) : null,
            responseBody: (typeof xhr.responseText === 'string' ? xhr.responseText : String(xhr.response || '')).substring(0, MAX_BODY),
            responseType: xhr.responseType,
            duration: Date.now() - _startTime,
            timestamp: new Date().toISOString()
          });
        }
      }

      xhr.addEventListener('readystatechange', capture);
      xhr.addEventListener('error', function() {
        store({ source: 'xhr', url: _url, method: _method, error: 'Network Error', timestamp: new Date().toISOString() });
      });

      return _send.apply(xhr, arguments);
    };

    return xhr;
  };
  window.XMLHttpRequest.prototype = OrigXHR.prototype;

  console.log('%c[Crawler-Interceptor]%c v2 已安装 (document_start) — 全量捕获 fetch/XHR',
    'color:#4f46e5;font-weight:bold;', '');
})();
`;

  const script = document.createElement('script');
  script.setAttribute('data-crawler-interceptor-v2', '1');
  script.textContent = code;

  // 插入为 <html> 的第一个子节点，确保在任何 <head>/<body>/内联脚本之前执行
  const root = document.documentElement; // <html>
  if (root.firstChild) {
    root.insertBefore(script, root.firstChild);
  } else {
    root.appendChild(script);
  }

  console.log('[Crawler] interceptor-init: wrapper 已注入 (document_start)');
})();
