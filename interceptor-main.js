/**
 * interceptor-main.js — 注入到 MAIN world 的 fetch/XHR 包装器
 *
 * 由 background.js 通过 chrome.scripting.executeScript({ world: 'MAIN' }) 注入，
 * 作为 interceptor-init.js (document_start 自动注入) 的兜底。
 *
 * 本文件在 MAIN world 执行，不能使用任何 chrome.* API。
 */

(function () {
  if (window.__crawlerV2Installed) return;
  window.__crawlerV2Installed = true;

  var CAPTURES = window.__crawlerCapturesV2 || [];
  var MAX_CAPTURES = 50;
  var MAX_BODY = 50000;

  window.__crawlerCapturesV2 = CAPTURES;

  function store(entry) {
    CAPTURES.push(entry);
    if (CAPTURES.length > MAX_CAPTURES) CAPTURES.shift();
    // 不通过 postMessage 实时通知，避免重复
    // 数据统一由 content.js 的 drainInterceptorQueue() 读取后上报
  }

  // ---- fetch ----
  var _fetch = window.fetch;
  window.fetch = function (url, init) {
    var method = (init && init.method) || 'GET';
    var urlStr = typeof url === 'string' ? url : (url && url.url ? url.url : String(url));
    var start = Date.now();
    return _fetch.apply(this, arguments).then(function (resp) {
      var clone = resp.clone();
      clone.text().then(function (body) {
        store({
          source: 'fetch', url: urlStr, method: method,
          status: resp.status, statusText: resp.statusText,
          requestBody: init && init.body ? String(init.body).substring(0, 2000) : null,
          responseBody: body.substring(0, MAX_BODY),
          responseHeaders: Array.from(resp.headers.entries()),
          duration: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      }).catch(function () {});
      return resp;
    }).catch(function (err) {
      store({ source: 'fetch', url: urlStr, method: method, error: err.message, timestamp: new Date().toISOString() });
      throw err;
    });
  };

  // ---- XMLHttpRequest ----
  var OrigXHR = window.XMLHttpRequest;
  window.XMLHttpRequest = function () {
    var xhr = new OrigXHR();
    var _open = xhr.open;
    var _send = xhr.send;
    var _method = 'GET', _url = '', _body = null, _start = 0;

    xhr.open = function (method, url) {
      _method = method;
      _url = typeof url === 'string' ? url : String(url);
      return _open.apply(xhr, arguments);
    };

    xhr.send = function (body) {
      _body = body;
      _start = Date.now();

      function onDone() {
        if (xhr.readyState === 4) {
          store({
            source: 'xhr', url: _url, method: _method,
            status: xhr.status, statusText: xhr.statusText,
            requestBody: _body ? String(_body).substring(0, 2000) : null,
            responseBody: (typeof xhr.responseText === 'string' ? xhr.responseText : String(xhr.response || '')).substring(0, MAX_BODY),
            responseType: xhr.responseType,
            duration: Date.now() - _start,
            timestamp: new Date().toISOString()
          });
        }
      }

      xhr.addEventListener('readystatechange', onDone);
      xhr.addEventListener('error', function () {
        store({ source: 'xhr', url: _url, method: _method, error: 'Network Error', timestamp: new Date().toISOString() });
      });

      return _send.apply(xhr, arguments);
    };

    return xhr;
  };
  window.XMLHttpRequest.prototype = OrigXHR.prototype;

  console.log('%c[Crawler-Interceptor]%c MAIN-world 注入完成',
    'color:#16a34a;font-weight:bold;', '');
})();
