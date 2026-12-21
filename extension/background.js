'use strict';

const EXTENSION_VERSION = '1.0.0';
const DEFAULT_SERVER_URL = 'http://127.0.0.1:3845';
const FETCH_TIMEOUT_MS = 8000;

const DEFAULT_SETTINGS = {
  serverUrl: DEFAULT_SERVER_URL,
  autoSyncEnabled: true,
  boundAccountByProvider: {},
  lastSyncSummary: null,
  lastSyncByProvider: {},
};

function normalizeServerUrl(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return DEFAULT_SERVER_URL;
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('本地服务地址格式无效，请使用如 http://127.0.0.1:3845');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('安全限制：同步助手仅允许连接本机服务（127.0.0.1 或 localhost）');
  }
  if (parsed.protocol !== 'http:') {
    throw new Error('本地服务地址仅支持 http:// 协议');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  let serverUrl = DEFAULT_SERVER_URL;
  try {
    serverUrl = normalizeServerUrl(stored.serverUrl || DEFAULT_SERVER_URL);
  } catch {
    serverUrl = DEFAULT_SERVER_URL;
  }
  return {
    serverUrl,
    autoSyncEnabled:
      typeof stored.autoSyncEnabled === 'boolean' ? stored.autoSyncEnabled : true,
    boundAccountByProvider:
      stored.boundAccountByProvider && typeof stored.boundAccountByProvider === 'object'
        ? stored.boundAccountByProvider
        : {},
    lastSyncSummary: stored.lastSyncSummary || null,
    lastSyncByProvider:
      stored.lastSyncByProvider && typeof stored.lastSyncByProvider === 'object'
        ? stored.lastSyncByProvider
        : {},
  };
}

async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current };

  if (patch.serverUrl !== undefined) {
    next.serverUrl = normalizeServerUrl(patch.serverUrl);
  }
  if (typeof patch.autoSyncEnabled === 'boolean') {
    next.autoSyncEnabled = patch.autoSyncEnabled;
  }
  if (patch.boundAccountByProvider && typeof patch.boundAccountByProvider === 'object') {
    next.boundAccountByProvider = {
      ...current.boundAccountByProvider,
      ...patch.boundAccountByProvider,
    };
  }
  if (patch.lastSyncSummary !== undefined) {
    next.lastSyncSummary = patch.lastSyncSummary;
  }
  if (patch.lastSyncByProvider && typeof patch.lastSyncByProvider === 'object') {
    next.lastSyncByProvider = {
      ...current.lastSyncByProvider,
      ...patch.lastSyncByProvider,
    };
  }

  await chrome.storage.local.set(next);
  return next;
}

async function apiFetch(pathname, options = {}) {
  const settings = await getSettings();
  const baseUrl = settings.serverUrl;
  const url = `${baseUrl}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const headers = {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    };

    const response = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const text = await response.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!response.ok) {
      const msg =
        parsed && typeof parsed === 'object' && (parsed.message || parsed.error)
          ? String(parsed.message || parsed.error)
          : `本地平台请求失败（HTTP ${response.status}）`;
      const err = new Error(msg);
      err.status = response.status;
      throw err;
    }

    return parsed;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`连接本地平台超时（${baseUrl}），请确认 AI 席位管家服务已启动`);
    }
    if (err instanceof TypeError) {
      throw new Error(`无法连接本地平台（${baseUrl}），请确认 AI 席位管家服务正在运行`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function formatTabUrlForError(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return '未知页面';
  }
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.slice(0, 120);
  }
}

function isSupportedTargetTabUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  if (
    host === 'chatgpt.com' ||
    host.endsWith('.chatgpt.com') ||
    host === 'admin.openai.com' ||
    host === 'chat.openai.com' ||
    host.endsWith('.openai.com')
  ) {
    return true;
  }
  if (host === 'myaccount.google.com' && pathname.startsWith('/family')) {
    return true;
  }
  if (host === 'families.google.com') {
    return true;
  }
  return false;
}

async function injectContentAssetsAndRetrySync(tabId) {
  if (!chrome.scripting || typeof chrome.scripting.executeScript !== 'function') {
    throw new Error('当前浏览器不支持按需注入脚本，请刷新页面后再试');
  }
  try {
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['content.css'],
    });
  } catch {
    // Non-fatal if CSS already injected or host restricts CSS insertion
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
  });
  await new Promise((resolve) => setTimeout(resolve, 280));
  return chrome.tabs.sendMessage(tabId, {
    type: 'CONTENT_TRIGGER_SYNC',
  });
}

async function handleMessage(message, sender) {
  if (!message || typeof message.type !== 'string') {
    return { ok: false, error: '无效的消息请求' };
  }

  switch (message.type) {
    case 'GET_SETTINGS': {
      const settings = await getSettings();
      return { ok: true, data: settings, version: EXTENSION_VERSION };
    }

    case 'SAVE_SETTINGS': {
      const next = await saveSettings(message.payload || {});
      return { ok: true, data: next };
    }

    case 'SET_BOUND_ACCOUNT': {
      const provider = message.provider;
      const accountId = typeof message.accountId === 'string' ? message.accountId.trim() : '';
      if (provider !== 'chatgpt' && provider !== 'gemini') {
        throw new Error('无效的平台标识');
      }
      const current = await getSettings();
      const updatedMap = { ...current.boundAccountByProvider };
      if (accountId) {
        updatedMap[provider] = accountId;
      } else {
        delete updatedMap[provider];
      }
      const next = await saveSettings({ boundAccountByProvider: updatedMap });
      return { ok: true, data: next };
    }

    case 'HEARTBEAT': {
      const settings = await getSettings();
      const provider = message.provider;
      const boundAccountId =
        message.boundAccountId !== undefined
          ? message.boundAccountId
          : provider && settings.boundAccountByProvider[provider]
            ? settings.boundAccountByProvider[provider]
            : null;
      const pageUrl =
        message.pageUrl || (sender && sender.tab && sender.tab.url) || undefined;

      const data = await apiFetch('/api/extension/heartbeat', {
        method: 'POST',
        body: {
          version: EXTENSION_VERSION,
          boundAccountId: boundAccountId || null,
          pageUrl,
        },
      });
      return { ok: true, data, serverUrl: settings.serverUrl };
    }

    case 'GET_ACCOUNTS': {
      const raw = await apiFetch('/api/extension/accounts', { method: 'GET' });
      const accounts = Array.isArray(raw)
        ? raw
        : raw && Array.isArray(raw.accounts)
          ? raw.accounts
          : [];
      return { ok: true, data: accounts };
    }

    case 'SYNC_SEATS': {
      const payload = message.payload || {};
      const provider = payload.provider;
      if (provider !== 'chatgpt' && provider !== 'gemini') {
        throw new Error('缺少有效的平台类型（chatgpt / gemini）');
      }

      const settings = await getSettings();
      const effectiveAccountId =
        payload.accountId || settings.boundAccountByProvider[provider] || null;

      const reqBody = {
        accountId: effectiveAccountId,
        provider,
        pageUrl: payload.pageUrl || (sender && sender.tab && sender.tab.url) || '',
        detectedOwnerEmail: payload.detectedOwnerEmail || null,
        members: Array.isArray(payload.members) ? payload.members : [],
        seatLimitHint:
          typeof payload.seatLimitHint === 'number' ? payload.seatLimitHint : null,
        reservedSeatsHint:
          typeof payload.reservedSeatsHint === 'number' ? payload.reservedSeatsHint : null,
        availableSeatsHint:
          typeof payload.availableSeatsHint === 'number' ? payload.availableSeatsHint : null,
        source: payload.source === 'manual' ? 'manual' : 'auto',
      };

      const data = await apiFetch('/api/extension/sync', {
        method: 'POST',
        body: reqBody,
      });

      const summary = {
        accountId: data.accountId || effectiveAccountId || null,
        accountAlias: data.accountAlias || '',
        accountEmail: data.accountEmail || '',
        provider,
        activeCount: Number(data.activeCount ?? 0),
        pendingCount: Number(data.pendingCount ?? 0),
        removedCount: Number(data.removedCount ?? 0),
        seatLimit: typeof data.seatLimit === 'number' ? data.seatLimit : null,
        seatLimitUpdated: data.seatLimitUpdated === true,
        previousSeatLimit:
          typeof data.previousSeatLimit === 'number' ? data.previousSeatLimit : null,
        reservedSeats: typeof data.reservedSeats === 'number' ? data.reservedSeats : null,
        reservedSeatsUpdated: data.reservedSeatsUpdated === true,
        syncedAt: data.lastSyncedAt || new Date().toISOString(),
        source: reqBody.source,
        message: data.message || '同步完成',
      };

      const patch = {
        lastSyncSummary: summary,
        lastSyncByProvider: {
          [provider]: summary,
        },
      };

      // Remember matched accountId in this Chrome Profile's isolated storage when unbound
      if (!settings.boundAccountByProvider[provider] && data.accountId) {
        patch.boundAccountByProvider = {
          [provider]: data.accountId,
        };
      }

      await saveSettings(patch);
      return { ok: true, data, summary };
    }

    case 'GET_COMMANDS': {
      const settings = await getSettings();
      const params = new URLSearchParams();
      const provider = message.provider;
      const accountId =
        message.accountId !== undefined
          ? message.accountId
          : provider
            ? settings.boundAccountByProvider[provider]
            : undefined;

      if (accountId) {
        params.set('accountId', String(accountId));
      }
      if (provider) {
        params.set('provider', String(provider));
      }
      params.set('status', message.status || 'pending');

      const qs = params.toString();
      const raw = await apiFetch(`/api/extension/commands${qs ? `?${qs}` : ''}`, {
        method: 'GET',
      });
      const commands = Array.isArray(raw)
        ? raw
        : raw && Array.isArray(raw.commands)
          ? raw.commands
          : [];
      return { ok: true, data: commands };
    }

    case 'ACK_COMMAND': {
      const commandId = typeof message.commandId === 'string' ? message.commandId.trim() : '';
      if (!commandId) {
        throw new Error('缺少指令 ID');
      }
      const status = message.status === 'dismissed' ? 'dismissed' : 'completed';
      const data = await apiFetch(
        `/api/extension/commands/${encodeURIComponent(commandId)}/ack`,
        {
          method: 'POST',
          body: {
            status,
            ...(message.note ? { note: String(message.note) } : {}),
          },
        },
      );
      return { ok: true, data };
    }

    case 'OPEN_PLATFORM': {
      const settings = await getSettings();
      const targetPrefix = settings.serverUrl;
      const tabs = await chrome.tabs.query({});
      const existing = tabs.find(
        (t) => typeof t.url === 'string' && t.url.startsWith(targetPrefix),
      );
      if (existing && existing.id !== undefined) {
        await chrome.tabs.update(existing.id, { active: true });
        if (existing.windowId !== undefined) {
          await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
        }
      } else {
        await chrome.tabs.create({ url: targetPrefix });
      }
      return { ok: true };
    }

    case 'TRIGGER_ACTIVE_TAB_SYNC': {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab || activeTab.id === undefined) {
        throw new Error('未找到当前活动标签页');
      }
      const tabPageHint = `（当前页：${formatTabUrlForError(activeTab.url)}）`;
      try {
        const resp = await chrome.tabs.sendMessage(activeTab.id, {
          type: 'CONTENT_TRIGGER_SYNC',
        });
        if (!resp || !resp.ok) {
          throw new Error(
            `${(resp && resp.error) || '当前标签页未能完成同步，请确认已打开官方成员管理页'}${tabPageHint}`,
          );
        }
        return resp;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/Receiving end does not exist|Could not establish connection/i.test(msg)) {
          if (isSupportedTargetTabUrl(activeTab.url)) {
            const retryResp = await injectContentAssetsAndRetrySync(activeTab.id);
            if (!retryResp || !retryResp.ok) {
              throw new Error(
                `${(retryResp && retryResp.error) || '已注入同步脚本，但当前页面未能识别到成员列表，请确认处于官方成员管理页'}${tabPageHint}`,
              );
            }
            return retryResp;
          }
          throw new Error(
            `当前标签页不是受支持的成员管理页（请先打开 ChatGPT Business/Team 成员页或 Google 家庭组页面）${tabPageHint}`,
          );
        }
        throw msg.includes('（当前页：') ? err : new Error(`${msg}${tabPageHint}`);
      }
    }

    default:
      return { ok: false, error: `未知消息类型: ${message.type}` };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((result) => sendResponse(result))
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});
