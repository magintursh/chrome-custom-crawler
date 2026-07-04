/**
 * options.js — 分组管理 + 页面配置 + 历史
 */

// ==================== 默认配置 ====================
const DEFAULT_CONFIG = {
  groups: [
    { id: 'g_default', name: '默认分组', intervalMinutes: 30, pushUrl: '', targets: [
      { id: 'default', label: '示例站点', url: 'https://example.com', apis: [] }
    ]}
  ],
  enabled: true,
  openInBackground: true
};

let idCounter = Date.now();
function uid(p) { return p + '_' + (idCounter++).toString(36); }

// ==================== DOM ====================
const navTabs = document.getElementById('navTabs');
const tabPanels = document.querySelectorAll('.tab-panel');
const runNowBtn = document.getElementById('runNowBtn');
const crawlStatusEl = document.getElementById('crawlStatus');
const countdownEl = document.getElementById('countdown');

const form = document.getElementById('optionsForm');
const targetsList = document.getElementById('targetsList');
const targetsEmpty = document.getElementById('targetsEmpty');
const addTargetBtn = document.getElementById('addTargetBtn');
const currentGroupTitle = document.getElementById('currentGroupTitle');
const groupPushUrl = document.getElementById('groupPushUrl');
const groupEnabledCb = document.getElementById('groupEnabled');
const groupIntervalInp = document.getElementById('groupInterval');
const groupNameLabel = document.getElementById('groupNameLabel');
const groupCountdown = document.getElementById('groupCountdown');
const statusMsg = document.getElementById('statusMessage');
const rowTemplate = document.getElementById('targetRowTemplate');

// 临时测试结果 & 组装预览
const assemblyPreview = document.getElementById('assemblyPreview');
const assemblyContent = document.getElementById('assemblyContent');
const clearAssemblyBtn = document.getElementById('clearAssemblyBtn');
const resultModal = document.getElementById('resultModal');
const resultModalTitle = document.getElementById('resultModalTitle');
const resultModalContent = document.getElementById('resultModalContent');
const closeResultModal = document.getElementById('closeResultModal');
let testResults = {}; // { apiCode: responseBody } 当前分组的测试结果缓存

// 全局配置弹窗
const enabledCb = document.getElementById('enabled');
const bgCb = document.getElementById('openInBackground');
const globalConfigModal = document.getElementById('globalConfigModal');
const resetBtn = document.getElementById('modalResetBtn');

// 分组
const groupList = document.getElementById('groupList');
const addGroupBtn = document.getElementById('addGroupBtn');

// State
let groups = [];
let activeGroupId = null;

// ==================== Tab ====================
function switchTab(name) {
  navTabs.querySelectorAll('.nav-tab').forEach(b => b.classList.remove('active'));
  navTabs.querySelector(`[data-tab="${name}"]`)?.classList.add('active');
  tabPanels.forEach(p => p.classList.remove('active'));
  document.getElementById(`panel-${name}`)?.classList.add('active');
  if (name === 'crawlHistory') loadCrawlHistory();
  if (name === 'captureHistory') loadCaptureHistory();
}
navTabs.addEventListener('click', e => {
  const t = e.target.closest('.nav-tab');
  if (t) switchTab(t.dataset.tab);
});

function showStatus(msg, type = 'info') {
  statusMsg.textContent = msg;
  statusMsg.className = `status-message ${type}`;
  statusMsg.style.display = 'block';
  if (type !== 'error') setTimeout(() => { statusMsg.style.display = 'none'; }, 4000);
}

// ==================== 分组渲染 ====================
const DOT_COLORS = ['c1','c2','c3','c4','c5','c6'];

function renderGroupList() {
  groupList.innerHTML = '';
  groups.forEach((g, i) => {
    const div = document.createElement('div');
    div.className = 'group-item' + (g.id === activeGroupId ? ' active' : '');
    div.dataset.groupId = g.id;

    const dot = document.createElement('span');
    dot.className = 'group-dot ' + DOT_COLORS[i % DOT_COLORS.length];

    const colorClass = DOT_COLORS[i % DOT_COLORS.length];
    const nameEl = document.createElement('span');
    nameEl.className = 'group-name ' + colorClass;
    nameEl.textContent = g.name;

    const statusEl = document.createElement('span');
    const enabled = g.enabled !== false;
    statusEl.className = 'group-interval' + (enabled ? '' : ' off');
    statusEl.textContent = enabled ? '启用' : '停用';
    statusEl.title = enabled ? '每 ' + (g.intervalMinutes || 30) + ' 分钟' : '已停用';

    const delBtn = document.createElement('button');
    delBtn.className = 'group-delete';
    delBtn.textContent = '✕';
    delBtn.title = '删除分组';

    div.append(dot, nameEl, statusEl, delBtn);
    groupList.appendChild(div);

    div.addEventListener('click', (e) => {
      if (e.target === delBtn) return;
      selectGroup(g.id);
    });

    nameEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startRename(g.id, nameEl);
    });

    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteGroup(g.id);
    });
  });
}

// ==================== 分组操作 ====================
function selectGroup(groupId) {
  // 只在切换到不同分组时才保存旧分组
  if (activeGroupId && activeGroupId !== groupId) {
    syncCurrentGroupTargets();
  }
  activeGroupId = groupId;
  renderGroupList();
  const g = groups.find(x => x.id === groupId);
  if (g) {
    try {
      const idx = groups.indexOf(g);
      const dot = currentGroupTitle.querySelector('.title-dot');
      const colorClass = DOT_COLORS[idx % DOT_COLORS.length];
      if (dot) dot.className = 'title-dot ' + colorClass;
      groupNameLabel.textContent = g.name;
      groupNameLabel.className = 'group-name-label ' + colorClass;
      groupPushUrl.value = g.pushUrl || '';
      if (groupEnabledCb) groupEnabledCb.checked = g.enabled !== false;
      if (groupIntervalInp) groupIntervalInp.value = g.intervalMinutes || 30;
      testResults = {}; // 切换分组清空临时结果
      updateAssemblyPreview(g.name, g.pushUrl || '');
      renderTargets(g.targets);
      refreshGroupCountdown(); // 更新当前分组的倒计时
      console.log('[Options] selectGroup done');
    } catch (err) {
      console.error('[Options] selectGroup error:', err);
    }
  }
}

function addGroup() {
  const g = { id: uid('g'), name: '新分组', intervalMinutes: 30, enabled: false, pushUrl: '', targets: [] };
  groups.push(g);
  activeGroupId = g.id;
  renderGroupList();
  selectGroup(g.id);
  // 自动进入编辑名称
  setTimeout(() => {
    const el = groupList.querySelector(`[data-group-id="${g.id}"] .group-name`);
    if (el) startRename(g.id, el);
  }, 100);
}

function deleteGroup(groupId) {
  const g = groups.find(x => x.id === groupId);
  if (!g) return;
  if (!confirm(`确定删除分组"${g.name}"及其所有页面？`)) return;
  groups = groups.filter(x => x.id !== groupId);
  if (activeGroupId === groupId) {
    activeGroupId = groups.length > 0 ? groups[0].id : null;
  }
  renderGroupList();
  if (activeGroupId) selectGroup(activeGroupId);
  else { targetsList.innerHTML = ''; currentGroupTitle.textContent = '🎯 目标页面'; }
  showStatus('分组已删除（需保存生效）', 'info');
}

function startRename(groupId, nameEl) {
  const g = groups.find(x => x.id === groupId);
  if (!g) return;
  const input = document.createElement('input');
  input.className = 'group-name-input';
  input.value = g.name;
  input.maxLength = 20;
  nameEl.replaceWith(input);
  input.focus();
  input.select();

  const finish = () => {
    const newName = input.value.trim() || g.name;
    g.name = newName;
    input.replaceWith(nameEl);
    nameEl.textContent = g.name;
    if (activeGroupId === groupId) groupNameLabel.textContent = g.name;
  };
  input.addEventListener('blur', finish);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { input.blur(); } });
}

// 点击分组名弹窗修改（立即保存）
groupNameLabel.addEventListener('click', () => {
  const g = getActiveGroup();
  if (!g) return;
  const newName = prompt('修改分组名称', g.name);
  if (newName === null || !newName.trim()) return;
  g.name = newName.trim();
  groupNameLabel.textContent = g.name;
  renderGroupList();
  chrome.storage.sync.set({ groups });
});

addGroupBtn.addEventListener('click', addGroup);

// ==================== 页面渲染 (当前选中分组) ====================
function getActiveGroup() { return groups.find(x => x.id === activeGroupId); }

function renderApiRows(container, apis) {
  container.innerHTML = '';
  apis.forEach((api, i) => {
    const row = document.createElement('div');
    row.className = 'api-row';
    const hasResult = testResults[api.apiCode];
    row.innerHTML = `
      <input type="text" class="api-code-input" value="${escAttr(api.apiCode || '')}" placeholder="apiCode" maxlength="30">
      <input type="text" class="api-keyword-input" value="${escAttr(api.apiKeyword || '')}" placeholder="API 关键词（如 webapi.example.com）">
      ${hasResult ? '<button type="button" class="api-view-btn" title="查看捕获结果">👁</button>' : ''}
      <button type="button" class="api-delete" title="删除" ${apis.length <= 1 ? 'disabled style="opacity:0.3;cursor:default"' : ''}>✕</button>
    `;
    // 双向绑定回 apis 数组
    const codeInp = row.querySelector('.api-code-input');
    const kwInp = row.querySelector('.api-keyword-input');
    codeInp.addEventListener('input', () => { api.apiCode = codeInp.value; });
    kwInp.addEventListener('input', () => { api.apiKeyword = kwInp.value; });
    row.querySelector('.api-delete').addEventListener('click', () => {
      if (apis.length > 1) { apis.splice(i, 1); renderApiRows(container, apis); }
    });
    // 查看结果按钮
    const viewBtn = row.querySelector('.api-view-btn');
    if (viewBtn) {
      viewBtn.addEventListener('click', () => {
        showResultModal(api.apiCode, testResults[api.apiCode]);
      });
    }
    container.appendChild(row);
  });
}

// 结果查看弹窗
function showResultModal(code, body) {
  resultModalTitle.textContent = '📄 ' + code;
  try {
    JsonViewer.render(resultModalContent, deepParseResult(body));
  } catch (e) {
    resultModalContent.textContent = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
  }
  resultModal.style.display = 'flex';
}

function deepParseResult(v) {
  if (typeof v === 'string') { try { return deepParseResult(JSON.parse(v)); } catch { return v; } }
  if (Array.isArray(v)) return v.map(deepParseResult);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, v2] of Object.entries(v)) out[k] = deepParseResult(v2);
    return out;
  }
  return v;
}
closeResultModal.addEventListener('click', () => { resultModal.style.display = 'none'; });
resultModal.addEventListener('click', e => { if (e.target === resultModal) resultModal.style.display = 'none'; });

// 组装预览
function updateAssemblyPreview(groupName, pushUrl) {
  const codes = Object.keys(testResults);
  if (codes.length === 0) { assemblyPreview.style.display = 'none'; return; }
  // 解析每个 value（存储时是 JSON 字符串），让预览展示嵌套结构
  const parsed = {};
  for (const [k, v] of Object.entries(testResults)) {
    parsed[k] = deepParseResult(v);
  }
  JsonViewer.render(assemblyContent, { group: groupName, results: parsed });
  assemblyPreview.style.display = 'block';
}
clearAssemblyBtn.addEventListener('click', () => {
  testResults = {};
  assemblyPreview.style.display = 'none';
  const g = getActiveGroup();
  if (g) renderTargets(g.targets);
});
// 折叠/展开
const collapseAssemblyBtn = document.getElementById('collapseAssemblyBtn');
collapseAssemblyBtn.addEventListener('click', () => {
  const content = document.getElementById('assemblyContent');
  if (content.style.display === 'none') {
    content.style.display = 'block';
    collapseAssemblyBtn.textContent = '收起';
  } else {
    content.style.display = 'none';
    collapseAssemblyBtn.textContent = '展开';
  }
});
// 点击头部也可折叠
document.getElementById('assemblyToggle').addEventListener('click', (e) => {
  if (e.target.tagName === 'BUTTON') return;
  collapseAssemblyBtn.click();
});
function escAttr(s) { return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

function renderTargets(targets) {
  console.log('[Options] renderTargets called with', targets?.length, 'items');
  targetsList.innerHTML = '';
  if (!targets?.length) { targetsEmpty.style.display = 'block'; console.log('[Options] renderTargets: empty, showing empty state'); return; }
  targetsEmpty.style.display = 'none';

  try {
  targets.forEach((t, i) => {
    const clone = rowTemplate.content.cloneNode(true);
    const row = clone.querySelector('.target-row');
    row.dataset.targetId = t.id;
    row.querySelector('.target-index').textContent = '#' + (i + 1);
    row.querySelector('.target-label').value = t.label || '';
    row.querySelector('.target-url').value = t.url || '';

    const apiList = row.querySelector('.api-list');
    const apis = t.apis || (t.apiCode ? [{ apiCode: t.apiCode, apiKeyword: t.apiKeywords }] : [{ apiCode: '', apiKeyword: '' }]);
    renderApiRows(apiList, apis);

    row.querySelector('.add-api-btn').addEventListener('click', () => {
      apis.push({ apiCode: '', apiKeyword: '' });
      renderApiRows(apiList, apis);
    });

    // 测试按钮
    const testBtn = row.querySelector('.btn-test');
    if (!testBtn) { console.error('[Options] btn-test not found in row'); return; }
    console.log('[Options] test button attached for', t.label || t.id);
    testBtn.addEventListener('click', async () => {
      console.log('[Options] test button clicked, targetId=', row.dataset.targetId);
      const g = getActiveGroup();
      console.log('[Options] activeGroup=', g?.name);
      if (!g) { showStatus('请先选择一个分组', 'error'); return; }
      syncCurrentGroupTargets();
      const targets = collectTargetsFromDOM();
      console.log('[Options] targets from DOM:', targets.length, 'ids:', targets.map(x => x.id));
      const t = targets.find(x => x.id === row.dataset.targetId);
      console.log('[Options] found target:', t?.label, 'apis:', t?.apis?.length);
      if (!t) { showStatus('未找到目标数据', 'error'); return; }
      testBtn.disabled = true; testBtn.textContent = '⏳';
      console.log('[Options] sending TEST_TARGET...');
      try {
        const resp = await chrome.runtime.sendMessage({
          type: 'TEST_TARGET',
          target: t,
          groupPushUrl: groupPushUrl.value.trim(),
          testResults: testResults  // 传递已有的测试结果（支持跨页引用）
        });
        console.log('[Options] TEST_TARGET response:', resp);
        if (resp?.success) {
          showStatus('✅ 测试完成，捕获 ' + (resp.result.capturedCount || 0) + ' 条', 'success');
          // 存储测试结果
          if (resp.captured) {
            Object.assign(testResults, resp.captured);
            updateAssemblyPreview(g.name, g.pushUrl || groupPushUrl.value.trim());
          }
          // 重新渲染以更新 API 行的查看按钮
          renderTargets(targets);
        } else {
          showStatus('测试失败: ' + (resp?.error || '未知'), 'error');
        }
      } catch (err) { showStatus('测试失败: ' + err.message, 'error'); }
      finally { testBtn.disabled = false; testBtn.textContent = '▶'; }
    });

    // 参数来源
    const psToggle = row.querySelector('.param-source-toggle');
    const psBody = row.querySelector('.param-source-body');
    const psApiCode = row.querySelector('.param-source-apiCode');
    const psJsonPath = row.querySelector('.param-source-jsonPath');
    if (t.paramSource) {
      psToggle.checked = true;
      psBody.classList.remove('collapsed');
      psApiCode.value = t.paramSource.apiCode || '';
      psJsonPath.value = t.paramSource.jsonPath || '';
    }
    psToggle.addEventListener('change', () => {
      psBody.classList.toggle('collapsed', !psToggle.checked);
    });

    const toggleBtn = row.querySelector('.btn-toggle');
    const body = row.querySelector('.target-row-body');
    chrome.storage.local.get('coll_' + t.id, r => {
      if (r['coll_' + t.id]) { body.classList.add('collapsed'); toggleBtn.classList.add('collapsed'); }
    });
    toggleBtn.addEventListener('click', () => {
      body.classList.toggle('collapsed'); toggleBtn.classList.toggle('collapsed');
      chrome.storage.local.set({ ['coll_' + t.id]: body.classList.contains('collapsed') });
    });
    row.querySelector('.btn-delete').addEventListener('click', () => {
      if (confirm('确定删除？')) { row.remove(); reindex(); showStatus('已删除（需保存生效）', 'info'); }
    });
    targetsList.appendChild(row);
  });
  console.log('[Options] renderTargets done');
  } catch (err) { console.error('[Options] renderTargets error:', err); }
}

function reindex() {
  targetsList.querySelectorAll('.target-row').forEach((r, i) => r.querySelector('.target-index').textContent = '#' + (i + 1));
  targetsEmpty.style.display = targetsList.querySelectorAll('.target-row').length === 0 ? 'block' : 'none';
}

function addTarget() {
  const g = getActiveGroup();
  if (!g) { showStatus('请先选择一个分组', 'error'); return; }
  const t = { id: uid('t'), label: '', url: '', apis: [{ apiCode: '', apiKeyword: '' }] };
  g.targets.push(t);
  renderTargets(g.targets);
  const row = targetsList.querySelector(`[data-target-id="${t.id}"]`);
  if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.querySelector('.target-label').focus(); }
}

addTargetBtn.addEventListener('click', addTarget);

// ==================== 收集 ====================
function collectTargetsFromDOM() {
  return Array.from(targetsList.querySelectorAll('.target-row')).map(row => {
    const apiRows = row.querySelectorAll('.api-row');
    const apis = Array.from(apiRows).map(ar => ({
      apiCode: ar.querySelector('.api-code-input').value.trim(),
      apiKeyword: ar.querySelector('.api-keyword-input').value.trim()
    })).filter(a => a.apiCode || a.apiKeyword);
    const psToggle = row.querySelector('.param-source-toggle');
    let paramSource = null;
    if (psToggle && psToggle.checked) {
      paramSource = {
        apiCode: row.querySelector('.param-source-apiCode').value.trim(),
        jsonPath: row.querySelector('.param-source-jsonPath').value.trim()
      };
    }
    return {
      id: row.dataset.targetId,
      label: row.querySelector('.target-label').value.trim(),
      url: row.querySelector('.target-url').value.trim(),
      apis: apis,
      paramSource: paramSource
    };
  });
}

// 保存前把 DOM 里的 targets 同步回 groups
function syncCurrentGroupTargets() {
  const g = getActiveGroup();
  if (g) {
    const domTargets = collectTargetsFromDOM();
    g.targets = domTargets;
    g.pushUrl = groupPushUrl.value.trim();
    g.enabled = groupEnabledCb.checked;
    g.intervalMinutes = parseInt(groupIntervalInp.value, 10) || 30;
  }
}

// ==================== 加载/保存 ====================
async function loadConfig() {
  try {
    const stored = await chrome.storage.sync.get(DEFAULT_CONFIG);
    console.log('[Options] loadConfig raw stored:', JSON.stringify(stored));
    const config = { ...DEFAULT_CONFIG, ...stored };
    console.log('[Options] loadConfig merged config.groups:', JSON.stringify(config.groups));

    // 兼容旧版 targets 格式
    if (!config.groups && config.targets) {
      config.groups = [{ id: 'g_legacy', name: '旧配置', intervalMinutes: null, pushUrl: '', targets: config.targets.map(t => ({ ...t, apiCode: t.apiCode || '' })) }];
    }
    if (!config.groups || config.groups.length === 0) {
      console.warn('[Options] loadConfig: groups 为空，使用默认');
      config.groups = [{ id: 'g_default', name: '默认分组', intervalMinutes: 30, enabled: true, pushUrl: '', targets: [] }];
    }

    groups = config.groups;
    enabledCb.checked = config.enabled;
    bgCb.checked = config.openInBackground;

    activeGroupId = null; // 不预设，让 selectGroup 不会误同步
    renderGroupList();
    if (groups.length) selectGroup(groups[0].id);
    console.log('[Options] loadConfig done, groups:', groups.length);
  } catch (err) { showStatus('加载失败: ' + err.message, 'error'); }
}

// 保存分组配置（目标页面、推送地址、间隔）——不影响全局配置
async function saveGroupConfig(e) {
  if (e) e.preventDefault();
  syncCurrentGroupTargets();

  if (!groups.length) { showStatus('请至少创建一个分组', 'error'); return; }

  // 清理：过滤掉空的 api 条目，过滤掉空 URL 的页面
  let warns = [];
  for (const g of groups) {
    g.targets = (g.targets || []).filter(t => {
      if (!t.url && !t.label && (!t.apis || t.apis.every(a => !a.apiCode && !a.apiKeyword))) return false; // 完全空的页面，丢弃
      return true;
    });
    if (!g.targets.length) continue; // 空分组保留
    for (const t of g.targets) {
      // 过滤掉空的 api 条目
      t.apis = (t.apis || []).filter(a => a.apiCode.trim() || a.apiKeyword.trim());
      if (!t.apis.length) t.apis = [{ apiCode: '', apiKeyword: '' }];
      if (!t.url) warns.push(`"${t.label || g.name}" 缺少 URL`);
      for (const a of t.apis) {
        if (a.apiCode.trim() && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(a.apiCode.trim())) {
          showStatus(`apiCode "${a.apiCode}" 格式错误`, 'error'); return;
        }
      }
    }
  }

  try {
    // 深拷贝避免引用问题
    const data = JSON.parse(JSON.stringify(groups));
    console.log('[Options] saveGroupConfig, groups:', JSON.stringify(data));
    await chrome.storage.sync.set({ groups: data });
    const verify = await chrome.storage.sync.get('groups');
    console.log('[Options] saveGroupConfig 验证读回:', JSON.stringify(verify.groups));
    showStatus('✅ 已保存 ' + data.length + ' 个分组' + (warns.length ? '（' + warns.length + ' 个页面待完善）' : ''), warns.length ? 'info' : 'success');
  } catch (err) { showStatus('保存失败: ' + err.message, 'error'); }
}

// 保存全局配置（弹窗）——不影响分组
async function saveGlobalConfig() {
  try {
    await chrome.storage.sync.set({ openInBackground: bgCb.checked });
    showStatus('✅ 全局配置已保存', 'success');
  } catch (err) { showStatus('保存失败: ' + err.message, 'error'); }
}

// ==================== 立即生效的开关 ====================
enabledCb.addEventListener('change', () => {
  chrome.storage.sync.set({ enabled: enabledCb.checked });
});

// 分组启用开关：立即生效
groupEnabledCb.addEventListener('change', () => {
  const g = getActiveGroup();
  if (!g) return;
  g.enabled = groupEnabledCb.checked;
  chrome.storage.sync.set({ groups });
  renderGroupList(); // 更新侧栏状态标签
});

// ==================== 手动执行 ====================
async function runNow() {
  // 先保存当前编辑状态
  syncCurrentGroupTargets();
  runNowBtn.disabled = true; runNowBtn.textContent = '⏳ ...';
  crawlStatusEl.textContent = '⏳ 执行中'; crawlStatusEl.className = 'crawl-status running';
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'RUN_NOW' });
    if (resp?.success) {
      const r = resp.result || {};
      showStatus('✅ 完成: ' + (r.successCount || 0) + ' 个分组, 捕获 ' + (r.totalCaptured || 0) + ' 条 API', 'success');
      setTimeout(() => switchTab('crawlHistory'), 800);
    } else showStatus('失败: ' + (resp?.error || '未知'), 'error');
  } catch { showStatus('执行失败（Service Worker 未运行）', 'error'); }
  finally { runNowBtn.disabled = false; runNowBtn.textContent = '▶ 立即执行'; refreshStatus(); }
}

// 分组倒计时
let groupAlarms = []; // [{ name, scheduledTime, periodMinutes }]
async function refreshGroupCountdown() {
  try {
    groupAlarms = await chrome.runtime.sendMessage({ type: 'GET_ALARMS' }) || [];
  } catch { groupAlarms = []; }
  updateGroupCountdown();
}
function updateGroupCountdown() {
  const g = getActiveGroup();
  if (!g) { groupCountdown.textContent = '--:--'; return; }
  const alarm = groupAlarms.find(a => a.name === 'grp_' + g.id);
  if (!alarm || g.enabled === false) { groupCountdown.textContent = '--:--'; return; }
  const remain = Math.max(0, Math.floor((alarm.scheduledTime - Date.now()) / 1000));
  groupCountdown.textContent = String(Math.floor(remain / 60)).padStart(2, '0') + ':' + String(remain % 60).padStart(2, '0');
}

async function refreshStatus() {
  await refreshGroupCountdown(); // 同时拉取分组 alarm
  updateGroupCountdown();
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    if (resp?.crawlState === 'running') {
      crawlStatusEl.textContent = '⏳ 执行中'; crawlStatusEl.className = 'crawl-status running';
      countdownEl.textContent = '--:--';
    } else {
      crawlStatusEl.textContent = '⏸ 待机'; crawlStatusEl.className = 'crawl-status idle';
      if (resp?.nextAlarmTime && resp?.enabled) {
        const r = Math.max(0, Math.floor((resp.nextAlarmTime - Date.now()) / 1000));
        countdownEl.textContent = String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0');
      } else countdownEl.textContent = '--:--';
    }
  } catch { crawlStatusEl.textContent = '⚠ 离线'; crawlStatusEl.className = 'crawl-status idle'; countdownEl.textContent = '--:--'; }
}

async function resetConfig() {
  if (!confirm('恢复所有设置为默认值？')) return;
  try { await chrome.storage.sync.clear(); await loadConfig(); showStatus('🔄 已恢复默认', 'info'); }
  catch (err) { showStatus('重置失败: ' + err.message, 'error'); }
}

// ==================== 弹窗 ====================
function openModal() { globalConfigModal.style.display = 'flex'; }
function closeModal() { globalConfigModal.style.display = 'none'; }
document.getElementById('globalConfigBtn').addEventListener('click', openModal);
document.getElementById('closeModalBtn').addEventListener('click', closeModal);
document.getElementById('modalSaveBtn').addEventListener('click', () => { saveGlobalConfig(); closeModal(); });
globalConfigModal.addEventListener('click', e => { if (e.target === globalConfigModal) closeModal(); });

// ==================== 历史 ====================
function fTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso), p = n => String(n).padStart(2, '0');
  return (d.getMonth()+1)+'/'+d.getDate()+' '+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds());
}
function esc(s) { const d = document.createElement('div'); d.textContent = s || ''; return d.innerHTML; }

async function loadCrawlHistory() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_CRAWL_HISTORY' });
    const h = (resp?.data) || [];
    document.getElementById('crawlHistoryCount').textContent = h.length + ' 条';
    if (!h.length) { document.getElementById('crawlHistoryTable').innerHTML = '<div class="empty-state">暂无抓取记录</div>'; return; }
    const rows = h.map((x, i) => `
      <tr class="clickable-row" data-idx="${i}">
        <td class="cell-time">${fTime(x.timestamp)}</td>
        <td class="cell-label">${esc(x.label || '-')}</td>
        <td class="cell-url col-optional"><a href="${esc(x.url||'#')}" target="_blank">${esc((x.url||'').substring(0,60))}</a></td>
        <td class="cell-count">${x.capturedCount ?? '-'}</td>
        <td class="cell-status"><span class="status-tag ${x.success?'success':'fail'}">${x.success?'成功':'失败'}</span></td>
        <td class="col-optional">${x.duration?x.duration+'ms':'-'}</td>
        <td class="cell-error col-optional">${esc(x.error||'')}</td>
      </tr>
      <tr class="history-detail" id="cd${i}"><td colspan="7"><pre>${esc(JSON.stringify(x,null,2))}</pre></td></tr>
    `).join('');
    document.getElementById('crawlHistoryTable').innerHTML = `<table class="history-table"><thead><tr><th>时间</th><th>页面</th><th class="col-optional">URL</th><th>API数</th><th>状态</th><th class="col-optional">耗时</th><th class="col-optional">错误</th></tr></thead><tbody>${rows}</tbody></table>`;
    document.querySelectorAll('#crawlHistoryTable .clickable-row').forEach(r => r.addEventListener('click', () => {
      document.getElementById('cd'+r.dataset.idx)?.classList.toggle('open');
    }));
  } catch { /* ignore */ }
}

async function loadCaptureHistory() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_CAPTURE_HISTORY' });
    const h = (resp?.data) || [];
    document.getElementById('captureHistoryCount').textContent = h.length + ' 条';
    if (!h.length) { document.getElementById('captureHistoryTable').innerHTML = '<div class="empty-state">暂无捕获记录</div>'; return; }
    const rows = h.map((x, i) => {
      const st = x.status || '-';
      let sz = '', rawBody = '';
      if (x.responseBody) {
        sz = x.responseBody.length > 1024 ? (x.responseBody.length/1024).toFixed(1)+'KB' : x.responseBody.length+'B';
        rawBody = x.responseBody;
      }
      const det = rawBody
        ? `<div class="detail-section">
            <div class="detail-header"><span class="detail-label">🔍 ${x.method||'GET'} ${(x.url||'').substring(0,120)}</span><span class="status-tag ${st>=200&&st<300?'success':'fail'}">HTTP ${st}</span><span class="detail-meta">${sz||'-'}</span></div>
            <div class="detail-body"><div class="detail-body-label">📄 响应体:</div><div class="jv-container" data-json="${escAttr(rawBody)}"></div></div>
          </div>`
        : `<pre>${esc(JSON.stringify(x,null,2))}</pre>`;
      return `<tr class="clickable-row" data-idx="${i}">
        <td class="cell-time">${fTime(x.timestamp)}</td>
        <td class="cell-source"><span class="source-tag interceptor">${x.subSource==='xhr'?'XHR':'Fetch'}</span></td>
        <td class="cell-url"><a href="${esc(x.url||'#')}" target="_blank">${esc((x.url||'').substring(0,60))}</a></td>
        <td class="cell-summary">${esc(x.summary||'-')}</td>
        <td class="col-optional">${x.method||'-'}</td>
        <td class="cell-status col-optional"><span class="status-tag ${st>=200&&st<300?'success':st>=400?'fail':'info'}">${st}</span></td>
        <td class="col-optional" style="font-size:11px;color:#64748b;">${sz}</td>
      </tr>
      <tr class="history-detail" id="cpd${i}"><td colspan="7">${det}</td></tr>`;
    }).join('');
    document.getElementById('captureHistoryTable').innerHTML = `<table class="history-table"><thead><tr><th>时间</th><th>来源</th><th>URL</th><th>摘要</th><th class="col-optional">方法</th><th class="col-optional">状态</th><th class="col-optional">大小</th></tr></thead><tbody>${rows}</tbody></table>`;
    document.querySelectorAll('#captureHistoryTable .clickable-row').forEach(r => r.addEventListener('click', () => {
      const detail = document.getElementById('cpd'+r.dataset.idx);
      if (!detail) return;
      detail.classList.toggle('open');
      // 懒加载 JsonViewer
      if (detail.classList.contains('open')) {
        detail.querySelectorAll('.jv-container').forEach(container => {
          if (container.children.length === 0 && container.dataset.json) {
            try { JsonViewer.render(container, JSON.parse(container.dataset.json)); }
            catch (e) { container.textContent = container.dataset.json; }
          }
        });
      }
    }));
  } catch { /* ignore */ }
}

// ==================== 事件 ====================
form.addEventListener('submit', saveGroupConfig);
runNowBtn.addEventListener('click', runNow);
resetBtn.addEventListener('click', resetConfig);
document.getElementById('refreshCrawlHistory').addEventListener('click', loadCrawlHistory);
document.getElementById('clearCrawlHistory').addEventListener('click', async () => {
  if (confirm('清空所有抓取历史？')) { await chrome.runtime.sendMessage({ type: 'CLEAR_CRAWL_HISTORY' }); loadCrawlHistory(); }
});
document.getElementById('refreshCaptureHistory').addEventListener('click', loadCaptureHistory);
document.getElementById('clearCaptureHistory').addEventListener('click', async () => {
  if (confirm('清空所有捕获记录？')) { await chrome.runtime.sendMessage({ type: 'CLEAR_CAPTURE_HISTORY' }); loadCaptureHistory(); }
});

document.addEventListener('DOMContentLoaded', () => {
  loadConfig();
  switchTab('config');
  refreshStatus();
  setInterval(refreshStatus, 1000);
});
