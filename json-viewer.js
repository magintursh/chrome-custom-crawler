/**
 * json-viewer.js — 轻量 JSON 树形查看器
 * 支持点击展开/折叠节点，纯 JS+CSS，无外部依赖
 */
class JsonViewer {
  static render(container, data, maxDepth = 10) {
    container.innerHTML = '';
    container.appendChild(JsonViewer._buildNode(data, 0, maxDepth));
  }

  static _buildNode(val, depth, maxDepth) {
    if (depth > maxDepth) {
      const span = document.createElement('span');
      span.className = 'jv-max';
      span.textContent = '...';
      return span;
    }

    if (val === null) return JsonViewer._leaf('null', 'jv-null');
    if (val === undefined) return JsonViewer._leaf('undefined', 'jv-undefined');
    if (typeof val === 'boolean') return JsonViewer._leaf(String(val), 'jv-bool');
    if (typeof val === 'number') return JsonViewer._leaf(String(val), 'jv-number');
    if (typeof val === 'string') {
      const short = val.length > 100 ? JSON.stringify(val.substring(0, 100)) + '...' : JSON.stringify(val);
      return JsonViewer._leaf(short, 'jv-string', JSON.stringify(val));
    }

    if (Array.isArray(val)) {
      return JsonViewer._collapsible('[', ']', val, depth, maxDepth, (v, i) => {
        const wrap = document.createElement('span');
        wrap.className = 'jv-item';
        const key = document.createElement('span');
        key.className = 'jv-key';
        key.textContent = i + ': ';
        wrap.appendChild(key);
        wrap.appendChild(JsonViewer._buildNode(v, depth + 1, maxDepth));
        return wrap;
      });
    }

    if (typeof val === 'object') {
      const keys = Object.keys(val);
      return JsonViewer._collapsible('{', '}', val, depth, maxDepth, (v, k) => {
        const wrap = document.createElement('span');
        wrap.className = 'jv-item';
        const key = document.createElement('span');
        key.className = 'jv-key';
        key.textContent = k + ': ';
        wrap.appendChild(key);
        wrap.appendChild(JsonViewer._buildNode(v, depth + 1, maxDepth));
        return wrap;
      });
    }

    return JsonViewer._leaf(String(val), '');
  }

  static _leaf(text, cls, title) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    if (title) span.title = title;
    return span;
  }

  static _collapsible(open, close, obj, depth, maxDepth, buildItem) {
    const container = document.createElement('span');
    container.className = 'jv-collapsible';

    const toggle = document.createElement('span');
    toggle.className = 'jv-toggle';
    toggle.textContent = '▼';
    toggle.style.cursor = 'pointer';

    const bracket = document.createElement('span');
    bracket.className = 'jv-bracket';

    const comma = document.createElement('span');
    comma.textContent = ', ';

    const ellipsis = document.createElement('span');
    ellipsis.className = 'jv-ellipsis';
    const count = Array.isArray(obj) ? obj.length : Object.keys(obj).length;
    ellipsis.textContent = ` ${count} items`;
    ellipsis.style.cursor = 'pointer';

    const body = document.createElement('span');
    body.className = 'jv-body';

    container.appendChild(document.createTextNode(open));
    container.appendChild(toggle);

    let collapsed = depth >= 2; // 默认折叠2层以上
    if (!collapsed) {
      container.appendChild(ellipsis);
    }

    const entries = Array.isArray(obj) ? obj.map((v, i) => [i, v]) : Object.entries(obj);
    entries.forEach(([k, v], i) => {
      const item = buildItem(v, k);
      body.appendChild(item);
      if (i < entries.length - 1) body.appendChild(comma.cloneNode(true));
    });

    container.appendChild(body);
    container.appendChild(document.createTextNode(close));

    if (collapsed) {
      body.style.display = 'none';
      toggle.textContent = '▶';
      ellipsis.style.display = 'none';
      container.appendChild(ellipsis);
    } else {
      ellipsis.style.display = 'none';
    }

    const collapse = () => {
      if (body.style.display === 'none') {
        body.style.display = '';
        toggle.textContent = '▼';
        ellipsis.style.display = 'none';
      } else {
        body.style.display = 'none';
        toggle.textContent = '▶';
        ellipsis.style.display = '';
      }
    };

    toggle.addEventListener('click', (e) => { e.stopPropagation(); collapse(); });
    ellipsis.addEventListener('click', (e) => { e.stopPropagation(); collapse(); });

    return container;
  }
}
