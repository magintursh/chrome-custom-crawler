/**
 * popup.js — 弹出窗口逻辑
 * 显示抓取器状态和所有目标页面摘要
 */

const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const targetCount = document.getElementById('targetCount');
const targetList = document.getElementById('targetList');
const infoInterval = document.getElementById('infoInterval');
const infoServer = document.getElementById('infoServer');
const runNowBtn = document.getElementById('runNowBtn');
const openOptionsBtn = document.getElementById('openOptionsBtn');
const openOptionsLink = document.getElementById('openOptionsLink');

// ==================== 加载状态 ====================
async function loadStatus() {
  try {
    const config = await chrome.storage.sync.get({
      targets: [],
      targetUrl: '',      // 兼容旧版
      serverUrl: '',
      intervalMinutes: 30,
      enabled: true
    });

    // 兼容旧版
    let targets = config.targets || [];
    if (!targets.length && config.targetUrl) {
      targets = [{
        id: 'legacy', label: '旧配置',
        url: config.targetUrl,
        extractSelector: config.extractSelector || '',
        apiKeywords: config.apiKeywords || ''
      }];
    }

    // 状态指示
    if (config.enabled) {
      statusDot.className = 'status-dot running';
      statusText.textContent = targets.length > 0 ? '运行中' : '等待配置';
    } else {
      statusDot.className = 'status-dot stopped';
      statusText.textContent = '已停止';
    }

    // 目标列表
    targetCount.textContent = targets.length;
    if (targets.length > 0) {
      targetList.innerHTML = targets.map((t, i) => `
        <div class="target-item">
          <span class="target-num">${i + 1}</span>
          <div class="target-info">
            <div class="label">${escapeHtml(t.label || t.url || '未命名')}</div>
            <div class="url">${escapeHtml(t.url || '未设置 URL')}</div>
          </div>
        </div>
      `).join('');
    } else {
      targetList.innerHTML = '<div class="empty-hint">暂无配置，请前往设置添加</div>';
    }

    // 全局信息
    infoInterval.textContent = config.intervalMinutes
      ? `每 ${config.intervalMinutes} 分钟`
      : '未设置';
    infoServer.textContent = config.serverUrl
      ? config.serverUrl.replace(/^https?:\/\//, '').substring(0, 25) + (config.serverUrl.length > 28 ? '...' : '')
      : '未设置';
  } catch (error) {
    console.error('[Popup] 加载失败:', error);
    statusText.textContent = '加载失败';
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ==================== 手动执行 ====================
async function runNow() {
  runNowBtn.disabled = true;
  runNowBtn.textContent = '⏳ ...';

  try {
    const response = await chrome.runtime.sendMessage({ type: 'RUN_NOW' });
    if (response?.success) {
      const r = response.result || {};
      runNowBtn.textContent = `✅ ${r.successCount || 0} 页 ${r.totalExtracted || 0} 条`;
    } else {
      runNowBtn.textContent = '❌ 失败';
    }
  } catch (error) {
    console.error('[Popup] 执行失败:', error);
    runNowBtn.textContent = '❌ SW 未启动';
  }

  setTimeout(() => {
    runNowBtn.disabled = false;
    runNowBtn.textContent = '▶ 立即抓取';
  }, 2500);
}

function openOptions() {
  chrome.runtime.openOptionsPage();
}

// ==================== 事件 ====================
runNowBtn.addEventListener('click', runNow);
openOptionsBtn.addEventListener('click', openOptions);
openOptionsLink.addEventListener('click', (e) => { e.preventDefault(); openOptions(); });

document.addEventListener('DOMContentLoaded', loadStatus);
