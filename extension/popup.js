'use strict';

const statusBadge = document.getElementById('statusBadge');
const statusText = document.getElementById('statusText');
const openPlatformBtn = document.getElementById('openPlatformBtn');
const chatgptSelect = document.getElementById('chatgptSelect');
const geminiSelect = document.getElementById('geminiSelect');
const autoSyncToggle = document.getElementById('autoSyncToggle');
const syncNowBtn = document.getElementById('syncNowBtn');
const feedbackBox = document.getElementById('feedbackBox');
const pendingCmdBadge = document.getElementById('pendingCmdBadge');
const pendingCmdList = document.getElementById('pendingCmdList');
const lastSyncTime = document.getElementById('lastSyncTime');
const lastSyncDetail = document.getElementById('lastSyncDetail');
const serverUrlInput = document.getElementById('serverUrlInput');
const saveServerBtn = document.getElementById('saveServerBtn');

function sendBg(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message || '扩展通信异常'));
        return;
      }
      if (!response || !response.ok) {
        reject(new Error((response && response.error) || '本地平台请求失败'));
        return;
      }
      resolve(response);
    });
  });
}

function showFeedback(type, message) {
  feedbackBox.className = `feedback feedback-${type}`;
  feedbackBox.textContent = message;
}

function hideFeedback() {
  feedbackBox.className = 'feedback hidden';
  feedbackBox.textContent = '';
}

function setConnectionStatus(online, detail) {
  if (online) {
    statusBadge.className = 'status-pill status-online';
    statusText.textContent = detail || '已连接本地平台';
  } else {
    statusBadge.className = 'status-pill status-offline';
    statusText.textContent = detail || '未连接（请先启动平台）';
  }
}

function formatDateTime(iso) {
  if (!iso) {
    return '暂无记录';
  }
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return iso;
  }
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

function populateSelect(selectEl, accounts, selectedId, autoLabel) {
  selectEl.replaceChildren();
  const autoOpt = document.createElement('option');
  autoOpt.value = '';
  autoOpt.textContent = autoLabel;
  selectEl.appendChild(autoOpt);

  for (const acc of accounts) {
    const opt = document.createElement('option');
    opt.value = acc.id;
    const alias = acc.alias && acc.alias !== acc.email ? `${acc.alias} (${acc.email})` : acc.email;
    opt.textContent = alias;
    selectEl.appendChild(opt);
  }

  selectEl.value = selectedId && accounts.some((a) => a.id === selectedId) ? selectedId : '';
}

function renderLastSync(summary) {
  if (!summary) {
    lastSyncTime.textContent = '暂无记录';
    lastSyncDetail.textContent =
      '打开 ChatGPT Team 成员页或 Google 家庭组页面即可自动识别并同步席位。';
    return;
  }
  lastSyncTime.textContent = formatDateTime(summary.syncedAt);
  const modeLabel = summary.source === 'manual' ? '手动同步' : '自动同步';
  const targetName = summary.accountAlias || summary.accountEmail || '已绑定车队';
  const reservedPart =
    typeof summary.reservedSeats === 'number' && summary.reservedSeats > 0
      ? ` · 暂留 ${summary.reservedSeats} 席`
      : '';
  const limitSuffix =
    summary.seatLimitUpdated === true && typeof summary.seatLimit === 'number'
      ? `（席位上限已同步为 ${summary.seatLimit} 席）`
      : '';
  lastSyncDetail.textContent = `[${modeLabel}] ${targetName}：已上车 ${summary.activeCount ?? 0} 席 · 待接受 ${summary.pendingCount ?? 0} 席 · 标记移除 ${summary.removedCount ?? 0} 席${reservedPart}${limitSuffix}`;
}

function renderPendingCommands(commands) {
  const count = Array.isArray(commands) ? commands.length : 0;
  pendingCmdBadge.textContent = `${count} 条`;
  pendingCmdBadge.className = `count-pill ${count > 0 ? 'count-active' : 'count-zero'}`;

  if (count === 0) {
    pendingCmdList.className = 'cmd-preview-list hidden';
    pendingCmdList.replaceChildren();
    return;
  }

  pendingCmdList.className = 'cmd-preview-list';
  pendingCmdList.replaceChildren();

  const labelMap = {
    invite_members: '邀请',
    revoke_invite: '撤回',
    remove_member: '移除',
  };

  for (const cmd of commands.slice(0, 4)) {
    const row = document.createElement('div');
    row.className = 'cmd-preview-item';

    const left = document.createElement('span');
    left.textContent = `${labelMap[cmd.type] || '待办'} · ${cmd.accountAlias || cmd.provider}`;

    const right = document.createElement('span');
    right.className = 'cmd-preview-email';
    right.textContent = Array.isArray(cmd.targetEmails) ? cmd.targetEmails.join(', ') : '';

    row.appendChild(left);
    row.appendChild(right);
    pendingCmdList.appendChild(row);
  }
}

async function refreshAll() {
  try {
    const settingsResp = await sendBg({ type: 'GET_SETTINGS' });
    const settings = settingsResp.data;

    serverUrlInput.value = settings.serverUrl || 'http://127.0.0.1:3845';
    autoSyncToggle.checked = Boolean(settings.autoSyncEnabled);
    renderLastSync(settings.lastSyncSummary);

    // Check platform online via heartbeat
    await sendBg({ type: 'HEARTBEAT' });
    setConnectionStatus(true, `已连接 ${settings.serverUrl.replace(/^https?:\/\//, '')}`);

    // Load accounts for binding dropdowns
    const accResp = await sendBg({ type: 'GET_ACCOUNTS' });
    const accounts = Array.isArray(accResp.data) ? accResp.data : [];

    const chatgptHosts = accounts.filter((a) => a.provider === 'chatgpt');
    const geminiHosts = accounts.filter((a) => a.provider === 'gemini');

    populateSelect(
      chatgptSelect,
      chatgptHosts,
      settings.boundAccountByProvider.chatgpt || '',
      '自动识别（按页面 Owner 邮箱匹配）',
    );
    populateSelect(
      geminiSelect,
      geminiHosts,
      settings.boundAccountByProvider.gemini || '',
      '自动识别（按页面管理员邮箱匹配）',
    );

    // Load pending commands count
    const cmdResp = await sendBg({ type: 'GET_COMMANDS', status: 'pending' });
    renderPendingCommands(cmdResp.data);
  } catch (err) {
    setConnectionStatus(false, '未连接本地服务');
    renderPendingCommands([]);
    if (err instanceof Error && err.message) {
      showFeedback('error', err.message);
    }
  }
}

openPlatformBtn.addEventListener('click', () => {
  void sendBg({ type: 'OPEN_PLATFORM' });
});

chatgptSelect.addEventListener('change', async () => {
  hideFeedback();
  try {
    await sendBg({
      type: 'SET_BOUND_ACCOUNT',
      provider: 'chatgpt',
      accountId: chatgptSelect.value,
    });
    showFeedback(
      'success',
      chatgptSelect.value ? '已保存当前 Chrome 配置的 ChatGPT 主号绑定' : '已切换为自动识别 ChatGPT 主号',
    );
  } catch (err) {
    showFeedback('error', err instanceof Error ? err.message : '保存绑定失败');
  }
});

geminiSelect.addEventListener('change', async () => {
  hideFeedback();
  try {
    await sendBg({
      type: 'SET_BOUND_ACCOUNT',
      provider: 'gemini',
      accountId: geminiSelect.value,
    });
    showFeedback(
      'success',
      geminiSelect.value ? '已保存当前 Chrome 配置的 Google 主号绑定' : '已切换为自动识别 Google 主号',
    );
  } catch (err) {
    showFeedback('error', err instanceof Error ? err.message : '保存绑定失败');
  }
});

autoSyncToggle.addEventListener('change', async () => {
  hideFeedback();
  try {
    await sendBg({
      type: 'SAVE_SETTINGS',
      payload: { autoSyncEnabled: autoSyncToggle.checked },
    });
    showFeedback(
      'info',
      autoSyncToggle.checked ? '已开启打开成员页自动同步' : '已切换为仅手动触发同步',
    );
  } catch (err) {
    showFeedback('error', err instanceof Error ? err.message : '保存自动同步开关失败');
  }
});

syncNowBtn.addEventListener('click', async () => {
  hideFeedback();
  syncNowBtn.disabled = true;
  syncNowBtn.textContent = '正在同步当前标签页...';
  try {
    const resp = await sendBg({ type: 'TRIGGER_ACTIVE_TAB_SYNC' });
    const summary = resp.summary || resp.data;
    if (summary) {
      renderLastSync(summary);
      showFeedback(
        'success',
        `同步成功：已上车 ${summary.activeCount ?? 0} · 待接受 ${summary.pendingCount ?? 0} · 移除 ${summary.removedCount ?? 0}`,
      );
    } else {
      showFeedback('success', '已完成当前标签页席位同步');
    }
    await refreshAll();
  } catch (err) {
    showFeedback('error', err instanceof Error ? err.message : '同步当前标签页失败');
  } finally {
    syncNowBtn.disabled = false;
    syncNowBtn.textContent = '🔄 立即同步当前标签页';
  }
});

saveServerBtn.addEventListener('click', async () => {
  hideFeedback();
  try {
    await sendBg({
      type: 'SAVE_SETTINGS',
      payload: { serverUrl: serverUrlInput.value },
    });
    showFeedback('success', '已保存本地服务地址并重新检测连接');
    await refreshAll();
  } catch (err) {
    showFeedback('error', err instanceof Error ? err.message : '保存服务地址失败');
  }
});

void refreshAll();
