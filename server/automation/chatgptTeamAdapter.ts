import type { Locator, Page } from 'playwright-core';
import type {
  BatchInviteItem,
  SeatRole,
  SyncedSeatMemberInput,
} from '../../shared/types.js';
import {
  PlatformOperationError,
  type AdapterActionResult,
  type ProviderAdapter,
  type TaskExecutionContext,
} from './browserManager.js';

export const CHATGPT_ADMIN_MEMBERS_URL = 'https://chatgpt.com/admin/members';
export const CHATGPT_HOME_URL = 'https://chatgpt.com/';

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const NAVIGATION_TIMEOUT_MS = 45_000;

export type ChatGptPageState =
  | 'cloudflare'
  | 'login'
  | 'members_ready'
  | 'logged_in_other'
  | 'loading';

export interface ScrapedRowRaw {
  text: string;
  emails: string[];
}

interface EvalElement {
  textContent: string | null;
  innerText?: string;
  scrollTop: number;
  scrollHeight: number;
  children: { length: number };
  closest(selector: string): EvalElement | null;
  querySelector(selector: string): EvalElement | null;
  querySelectorAll(selector: string): ArrayLike<EvalElement>;
}

interface EvalDocument {
  title: string;
  body: EvalElement | null;
  scrollingElement: EvalElement | null;
  documentElement: EvalElement | null;
  querySelector(selector: string): EvalElement | null;
  querySelectorAll(selector: string): ArrayLike<EvalElement>;
}

interface EvalGlobal {
  document: EvalDocument;
}

export function extractEmailsFromText(text: string): string[] {
  const matches = text.match(EMAIL_REGEX) ?? [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const match of matches) {
    const cleaned = match.trim().replace(/[.,;:!?)\]]+$/, '');
    const key = cleaned.toLowerCase();
    if (cleaned && !seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}

export function inferChatGptRole(rowText: string): SeatRole {
  const normalized = rowText.toLowerCase();
  if (/\bowner\b/.test(normalized) || /所有者|拥有者|擁有者/.test(rowText)) {
    return 'owner';
  }
  if (/\badmin\b/.test(normalized) || /管理员|管理員/.test(rowText)) {
    return 'admin';
  }
  return 'member';
}

export function parseChatGptScrapedRows(
  rows: ScrapedRowRaw[],
  defaultStatus: 'active' | 'pending',
): SyncedSeatMemberInput[] {
  const deduped = new Map<string, SyncedSeatMemberInput>();
  const roleWeight: Record<SeatRole, number> = { owner: 3, admin: 2, member: 1 };

  for (const row of rows) {
    const emails =
      row.emails.length > 0 ? row.emails : extractEmailsFromText(row.text);
    if (emails.length === 0) {
      continue;
    }

    const rowLower = row.text.toLowerCase();
    const looksPending =
      defaultStatus === 'pending' ||
      /\bpending\b|\binvited\b|\binvitation\s+sent\b|\bawaiting\b/.test(rowLower) ||
      /待接受|已邀请|待处理|等待接受|已發送邀請|待處理/.test(row.text);

    const status: 'active' | 'pending' = looksPending ? 'pending' : 'active';
    const role = status === 'pending' ? inferChatGptRole(row.text) : inferChatGptRole(row.text);

    // Usually one email per row; handle multiple safely by taking the first valid email if row is a single member card
    const targetEmails = emails.length === 1 ? emails : emails.slice(0, 1);
    for (const email of targetEmails) {
      const key = email.toLowerCase();
      const prev = deduped.get(key);
      if (!prev) {
        deduped.set(key, {
          email,
          role,
          seatStatus: status,
        });
      } else {
        deduped.set(key, {
          email: prev.email,
          role: roleWeight[role] > roleWeight[prev.role] ? role : prev.role,
          seatStatus: prev.seatStatus === 'active' || status === 'active' ? 'active' : 'pending',
        });
      }
    }
  }

  return Array.from(deduped.values());
}

/**
 * Read-only inspection of current ChatGPT page state.
 * Never clicks or attempts to solve Cloudflare challenges or login gates.
 */
async function inspectChatGptPageState(page: Page): Promise<ChatGptPageState> {
  const url = page.url();
  const urlLower = url.toLowerCase();

  if (
    urlLower.includes('challenges.cloudflare.com') ||
    urlLower.includes('/cdn-cgi/challenge-platform')
  ) {
    return 'cloudflare';
  }

  if (
    urlLower.includes('auth.openai.com') ||
    urlLower.includes('auth0.openai.com') ||
    urlLower.includes('/auth/login') ||
    urlLower.includes('/u/login')
  ) {
    return 'login';
  }

  let snapshot: {
    title: string;
    bodyText: string;
    hasCfWidget: boolean;
    hasMembersSignals: boolean;
    hasLoginSignals: boolean;
    hasLoggedInSignals: boolean;
  };

  try {
    snapshot = await page.evaluate(() => {
      const doc = (globalThis as unknown as EvalGlobal).document;
      const title = doc.title || '';
      const bodyText = (doc.body?.innerText || '').slice(0, 8000);
      const hasCfWidget = Boolean(
        doc.querySelector(
          'iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"], #cf-challenge-running, #challenge-stage, .cf-turnstile',
        ),
      );

      const lowerText = bodyText.toLowerCase();
      const hasMembersSignals =
        Boolean(
          doc.querySelector(
            'table, [role="table"], [data-testid*="member"], [data-testid*="invite"]',
          ),
        ) &&
        (/members|pending\s*invites?|invite\s*member|workspace/i.test(bodyText) ||
          /成员|待处理邀请|邀请成员|工作区|管理工作区/.test(bodyText));

      const hasLoginSignals =
        Boolean(doc.querySelector('input[type="password"], input[name="password"]')) ||
        (/log\s*in|sign\s*in|welcome\s*back|two-factor|verification\s*code|enter\s*code/i.test(
          lowerText,
        ) &&
          !hasMembersSignals) ||
        (/登录|欢迎回来|两步验证|双重验证|验证码/.test(bodyText) && !hasMembersSignals);

      const hasLoggedInSignals = Boolean(
        doc.querySelector(
          '[data-testid="profile-button"], #prompt-textarea, nav[aria-label], button[aria-label*="Profile"], button[aria-label*="Workspace"]',
        ),
      );

      return {
        title,
        bodyText,
        hasCfWidget,
        hasMembersSignals,
        hasLoginSignals,
        hasLoggedInSignals,
      };
    });
  } catch {
    return 'loading';
  }

  const titleLower = snapshot.title.toLowerCase();
  const bodyLower = snapshot.bodyText.toLowerCase();

  if (
    snapshot.hasCfWidget ||
    /just a moment|attention required|verify you are human|security check/i.test(titleLower) ||
    /verify you are human|checking if the site connection is secure|cloudflare/i.test(bodyLower) ||
    /确认您是真人|请稍候|安全检查/.test(snapshot.bodyText)
  ) {
    return 'cloudflare';
  }

  if (snapshot.bodyText.trim().length < 20) {
    return 'loading';
  }

  if (snapshot.hasLoginSignals && !snapshot.hasLoggedInSignals) {
    return 'login';
  }

  const isAdminPath =
    urlLower.includes('/admin/members') ||
    urlLower.includes('/admin') ||
    urlLower.includes('#settings/members');

  if (isAdminPath && snapshot.hasMembersSignals) {
    return 'members_ready';
  }

  if (snapshot.hasMembersSignals) {
    return 'members_ready';
  }

  if (urlLower.includes('chatgpt.com') && snapshot.hasLoggedInSignals) {
    return 'logged_in_other';
  }

  if (snapshot.hasLoginSignals) {
    return 'login';
  }

  return 'loading';
}

async function safeGoto(page: Page, url: string): Promise<void> {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Navigation aborted due to immediate SPA/SSO redirect is expected and safe to inspect
    if (!/ERR_ABORTED|interrupted by another navigation/i.test(msg)) {
      throw err;
    }
  }
}

async function waitUntilSettledState(
  ctx: TaskExecutionContext,
  maxWaitMs = 10_000,
): Promise<ChatGptPageState> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    ctx.throwIfCancelled();
    const page = await ctx.getPage();
    const state = await inspectChatGptPageState(page);
    if (state !== 'loading') {
      return state;
    }
    await ctx.sleep(1000);
  }
  const page = await ctx.getPage();
  return inspectChatGptPageState(page);
}

/**
 * Navigates to ChatGPT Team Members management page and handles auth/Cloudflare/workspace gates
 * strictly via human-in-the-loop `waiting_user` pauses.
 */
async function ensureChatGptMembersPage(ctx: TaskExecutionContext): Promise<Page> {
  ctx.setStep('正在打开 ChatGPT Team 成员管理页...');
  const initialPage = await ctx.getPage();
  await safeGoto(initialPage, CHATGPT_ADMIN_MEMBERS_URL);
  await ctx.sleep(2000);

  let retriedAdminNav = false;

  while (true) {
    ctx.throwIfCancelled();
    const state = await waitUntilSettledState(ctx, 10_000);
    const page = await ctx.getPage();

    if (state === 'members_ready') {
      ctx.log('info', `已就绪于 ChatGPT Team 成员管理页：${page.url()}`);
      return page;
    }

    if (state === 'cloudflare') {
      await ctx.waitForUser(
        '检测到 Cloudflare / 人机验证页面，请在可见 Edge 窗口中手动完成验证，待页面进入 ChatGPT 后点击「我已完成验证，继续执行」。',
        { markNeedsAuth: true },
      );
      await ctx.sleep(1500);
      continue;
    }

    if (state === 'login') {
      await ctx.waitForUser(
        '当前 ChatGPT 账号未登录或会话已失效，请在可见 Edge 窗口中手动完成登录及 2FA 验证（可在任务中心一键复制密码与实时动态码），登录完成后点击「我已完成验证，继续执行」。',
        { markNeedsAuth: true },
      );
      const afterLoginPage = await ctx.getPage();
      if (!afterLoginPage.url().toLowerCase().includes('/admin/members')) {
        await safeGoto(afterLoginPage, CHATGPT_ADMIN_MEMBERS_URL);
      }
      await ctx.sleep(2000);
      continue;
    }

    if (state === 'logged_in_other' && !retriedAdminNav) {
      retriedAdminNav = true;
      ctx.log('info', '检测到已登录但未处于 /admin/members，尝试跳转至 Team 成员管理页...');
      await safeGoto(page, CHATGPT_ADMIN_MEMBERS_URL);
      await ctx.sleep(2500);
      continue;
    }

    await ctx.waitForUser(
      '当前页面未停留在 ChatGPT Team 成员管理页（可能处于个人工作区或正在切换空间）。请在可见 Edge 窗口中切换至目标 Team 工作区并打开「管理工作区 -> 成员 / Members」页面，确认列表可见后点击「我已完成验证，继续执行」。',
    );
    await ctx.sleep(1500);
  }
}

async function clickFirstVisible(
  locators: Locator[],
  timeoutMs = 2500,
): Promise<boolean> {
  for (const locator of locators) {
    try {
      const first = locator.first();
      if (await first.isVisible({ timeout: timeoutMs })) {
        await first.click({ timeout: 5000 });
        return true;
      }
    } catch {
      // Try next fallback locator
    }
  }
  return false;
}

async function findFirstVisible(
  locators: Locator[],
  timeoutMs = 2500,
): Promise<Locator | null> {
  for (const locator of locators) {
    try {
      const first = locator.first();
      if (await first.isVisible({ timeout: timeoutMs })) {
        return first;
      }
    } catch {
      // Try next fallback locator
    }
  }
  return null;
}

async function scrapeRowsFromCurrentView(page: Page): Promise<ScrapedRowRaw[]> {
  return page.evaluate(() => {
    const doc = (globalThis as unknown as EvalGlobal).document;
    const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const collected: Array<{ text: string; emails: string[] }> = [];
    const seenKeys = new Set<string>();

    const pushElement = (el: EvalElement) => {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length > 600) {
        return;
      }
      const matches = text.match(emailRe);
      if (!matches || matches.length === 0) {
        return;
      }
      const normalizedEmails: string[] = Array.from(
        new Set(matches.map((m: string) => m.trim().replace(/[.,;:!?)\]]+$/, ''))),
      );
      const dedupeKey = `${normalizedEmails[0].toLowerCase()}|${text.slice(0, 80)}`;
      if (seenKeys.has(dedupeKey)) {
        return;
      }
      seenKeys.add(dedupeKey);
      collected.push({ text, emails: normalizedEmails });
    };

    // Priority 1: semantic table rows
    const tableRows = Array.from(doc.querySelectorAll('table tbody tr, [role="row"]'));
    for (const row of tableRows) {
      if (row.closest('thead')) {
        continue;
      }
      pushElement(row);
    }

    // Priority 2: list items / member cards when table semantics are not used
    if (collected.length === 0) {
      const items = Array.from(
        doc.querySelectorAll(
          '[role="listitem"], [data-testid*="member"], [data-testid*="invite"], main li',
        ),
      );
      for (const item of items) {
        pushElement(item);
      }
    }

    // Priority 3: smallest leaf-like container around any email node inside main content
    if (collected.length === 0) {
      const root = doc.querySelector('main') || doc.body;
      if (root) {
        const candidates = Array.from(root.querySelectorAll('div, li, tr, section'));
        for (const el of candidates) {
          if (el.children.length > 8) {
            continue;
          }
          const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (text.length > 260) {
            continue;
          }
          const matches = text.match(emailRe);
          if (matches && matches.length === 1) {
            pushElement(el);
          }
        }
      }
    }

    return collected;
  });
}

async function collectAllPagesRows(
  ctx: TaskExecutionContext,
  page: Page,
): Promise<ScrapedRowRaw[]> {
  const allRows: ScrapedRowRaw[] = [];
  const seenSignatures = new Set<string>();

  const maxPages = 15;
  for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
    ctx.throwIfCancelled();

    // Scroll down main area to reveal virtualized/lazy rows
    await page
      .evaluate(() => {
        const doc = (globalThis as unknown as EvalGlobal).document;
        const scroller =
          doc.querySelector('main') || doc.scrollingElement || doc.documentElement;
        if (scroller) {
          scroller.scrollTop = scroller.scrollHeight;
        }
      })
      .catch(() => {});
    await ctx.sleep(600);

    const pageRows = await scrapeRowsFromCurrentView(page);
    let newlyAdded = 0;
    for (const row of pageRows) {
      const sig = `${row.emails.join(',').toLowerCase()}|${row.text.slice(0, 60)}`;
      if (!seenSignatures.has(sig)) {
        seenSignatures.add(sig);
        allRows.push(row);
        newlyAdded += 1;
      }
    }

    // Check for "Load more" / "Next" pagination button
    const nextBtn = await findFirstVisible(
      [
        page.getByRole('button', { name: /^(next|load more|show more|下一页|加载更多|显示更多)$/i }),
        page.locator('button[aria-label*="Next" i], button[aria-label*="下一页"]'),
      ],
      1000,
    );

    if (!nextBtn) {
      break;
    }

    const isDisabled = await nextBtn.isDisabled().catch(() => true);
    if (isDisabled || newlyAdded === 0) {
      break;
    }

    await nextBtn.click().catch(() => {});
    await ctx.sleep(1500);
  }

  return allRows;
}

async function readVisibleErrorAlert(page: Page): Promise<string | null> {
  return page
    .evaluate(() => {
      const doc = (globalThis as unknown as EvalGlobal).document;
      const selectors = [
        '[role="dialog"] [role="alert"]',
        '[role="alert"]',
        '[role="dialog"] [class*="error" i]',
        '[role="dialog"] [class*="danger" i]',
        '[role="dialog"] .text-red-500',
        '[role="dialog"] .text-red-600',
      ];
      for (const sel of selectors) {
        const nodes = Array.from(doc.querySelectorAll(sel));
        for (const node of nodes) {
          const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
          if (text.length >= 4 && text.length <= 400) {
            return text;
          }
        }
      }
      return null;
    })
    .catch(() => null);
}

async function filterTableByEmail(page: Page, email: string): Promise<void> {
  const searchInput = await findFirstVisible(
    [
      page.getByPlaceholder(/search|filter|email|搜索|筛选|查找|邮箱/i),
      page.locator('input[type="search"]'),
      page.locator('input[aria-label*="Search" i], input[aria-label*="搜索"]'),
    ],
    1500,
  );

  if (searchInput) {
    try {
      await searchInput.fill('');
      await searchInput.fill(email);
      await page.waitForTimeout(1000);
    } catch {
      // Ignore search input failure; fallback to full scan
    }
  }
}

async function findRowLocatorByEmail(page: Page, email: string): Promise<Locator | null> {
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const emailRegex = new RegExp(escaped, 'i');

  const candidates = [
    page.locator('table tbody tr').filter({ hasText: emailRegex }),
    page.locator('[role="row"]').filter({ hasText: emailRegex }),
    page.locator('[role="listitem"]').filter({ hasText: emailRegex }),
    page.locator('main li').filter({ hasText: emailRegex }),
  ];

  return findFirstVisible(candidates, 2000);
}

export const chatgptTeamAdapter: ProviderAdapter = {
  provider: 'chatgpt',

  async openLogin(ctx: TaskExecutionContext): Promise<AdapterActionResult> {
    ctx.setStep('正在打开 ChatGPT 登录 / Team 管理页面...');
    const page = await ctx.getPage();
    await safeGoto(page, CHATGPT_ADMIN_MEMBERS_URL);
    await ctx.sleep(2000);

    while (true) {
      ctx.throwIfCancelled();
      const state = await waitUntilSettledState(ctx, 8000);

      const prompt =
        state === 'cloudflare'
          ? '检测到 Cloudflare 人机校验页面。请在可见 Edge 窗口中手动完成校验并登录 ChatGPT 账号，确认进入工作区后点击「我已完成验证，继续执行」。'
          : state === 'members_ready' || state === 'logged_in_other'
            ? '独立隔离 Edge 窗口已打开且检测到已有登录会话。如需核对或切换 Team 账号请在窗口中操作，完成后点击「我已完成验证，继续执行」以保存登录态并关闭窗口。'
            : '请在可见 Edge 窗口中手动登录 ChatGPT 主号并完成人机验证 / 2FA 验证（可在任务中心一键复制密码和实时动态码），登录完成后点击「我已完成验证，继续执行」。';

      await ctx.waitForUser(prompt, {
        markNeedsAuth: state === 'login' || state === 'cloudflare',
      });

      await ctx.sleep(1500);
      const afterState = await waitUntilSettledState(ctx, 8000);
      if (afterState === 'members_ready' || afterState === 'logged_in_other') {
        ctx.log('success', '已检测到 ChatGPT 登录态有效，正在保存隔离配置并关闭窗口。');
        return {
          summary: 'ChatGPT 登录会话已验证并保存就绪',
          sessionStatus: 'ready',
        };
      }

      ctx.log('warn', '尚未检测到已登录状态（可能仍在登录页或人机验证页），请继续在 Edge 中完成验证。');
    }
  },

  async syncSeats(ctx: TaskExecutionContext): Promise<AdapterActionResult> {
    const page = await ensureChatGptMembersPage(ctx);

    while (true) {
      ctx.throwIfCancelled();
      ctx.setStep('正在采集 ChatGPT Team 已加入成员列表...');

      // Ensure "Members" tab is selected if tab bar exists
      await clickFirstVisible(
        [
          page.getByRole('tab', { name: /^(members|active\s*members|成员|已加入成员)$/i }),
          page.locator('button[role="tab"]:has-text("Members")'),
          page.locator('button[role="tab"]:has-text("成员")'),
        ],
        1500,
      );
      await ctx.sleep(1000);

      const activeRows = await collectAllPagesRows(ctx, page);
      const parsedActive = parseChatGptScrapedRows(activeRows, 'active');
      ctx.log('info', `成员页提取到 ${parsedActive.length} 条记录。`);

      // Switch to "Pending invites" tab if available
      ctx.setStep('正在检查 ChatGPT Team 待接受邀请（Pending invites）...');
      const switchedToPending = await clickFirstVisible(
        [
          page.getByRole('tab', {
            name: /pending\s*invites?|invites?|待处理邀请|待接受|已邀请/i,
          }),
          page.getByRole('button', {
            name: /pending\s*invites?|待处理邀请|待接受邀请/i,
          }),
          page.locator('button:has-text("Pending invites")'),
          page.locator('button:has-text("待处理邀请")'),
          page.locator('a:has-text("Pending invites")'),
        ],
        2000,
      );

      let parsedPending: SyncedSeatMemberInput[] = [];
      if (switchedToPending) {
        await ctx.sleep(1500);
        const pendingRows = await collectAllPagesRows(ctx, page);
        parsedPending = parseChatGptScrapedRows(pendingRows, 'pending').map((item) => ({
          ...item,
          seatStatus: 'pending',
        }));
        ctx.log('info', `待接受邀请页提取到 ${parsedPending.length} 条记录。`);
      } else {
        ctx.log('info', '未检测到独立的 Pending invites 标签页，将以当前页综合识别结果为准。');
      }

      const combined = [...parsedActive, ...parsedPending];

      // Safeguard: never overwrite DB with empty list if DOM didn't match
      if (combined.length === 0) {
        await ctx.waitForUser(
          '未能在当前页面识别到任何 ChatGPT Team 成员记录。请检查 Edge 窗口是否已进入正确的 Team 工作区成员列表且列表加载完毕，确认后点击「我已完成验证，继续执行」重新采集，或取消本次同步。',
        );
        await ctx.sleep(1000);
        continue;
      }

      const merged = ctx.db.mergeSyncedMembers(ctx.account.id, combined);
      const activeCount = merged.members.filter((m) => m.seatStatus === 'active').length;
      const pendingCount = merged.members.filter((m) => m.seatStatus === 'pending').length;

      return {
        summary: `ChatGPT Team 席位同步完成：已上车 ${activeCount} 席，待接受 ${pendingCount} 席（新增 ${merged.added}，更新 ${merged.updated}，标记移除 ${merged.removed}）`,
        sessionStatus: 'ready',
        syncedAt: new Date().toISOString(),
      };
    }
  },

  async inviteMembers(
    ctx: TaskExecutionContext,
    invites: BatchInviteItem[],
  ): Promise<AdapterActionResult> {
    const emails = invites.map((item) => item.email.trim()).filter(Boolean);
    const page = await ensureChatGptMembersPage(ctx);

    ctx.setStep(`正在打开邀请成员弹窗（目标 ${emails.length} 人）...`);
    const openedDialog = await clickFirstVisible(
      [
        page.getByRole('button', {
          name: /invite\s*members?|add\s*members?|邀请成员|添加成员|邀请/i,
        }),
        page.locator('[data-testid*="invite" i]'),
        page.locator('button:has-text("Invite member")'),
        page.locator('button:has-text("Invite")'),
        page.locator('button:has-text("邀请成员")'),
      ],
      3500,
    );

    if (!openedDialog) {
      await ctx.waitForUser(
        `未能自动找到 ChatGPT Team 的「Invite member / 邀请成员」按钮。请在可见 Edge 窗口中手动打开邀请弹窗（拟邀请邮箱：${emails.join(', ')}），打开后点击「我已完成验证，继续执行」。`,
      );
    }

    await ctx.sleep(1000);
    const dialogRoot = page.locator('[role="dialog"]').first();
    const hasDialog = await dialogRoot.isVisible({ timeout: 3000 }).catch(() => false);
    const scope: Page | Locator = hasDialog ? dialogRoot : page;

    let emailInput = await findFirstVisible(
      [
        scope.locator('input[type="email"]'),
        scope.locator('input[placeholder*="email" i]'),
        scope.locator('input[placeholder*="邮箱"]'),
        scope.locator('input[placeholder*="地址"]'),
        scope.locator('textarea[placeholder*="email" i]'),
        scope.locator('textarea[placeholder*="邮箱"]'),
        scope.locator('textarea'),
        scope.locator('input[type="text"]'),
      ],
      3500,
    );

    if (!emailInput) {
      await ctx.waitForUser(
        `未能自动定位邀请邮箱输入框。请在可见 Edge 窗口中打开邀请弹窗，确保邮箱输入框可见后点击「我已完成验证，继续执行」（拟邀请：${emails.join(', ')}）。`,
      );
      emailInput = await findFirstVisible(
        [
          page.locator('[role="dialog"] input[type="email"]'),
          page.locator('[role="dialog"] input[placeholder*="email" i]'),
          page.locator('[role="dialog"] input[placeholder*="邮箱"]'),
          page.locator('[role="dialog"] textarea'),
          page.locator('[role="dialog"] input[type="text"]'),
        ],
        3000,
      );
    }

    let submitted = false;
    if (emailInput) {
      ctx.setStep(`正在填入受邀邮箱：${emails.join(', ')}`);
      const tagName = await emailInput
        .evaluate((el) => el.tagName.toLowerCase())
        .catch(() => 'input');

      await emailInput.click();
      if (tagName === 'textarea') {
        await emailInput.fill(emails.join('\n'));
      } else {
        for (let i = 0; i < emails.length; i += 1) {
          ctx.throwIfCancelled();
          await emailInput.fill(emails[i]);
          await page.keyboard.press('Enter');
          await ctx.sleep(300);
        }
      }

      await ctx.sleep(800);

      // Step 1 or single-step submit
      const clickSubmit = async (): Promise<boolean> => {
        const currentScope: Page | Locator = (await dialogRoot
          .isVisible({ timeout: 1000 })
          .catch(() => false))
          ? dialogRoot
          : page;
        return clickFirstVisible(
          [
            currentScope.getByRole('button', {
              name: /^(send\s*invites?|invite|next|continue|confirm|发送邀请|发送|邀请|下一步|确认发送|确认)$/i,
            }),
            currentScope.locator('button[type="submit"]'),
            currentScope.locator('button:has-text("Send invite")'),
            currentScope.locator('button:has-text("发送邀请")'),
          ],
          2500,
        );
      };

      const clickedFirst = await clickSubmit();
      if (clickedFirst) {
        await ctx.sleep(1500);

        // Handle optional 2-step confirmation screen ("Next" -> "Send invites")
        const stillInDialog = await dialogRoot.isVisible({ timeout: 1500 }).catch(() => false);
        if (stillInDialog) {
          const errorBeforeSecond = await readVisibleErrorAlert(page);
          if (errorBeforeSecond) {
            ctx.log('error', `ChatGPT 官方提示：${errorBeforeSecond}`);
            throw new PlatformOperationError(
              `ChatGPT 拒绝发送邀请：${errorBeforeSecond}`,
              errorBeforeSecond,
            );
          }

          const clickedSecond = await clickFirstVisible(
            [
              dialogRoot.getByRole('button', {
                name: /^(send\s*invites?|confirm|发送邀请|确认发送|确认)$/i,
              }),
              dialogRoot.locator('button[type="submit"]'),
            ],
            2000,
          );
          if (clickedSecond) {
            await ctx.sleep(2000);
          }
        }

        // Check for Cloudflare or re-login challenge triggered by submit
        const postState = await inspectChatGptPageState(page);
        if (postState === 'cloudflare' || postState === 'login') {
          await ctx.waitForUser(
            '发送邀请过程中触发了 Cloudflare 或安全验证，请在可见 Edge 窗口中手动完成验证并确认邀请已发送，然后点击「我已完成验证，继续执行」。',
            { markNeedsAuth: true },
          );
          submitted = true;
        } else {
          const errorAfter = await readVisibleErrorAlert(page);
          if (errorAfter) {
            ctx.log('error', `ChatGPT 官方提示：${errorAfter}`);
            throw new PlatformOperationError(
              `ChatGPT 发送邀请失败：${errorAfter}`,
              errorAfter,
            );
          }

          const dialogStillOpen = await dialogRoot.isVisible({ timeout: 1500 }).catch(() => false);
          if (!dialogStillOpen) {
            submitted = true;
          }
        }
      }
    }

    if (!submitted) {
      await ctx.waitForUser(
        `未能自动确认 ChatGPT Team 邀请发送完成。请在可见 Edge 窗口中核对受邀邮箱（${emails.join(', ')}）并手动点击发送，确认已发出后点击「我已完成验证，继续执行」（若未发送请点击取消）。`,
      );
    }

    // Update local seat records while preserving pre-saved customer metadata
    const now = new Date().toISOString();
    for (const item of invites) {
      const email = item.email.trim();
      if (!email) {
        continue;
      }
      ctx.db.upsertManualMember(ctx.account.id, {
        memberEmail: email,
        role: 'member',
        seatStatus: 'pending',
        sourceMode: 'synced',
        invitedAt: now,
        ...(item.nickname !== undefined ? { nickname: item.nickname } : {}),
        ...(item.contactInfo !== undefined ? { contactInfo: item.contactInfo } : {}),
        ...(item.memberExpireAt !== undefined ? { memberExpireAt: item.memberExpireAt } : {}),
        ...(item.feeNote !== undefined ? { feeNote: item.feeNote } : {}),
      });
    }

    return {
      summary: `已向 ${emails.length} 个邮箱发送 ChatGPT Team 邀请：${emails.join(', ')}`,
      sessionStatus: 'ready',
      syncedAt: now,
    };
  },

  async revokeInvite(
    ctx: TaskExecutionContext,
    memberEmail: string,
  ): Promise<AdapterActionResult> {
    const page = await ensureChatGptMembersPage(ctx);
    ctx.setStep(`正在查找待接受邀请：${memberEmail}...`);

    await clickFirstVisible(
      [
        page.getByRole('tab', {
          name: /pending\s*invites?|invites?|待处理邀请|待接受|已邀请/i,
        }),
        page.getByRole('button', { name: /pending\s*invites?|待处理邀请/i }),
      ],
      2500,
    );
    await ctx.sleep(1200);
    await filterTableByEmail(page, memberEmail);

    const row = await findRowLocatorByEmail(page, memberEmail);
    let revoked = false;

    if (row) {
      // Try direct Cancel/Revoke button inside the row first
      const directClicked = await clickFirstVisible(
        [
          row.getByRole('button', {
            name: /cancel\s*invite|revoke|remove|delete|撤回|取消邀请|取消|删除/i,
          }),
          row.locator('button:has-text("Cancel")'),
          row.locator('button:has-text("撤回")'),
          row.locator('button:has-text("取消")'),
        ],
        1500,
      );

      if (directClicked) {
        revoked = true;
      } else {
        // Fallback: open overflow menu ("..." / More) inside the row
        const menuOpened = await clickFirstVisible(
          [
            row.getByRole('button', { name: /more|actions|options|menu|更多|操作/i }),
            row.locator('button[aria-haspopup="menu"]'),
            row.locator('button').last(),
          ],
          1500,
        );
        if (menuOpened) {
          await ctx.sleep(500);
          revoked = await clickFirstVisible(
            [
              page.getByRole('menuitem', {
                name: /cancel\s*invite|revoke|delete|remove|撤回|取消邀请|删除/i,
              }),
              page.getByRole('button', {
                name: /cancel\s*invite|revoke|撤回|取消邀请/i,
              }),
            ],
            2000,
          );
        }
      }

      if (revoked) {
        await ctx.sleep(800);
        // Handle optional confirmation modal
        await clickFirstVisible(
          [
            page.locator('[role="dialog"]').getByRole('button', {
              name: /cancel\s*invite|revoke|confirm|remove|delete|确认|撤回|取消邀请/i,
            }),
          ],
          2000,
        );
        await ctx.sleep(1500);
      }
    }

    const postState = await inspectChatGptPageState(page);
    if (postState === 'cloudflare' || postState === 'login') {
      await ctx.waitForUser(
        `撤回「${memberEmail}」邀请时触发安全验证，请在可见 Edge 窗口中完成验证并确认撤回成功，然后点击「我已完成验证，继续执行」。`,
        { markNeedsAuth: true },
      );
      revoked = true;
    }

    if (!revoked) {
      await ctx.waitForUser(
        `未能自动完成「${memberEmail}」待接受邀请的撤回操作（可能界面改版或该邀请已不存在）。请在可见 Edge 窗口中检查并手动撤回该邀请，完成后点击「我已完成验证，继续执行」。`,
      );
    }

    const existing = ctx.db.getSeatMemberByAccountAndEmail(ctx.account.id, memberEmail);
    if (existing) {
      ctx.db.updateSeatMember(existing.id, {
        seatStatus: 'removed',
        sourceMode: 'synced',
      });
    }

    return {
      summary: `已撤回 ChatGPT Team 待接受邀请：${memberEmail}`,
      sessionStatus: 'ready',
      syncedAt: new Date().toISOString(),
    };
  },

  async removeMember(
    ctx: TaskExecutionContext,
    memberEmail: string,
  ): Promise<AdapterActionResult> {
    if (memberEmail.trim().toLowerCase() === ctx.account.email.trim().toLowerCase()) {
      throw new Error('安全保护：不允许自动移除车队主号自身（Owner）');
    }

    const page = await ensureChatGptMembersPage(ctx);
    ctx.setStep(`正在定位已上车成员：${memberEmail}...`);

    await clickFirstVisible(
      [
        page.getByRole('tab', { name: /^(members|active\s*members|成员|已加入成员)$/i }),
        page.locator('button[role="tab"]:has-text("Members")'),
        page.locator('button[role="tab"]:has-text("成员")'),
      ],
      1500,
    );
    await ctx.sleep(1000);
    await filterTableByEmail(page, memberEmail);

    const row = await findRowLocatorByEmail(page, memberEmail);
    let removed = false;

    if (row) {
      const rowText = (await row.textContent().catch(() => '')) ?? '';
      if (inferChatGptRole(rowText) === 'owner') {
        throw new Error(`安全保护：${memberEmail} 为工作区所有者（Owner），已终止移除操作`);
      }

      // Open overflow menu or direct remove button
      const directClicked = await clickFirstVisible(
        [
          row.getByRole('button', { name: /remove\s*member|remove|移除成员|移除/i }),
        ],
        1200,
      );

      if (directClicked) {
        removed = true;
      } else {
        const menuOpened = await clickFirstVisible(
          [
            row.getByRole('button', { name: /more|actions|options|menu|更多|操作/i }),
            row.locator('button[aria-haspopup="menu"]'),
            row.locator('button').last(),
          ],
          1500,
        );
        if (menuOpened) {
          await ctx.sleep(500);
          removed = await clickFirstVisible(
            [
              page.getByRole('menuitem', {
                name: /remove\s*member|remove\s*from\s*workspace|remove|移除成员|移出|移除/i,
              }),
              page.getByRole('button', {
                name: /remove\s*member|remove|移除成员|移除/i,
              }),
            ],
            2000,
          );
        }
      }

      if (removed) {
        await ctx.sleep(800);
        const confirmed = await clickFirstVisible(
          [
            page.locator('[role="dialog"]').getByRole('button', {
              name: /remove\s*member|remove|confirm|确认移除|移除|确认/i,
            }),
          ],
          2500,
        );
        if (!confirmed) {
          removed = false;
        } else {
          await ctx.sleep(1500);
        }
      }
    }

    const postState = await inspectChatGptPageState(page);
    if (postState === 'cloudflare' || postState === 'login') {
      await ctx.waitForUser(
        `移除成员「${memberEmail}」时触发安全验证，请在可见 Edge 窗口中完成验证并确认移除成功，然后点击「我已完成验证，继续执行」。`,
        { markNeedsAuth: true },
      );
      removed = true;
    }

    if (!removed) {
      await ctx.waitForUser(
        `未能自动完成移除成员「${memberEmail}」的操作（可能界面按钮差异或该成员已移出）。请在可见 Edge 窗口中手动移除该成员并确认生效后，点击「我已完成验证，继续执行」。`,
      );
    }

    const existing = ctx.db.getSeatMemberByAccountAndEmail(ctx.account.id, memberEmail);
    if (existing) {
      ctx.db.updateSeatMember(existing.id, {
        seatStatus: 'removed',
        sourceMode: 'synced',
      });
    }

    return {
      summary: `已从 ChatGPT Team 移除成员：${memberEmail}`,
      sessionStatus: 'ready',
      syncedAt: new Date().toISOString(),
    };
  },
};
