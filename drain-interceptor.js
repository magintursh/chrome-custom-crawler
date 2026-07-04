/**
 * drain-interceptor.js — 注入到 MAIN world（通过 executeScript files）
 *
 * 读取 interceptor 捕获队列，通过 postMessage 发送到 isolated world
 * 返回排空数量供 crawlSingleTarget 使用
 */
(function () {
  var q = window.__crawlerCapturesV2;
  if (q && q.length > 0) {
    var items = q.splice(0, q.length);
    items.forEach(function (item) {
      window.postMessage({ source: 'crawler-interceptor-v2', payload: item }, '*');
    });
    console.log('[Crawler-Drain] 排空 ' + items.length + ' 条捕获');
    return items.length;
  }
  return 0;
})();
