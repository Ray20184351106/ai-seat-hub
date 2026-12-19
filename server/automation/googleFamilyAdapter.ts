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

export const GOOGLE_FAMILY_DETAILS_URL = 'https://myaccount.google.com/family/details';
export const GOOGLE_FAMILIES_URL = 'https://families.google.com/families';

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const NAVIGATION_TIMEOUT_MS = 45_000;

export type GooglePageState =
  | 'recaptcha'
  | 'reauth'
  | 'signin'
  | 'no_family'
  | 'family_ready'
  | 'loading'
  | 'other';

export interface GoogleOfficialError {
  category: string;
  rawMessage: string;
}

export interface GoogleScrapedEntry {
  text: string;
  emails: string[];
  href?: string;
}

interface EvalElement {
  textContent: string | null;
  innerText?: string;
  href?: string;
  children: { length: number };
  getAttribute(name: string): string | null;
  querySelector(selector: string): EvalElement | null;
  querySelectorAll(selector: string): ArrayLike<EvalElement>;
}

interface EvalDocument {
  body: EvalElement | null;
  querySelector(selector: string): EvalElement | null;
  querySelectorAll(selector: string): ArrayLike<EvalElement>;
}

interface EvalGlobal {
  document: EvalDocument;
  getComputedStyle(el: EvalElement): { display?: string; visibility?: string };
}

function extractEmails(text: string): string[] {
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

/**
 * Classifies official Google Family error texts while preserving the verbatim message.
 */
export function classifyGoogleFamilyError(rawText: string): GoogleOfficialError | null {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 4) {
    return null;
  }

  const patterns: Array<{ category: string; regex: RegExp }> = [
    {
      category: '跨区限制（受邀账号与管理员不在同一国家/地区）',
      regex:
        /not\s+in\s+the\s+same\s+country|same\s+country|different\s+country|country\s+as\s+the\s+family|不在同一国家|同一个国家|所在国家或地区|国家\/地区不同|相同国家/i,
    },
    {
      category: '12 个月换组限制',
      regex:
        /12\s*months|once\s+every\s+12|switch\s+family\s+groups|12\s*个月|一年内|更换家庭组|切換家庭群組/i,
    },
    {
      category: '家庭组人数已满',
      regex:
        /family\s+group\s+is\s+full|maximum\s+number|up\s+to\s+6|already\s+has\s+5|can't\s+invite\s+more|人数已满|已达上限|最多.*6|家庭群組已滿/i,
    },
    {
      category: '目标账号已加入其他家庭组',
      regex:
        /already\s+in\s+a\s+family|another\s+family\s+group|already\s+part\s+of\s+a\s+family|已加入其他家庭组|已在.*家庭组|已在其他家庭群組/i,
    },
    {
      category: '账号类型受限（Workspace/学校/受监管账号无法加入）',
      regex:
        /google\s+workspace|g\s*suite|school\s+or\s+work|organization|can't\s+join\s+a\s+family|doesn't\s+meet|工作或学校|组织账号|无法加入家庭组|不符合加入条件/i,
    },
    {
      category: '重复邀请或已是家庭成员',
      regex:
        /already\s+invited|already\s+a\s+member|already\s+in\s+your\s+family|已经邀请|已是家庭成员|已在您的家庭组/i,
    },
    {
      category: '邮箱无效或不存在',
      regex:
        /couldn't\s+find|valid\s+email|enter\s+a\s+valid|找不到该|无效的电子邮件|请输入有效的/i,
    },
    {
      category: '操作受限或频率过高',
      regex:
        /too\s+many|try\s+again\s+later|something\s+went\s+wrong|unable\s+to\s+send|请稍后再试|操作过于频繁|无法发送邀请/i,
    },
  ];

  for (const { category, regex } of patterns) {
    if (regex.test(cleaned)) {
      return {
        category,
        rawMessage: cleaned,
      };
    }
  }

  return null;
}

export function inferGoogleMemberStatusAndRole(
  entryText: string,
  href?: string,
): { role: SeatRole; seatStatus: 'active' | 'pending' } {
  const lower = entryText.toLowerCase();
  const hrefLower = (href ?? '').toLowerCase();

  const isPending =
    hrefLower.includes('/invite') ||
    hrefLower.includes('/pending') ||
    /\binvited\b|\binvitation\s+sent\b|\bpending\b|\bawaiting\b/.test(lower) ||
    /已邀请|已发送邀请|待接受|等待接受|已邀請|等待回覆/.test(entryText);

  if (isPending) {
    return { role: 'member', seatStatus: 'pending' };
  }

  const isOwner =
    /\bfamily\s+manager\b|\bmanager\b/.test(lower) ||
    /家庭管理员|家庭群組管理員|管理员/.test(entryText);
  if (isOwner) {
    return { role: 'owner', seatStatus: 'active' };
  }

  const isParent = /\bparent\b/.test(lower) || /家长|家長/.test(entryText);
  if (isParent) {
    return { role: 'admin', seatStatus: 'active' };
  }

  return { role: 'member', seatStatus: 'active' };
}

/**
 * Pure parser converting scraped Google Family entries into deduplicated SyncedSeatMemberInput[].
 */
export function parseGoogleFamilyMembers(
  entries: GoogleScrapedEntry[],
  hostEmail: string,
  sawFamilyManagerRow = false,
): SyncedSeatMemberInput[] {
  const deduped = new Map<string, SyncedSeatMemberInput>();
  const roleWeight: Record<SeatRole, number> = { owner: 3, admin: 2, member: 1 };
  const hostLower = hostEmail.trim().toLowerCase();

  for (const entry of entries) {
    const emails = entry.emails.length > 0 ? entry.emails : extractEmails(entry.text);
    const { role, seatStatus } = inferGoogleMemberStatusAndRole(entry.text, entry.href);

    if (emails.length === 0) {
      if (role === 'owner' && hostEmail.trim()) {
        const existingHost = deduped.get(hostLower);
        if (!existingHost) {
          deduped.set(hostLower, {
            email: hostEmail.trim(),
            role: 'owner',
            seatStatus: 'active',
          });
        }
      }
      continue;
    }

    const email = emails[0];
    const key = email.toLowerCase();
    const resolvedRole: SeatRole = key === hostLower ? 'owner' : role;
    const resolvedStatus: 'active' | 'pending' = key === hostLower ? 'active' : seatStatus;

    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, {
        email,
        role: resolvedRole,
        seatStatus: resolvedStatus,
      });
    } else {
      deduped.set(key, {
        email: prev.email,
        role: roleWeight[resolvedRole] > roleWeight[prev.role] ? resolvedRole : prev.role,
        seatStatus:
          prev.seatStatus === 'active' || resolvedStatus === 'active' ? 'active' : 'pending',
      });
    }
  }

  if (sawFamilyManagerRow && hostEmail.trim() && !deduped.has(hostLower)) {
    deduped.set(hostLower, {
      email: hostEmail.trim(),
      role: 'owner',
      seatStatus: 'active',
    });
  }

  return Array.from(deduped.values());
}

/**
 * Read-only inspection of Google Account / Family page state.
 * Never clicks reCAPTCHA or auto-submits passwords/2FA.
 */
async function inspectGooglePageState(page: Page): Promise<GooglePageState> {
  const url = page.url();
  const urlLower = url.toLowerCase();

  let snapshot: {
    bodyText: string;
    hasRecaptcha: boolean;
    hasPasswordInput: boolean;
    hasCreateFamily: boolean;
    hasFamilySignals: boolean;
  };

  try {
    snapshot = await page.evaluate(() => {
      const doc = (globalThis as unknown as EvalGlobal).document;
      const bodyText = (doc.body?.innerText || '').slice(0, 10000);
      const hasRecaptcha = Boolean(
        doc.querySelector(
          'iframe[src*="recaptcha"], #captchaimg, .g-recaptcha, [aria-label*="reCAPTCHA" i]',
        ),
      );
      const hasPasswordInput = Boolean(
        doc.querySelector('input[type="password"]:not([aria-hidden="true"])'),
      );
      const hasCreateFamily =
        /create\s+a\s+family\s+group|start\s+a\s+family\s+group/i.test(bodyText) ||
        /创建家庭组|建立家庭群組/.test(bodyText);
      const hasFamilySignals =
        Boolean(
          doc.querySelector(
            'a[href*="/family/member"], a[href*="/family/invite"], a[href*="/family/pending"], [role="listitem"]',
          ),
        ) ||
        /family\s+manager|your\s+family\s+on\s+google|send\s+invitations|invite\s+family\s+members|manage\s+family\s+group/i.test(
          bodyText,
        ) ||
        /家庭管理员|家庭成员|发送邀请|邀请家庭成员|管理家庭组|您在\s*Google\s*上的家庭组|家庭群組/.test(
          bodyText,
        );

      return {
        bodyText,
        hasRecaptcha,
        hasPasswordInput,
        hasCreateFamily,
        hasFamilySignals,
      };
    });
  } catch {
    return 'loading';
  }

  const bodyLower = snapshot.bodyText.toLowerCase();

  if (
    snapshot.hasRecaptcha ||
    /i'm not a robot|verify you're not a robot|type the text you hear or see/i.test(bodyLower) ||
    /进行人机身份验证|我不是机器人/.test(snapshot.bodyText)
  ) {
    return 'recaptcha';
  }

  const isAccountsHost = urlLower.includes('accounts.google.com');
  const looksReauth =
    (isAccountsHost &&
      (urlLower.includes('/challenge/') ||
        urlLower.includes('/reauth') ||
        urlLower.includes('rart=') ||
        urlLower.includes('/pwd'))) ||
    /verify\s+it['’]s\s+you|confirm\s+your\s+password|2-step\s+verification|use\s+your\s+passkey/i.test(
      bodyLower,
    ) ||
    /验证您的身份|输入您的密码|确认您的密码|两步验证|通行密钥|驗證您的身分/.test(snapshot.bodyText);

  if (looksReauth) {
    return 'reauth';
  }

  if (
    isAccountsHost ||
    (snapshot.hasPasswordInput && !urlLower.includes('myaccount.google.com/family'))
  ) {
    return 'signin';
  }

  if (snapshot.bodyText.trim().length < 20) {
    return 'loading';
  }

  const isFamilyDomain =
    urlLower.includes('myaccount.google.com/family') ||
    urlLower.includes('families.google.com');

  if (isFamilyDomain) {
    if (snapshot.hasFamilySignals) {
      return 'family_ready';
    }
    if (snapshot.hasCreateFamily) {
      return 'no_family';
    }
  }

  if (snapshot.hasFamilySignals) {
    return 'family_ready';
  }

  return 'other';
}

async function safeGoto(page: Page, url: string): Promise<void> {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/ERR_ABORTED|interrupted by another navigation/i.test(msg)) {
      throw err;
    }
  }
}

async function waitUntilSettledGoogleState(
  ctx: TaskExecutionContext,
  maxWaitMs = 10_000,
): Promise<GooglePageState> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    ctx.throwIfCancelled();
    const page = await ctx.getPage();
    const state = await inspectGooglePageState(page);
    if (state !== 'loading') {
      return state;
    }
    await ctx.sleep(1000);
  }
  const page = await ctx.getPage();
  return inspectGooglePageState(page);
}

/**
 * Checks if Google triggered reCAPTCHA, Re-authentication (password/2FA), or Sign-in.
 * Strictly pauses for manual user completion in the visible Edge window.
 */
async function handleGoogleAuthGateIfPresent(
  ctx: TaskExecutionContext,
  actionLabel: string,
): Promise<boolean> {
  let paused = false;

  while (true) {
    ctx.throwIfCancelled();
    const state = await waitUntilSettledGoogleState(ctx, 8000);

    if (state === 'recaptcha') {
      paused = true;
      await ctx.waitForUser(
        `在执行「${actionLabel}」时检测到 Google reCAPTCHA 人机验证，请在可见 Edge 窗口中手动完成验证，完成后点击「我已完成验证，继续执行」。`,
      );
      await ctx.sleep(1500);
      continue;
    }

    if (state === 'reauth') {
      paused = true;
      await ctx.waitForUser(
        `在执行「${actionLabel}」时 Google 要求二次密码/身份验证（Re-authentication），请在可见 Edge 窗口中手动输入密码或完成 2FA 验证（可在任务中心一键复制密码与实时动态码），验证通过后点击「我已完成验证，继续执行」。`,
      );
      await ctx.sleep(2000);
      continue;
    }

    if (state === 'signin') {
      paused = true;
      await ctx.waitForUser(
        `当前 Google 账号未登录或会话已失效，请在可见 Edge 窗口中手动完成登录与两步验证（可在任务中心一键复制密码与动态码），登录完成后点击「我已完成验证，继续执行」。`,
        { markNeedsAuth: true },
      );
      await ctx.sleep(2000);
      continue;
    }

    return paused;
  }
}

async function ensureOnGoogleFamilyPage(ctx: TaskExecutionContext): Promise<Page> {
  ctx.setStep('正在打开 Google 家庭组管理页...');
  const initialPage = await ctx.getPage();
  await safeGoto(initialPage, GOOGLE_FAMILY_DETAILS_URL);
  await ctx.sleep(2000);

  let triedSecondaryUrl = false;

  while (true) {
    ctx.throwIfCancelled();
    await handleGoogleAuthGateIfPresent(ctx, '进入 Google 家庭组');

    const state = await waitUntilSettledGoogleState(ctx, 8000);
    const page = await ctx.getPage();

    if (state === 'family_ready') {
      ctx.log('info', `已就绪于 Google 家庭组管理页：${page.url()}`);
      return page;
    }

    if (state === 'no_family') {
      throw new PlatformOperationError(
        '该 Google 账号当前尚未创建家庭组，请先在 Google 中创建家庭组后再执行操作。',
        'Create a family group / 未创建家庭组',
      );
    }

    if (!triedSecondaryUrl) {
      triedSecondaryUrl = true;
      ctx.log('info', '正在尝试备用 Google 家庭组入口 https://families.google.com/families ...');
      await safeGoto(page, GOOGLE_FAMILIES_URL);
      await ctx.sleep(2000);
      continue;
    }

    await ctx.waitForUser(
      '当前页面未停留在 Google 家庭组管理页。请在可见 Edge 窗口中手动打开 https://myaccount.google.com/family/details 并确认家庭成员列表可见，然后点击「我已完成验证，继续执行」。',
    );
    await ctx.sleep(1500);
  }
}

async function clickFirstVisible(locators: Locator[], timeoutMs = 2500): Promise<boolean> {
  for (const locator of locators) {
    try {
      const first = locator.first();
      if (await first.isVisible({ timeout: timeoutMs })) {
        await first.click({ timeout: 5000 });
        return true;
      }
    } catch {
      // Try next locator
    }
  }
  return false;
}

async function findFirstVisible(locators: Locator[], timeoutMs = 2500): Promise<Locator | null> {
  for (const locator of locators) {
    try {
      const first = locator.first();
      if (await first.isVisible({ timeout: timeoutMs })) {
        return first;
      }
    } catch {
      // Try next locator
    }
  }
  return null;
}

/**
 * Inspects visible alerts, dialogs, and error banners for official Google Family errors.
 */
async function extractGoogleOfficialError(page: Page): Promise<GoogleOfficialError | null> {
  const candidates = await page
    .evaluate(() => {
      const win = globalThis as unknown as EvalGlobal;
      const doc = win.document;
      const texts: string[] = [];
      const seen = new Set<string>();
      const pushText = (raw: string | null | undefined) => {
        const cleaned = (raw || '').replace(/\s+/g, ' ').trim();
        if (cleaned.length >= 4 && cleaned.length <= 500 && !seen.has(cleaned)) {
          seen.add(cleaned);
          texts.push(cleaned);
        }
      };

      const selectors = [
        '[role="alert"]',
        '[aria-live="assertive"]',
        '[aria-live="polite"]',
        '[role="dialog"]',
        '.o6cuMc',
        '.Ekjuhf',
        '.dEOOab',
        '[data-error]',
      ];

      for (const sel of selectors) {
        const nodes = Array.from(doc.querySelectorAll(sel));
        for (const node of nodes) {
          const style = win.getComputedStyle(node);
          if (style.display === 'none' || style.visibility === 'hidden') {
            continue;
          }
          pushText(node.textContent);
        }
      }

      // Also scan body paragraphs/divs that contain known restriction wording
      const bodyText = (doc.body?.innerText || '').slice(0, 8000);
      for (const line of bodyText.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.length >= 8 && trimmed.length <= 300) {
          pushText(trimmed);
        }
      }

      return texts;
    })
    .catch(() => [] as string[]);

  for (const text of candidates) {
    const classified = classifyGoogleFamilyError(text);
    if (classified) {
      return classified;
    }
  }

  // Fallback: return explicit [role="alert"] text even if wording is novel
  const explicitAlert = await page
    .evaluate(() => {
      const doc = (globalThis as unknown as EvalGlobal).document;
      const alerts = Array.from(doc.querySelectorAll('[role="alert"]'));
      for (const alert of alerts) {
        const text = (alert.textContent || '').replace(/\s+/g, ' ').trim();
        if (text.length >= 6 && text.length <= 400) {
          return text;
        }
      }
      return null;
    })
    .catch(() => null);

  if (explicitAlert) {
    return {
      category: 'Google 官方拒绝或异常提示',
      rawMessage: explicitAlert,
    };
  }

  return null;
}

async function scrapeGoogleFamilyOverview(page: Page): Promise<{
  entries: GoogleScrapedEntry[];
  detailLinksMissingEmail: Array<{ href: string; text: string }>;
  sawFamilyManagerRow: boolean;
}> {
  return page.evaluate(() => {
    const doc = (globalThis as unknown as EvalGlobal).document;
    const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const entries: Array<{ text: string; emails: string[]; href?: string }> = [];
    const detailLinksMissingEmail: Array<{ href: string; text: string }> = [];
    const seenKeys = new Set<string>();
    const seenDetailHrefs = new Set<string>();
    let sawFamilyManagerRow = false;

    const recordElement = (el: EvalElement, href?: string) => {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length > 500) {
        return;
      }

      if (/family\s+manager|家庭管理员|家庭群組管理員/i.test(text)) {
        sawFamilyManagerRow = true;
      }

      const matches = text.match(emailRe);
      const emails: string[] = matches
        ? Array.from(new Set(matches.map((m: string) => m.trim().replace(/[.,;:!?)\]]+$/, ''))))
        : [];

      if (emails.length > 0) {
        const key = `${emails[0].toLowerCase()}|${href || ''}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          entries.push({ text, emails, href });
        }
      } else if (
        href &&
        (/\/family\/(member|invite|pending)/i.test(href) || /\/families\/(member|invite)/i.test(href))
      ) {
        if (!seenDetailHrefs.has(href)) {
          seenDetailHrefs.add(href);
          detailLinksMissingEmail.push({ href, text });
        }
      }
    };

    // Priority 1: explicit member / invitation links
    const memberLinks = Array.from(
      doc.querySelectorAll(
        'a[href*="/family/member"], a[href*="/family/invite"], a[href*="/family/pending"], a[href*="/families/member"], a[href*="/families/invite"]',
      ),
    );
    for (const link of memberLinks) {
      const href = link.href || link.getAttribute('href') || '';
      if (/\/family\/invite(\?|$|#)/i.test(href) && !/\/family\/invite\//i.test(href)) {
        // Skip the generic "Send invitations" CTA link
        continue;
      }
      recordElement(link, href);
    }

    // Priority 2: list items & member cards
    const listItems = Array.from(
      doc.querySelectorAll('[role="listitem"], main li, [data-member-id], [data-email]'),
    );
    for (const item of listItems) {
      const anchor = item.querySelector('a[href]');
      const dataEmail = item.getAttribute('data-email');
      if (dataEmail) {
        const text = `${(item.textContent || '').replace(/\s+/g, ' ').trim()} ${dataEmail}`.trim();
        const key = `${dataEmail.toLowerCase()}|data-email`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          entries.push({ text, emails: [dataEmail], href: anchor?.href });
        }
      } else {
        recordElement(item, anchor?.href);
      }
    }

    // Priority 3: smallest blocks containing an email inside main
    if (entries.length === 0) {
      const root = doc.querySelector('main') || doc.body;
      if (root) {
        const blocks = Array.from(root.querySelectorAll('div, section, li, a'));
        for (const el of blocks) {
          if (el.children.length > 6) {
            continue;
          }
          const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (text.length > 260) {
            continue;
          }
          const matches = text.match(emailRe);
          if (matches && matches.length === 1) {
            recordElement(el);
          }
        }
      }
    }

    return {
      entries,
      detailLinksMissingEmail,
      sawFamilyManagerRow,
    };
  });
}

async function findGoogleMemberElementByEmail(
  page: Page,
  memberEmail: string,
): Promise<{ inlineLocator: Locator | null; detailHref: string | null }> {
  const escaped = memberEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const emailRegex = new RegExp(escaped, 'i');

  const inlineLocator = await findFirstVisible(
    [
      page.locator('a[href*="/family/"]').filter({ hasText: emailRegex }),
      page.locator('[role="listitem"]').filter({ hasText: emailRegex }),
      page.locator('main li').filter({ hasText: emailRegex }),
    ],
    2000,
  );

  if (inlineLocator) {
    return { inlineLocator, detailHref: null };
  }

  // Fallback: inspect detail links whose summary card omitted the email address
  const overview = await scrapeGoogleFamilyOverview(page);
  const originalUrl = page.url();

  for (const link of overview.detailLinksMissingEmail.slice(0, 8)) {
    await safeGoto(page, link.href);
    await page.waitForTimeout(1200);
    const bodyText = await page
      .evaluate(() => (globalThis as unknown as EvalGlobal).document.body?.innerText || '')
      .catch(() => '');
    const emails = extractEmails(bodyText);
    if (emails.some((e) => e.toLowerCase() === memberEmail.toLowerCase())) {
      return { inlineLocator: null, detailHref: link.href };
    }
  }

  if (page.url() !== originalUrl) {
    await safeGoto(page, originalUrl);
    await page.waitForTimeout(1000);
  }

  return { inlineLocator: null, detailHref: null };
}

export const googleFamilyAdapter: ProviderAdapter = {
  provider: 'gemini',

  async openLogin(ctx: TaskExecutionContext): Promise<AdapterActionResult> {
    ctx.setStep('正在打开 Google 家庭组登录页面...');
    const page = await ctx.getPage();
    await safeGoto(page, GOOGLE_FAMILY_DETAILS_URL);
    await ctx.sleep(2000);

    while (true) {
      ctx.throwIfCancelled();
      const state = await waitUntilSettledGoogleState(ctx, 8000);

      const prompt =
        state === 'recaptcha'
          ? '检测到 Google reCAPTCHA 人机验证。请在可见 Edge 窗口中手动完成验证与登录，进入 Google 家庭组后点击「我已完成验证，继续执行」。'
          : state === 'family_ready' || state === 'no_family'
            ? '独立隔离 Edge 窗口已打开且当前检测到已登录 Google 账号。如需切换账号或核对家庭组请在窗口中操作，完成后点击「我已完成验证，继续执行」以保存登录态并关闭窗口。'
            : '请在可见 Edge 窗口中手动登录 Google 主号并完成两步验证 / 通行密钥校验（可在任务中心一键复制密码与 2FA 动态码），登录后点击「我已完成验证，继续执行」。';

      await ctx.waitForUser(prompt, {
        markNeedsAuth: state === 'signin' || state === 'recaptcha',
      });

      await ctx.sleep(1500);
      const afterState = await waitUntilSettledGoogleState(ctx, 8000);
      if (afterState !== 'signin' && afterState !== 'reauth' && afterState !== 'recaptcha') {
        ctx.log('success', '已检测到 Google 账号登录会话有效，正在保存隔离目录并关闭窗口。');
        return {
          summary: 'Google 账号登录会话已验证并保存就绪',
          sessionStatus: 'ready',
        };
      }

      ctx.log('warn', '尚未检测到已通过 Google 登录/校验页面，请继续在 Edge 窗口中完成验证。');
    }
  },

  async syncSeats(ctx: TaskExecutionContext): Promise<AdapterActionResult> {
    const page = await ensureOnGoogleFamilyPage(ctx);

    while (true) {
      ctx.throwIfCancelled();
      ctx.setStep('正在采集 Google 家庭组成员与待接受邀请...');
      await ctx.sleep(1200);

      const overview = await scrapeGoogleFamilyOverview(page);
      const entries = [...overview.entries];
      const baseUrl = page.url();

      // If any member/invite cards omit email on overview, visit their read-only detail view to extract email
      if (overview.detailLinksMissingEmail.length > 0) {
        ctx.log(
          'info',
          `检测到 ${overview.detailLinksMissingEmail.length} 个成员卡片未直接展示邮箱，正在逐个读取详情...`,
        );
        for (const item of overview.detailLinksMissingEmail.slice(0, 8)) {
          ctx.throwIfCancelled();
          await safeGoto(page, item.href);
          await ctx.sleep(1200);
          await handleGoogleAuthGateIfPresent(ctx, '读取家庭成员详情');

          const livePage = await ctx.getPage();
          const detailText = await livePage
            .evaluate(() => ((globalThis as unknown as EvalGlobal).document.body?.innerText || '').slice(0, 4000))
            .catch(() => '');
          const detailEmails = extractEmails(detailText);
          if (detailEmails.length > 0) {
            entries.push({
              text: `${item.text} ${detailText.slice(0, 300)}`,
              emails: detailEmails,
              href: item.href,
            });
          }
        }
        await safeGoto(await ctx.getPage(), baseUrl);
        await ctx.sleep(1000);
      }

      const synced = parseGoogleFamilyMembers(
        entries,
        ctx.account.email,
        overview.sawFamilyManagerRow,
      );

      if (synced.length === 0) {
        await ctx.waitForUser(
          '未能在当前页面识别到任何 Google 家庭组成员信息。请确认 Edge 窗口已进入正确的 Google 账号家庭组管理页（https://myaccount.google.com/family/details）并加载完成，然后点击「我已完成验证，继续执行」重新采集。',
        );
        await ctx.sleep(1000);
        continue;
      }

      const merged = ctx.db.mergeSyncedMembers(ctx.account.id, synced);
      const activeCount = merged.members.filter((m) => m.seatStatus === 'active').length;
      const pendingCount = merged.members.filter((m) => m.seatStatus === 'pending').length;

      return {
        summary: `Google 家庭组席位同步完成：已加入 ${activeCount} 人（含管理员），已邀请待接受 ${pendingCount} 人（新增 ${merged.added}，更新 ${merged.updated}，标记移除 ${merged.removed}）`,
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
    let page = await ensureOnGoogleFamilyPage(ctx);

    ctx.setStep(`正在进入 Google 家庭组邀请入口（目标 ${emails.length} 人）...`);
    const clickedInvite = await clickFirstVisible(
      [
        page.getByRole('button', {
          name: /send\s+invitations?|invite\s+family\s+members?|add\s+member|发送邀请|邀请家庭成员|邀請家庭成員/i,
        }),
        page.getByRole('link', {
          name: /send\s+invitations?|invite\s+family\s+members?|发送邀请|邀请家庭成员|邀請家庭成員/i,
        }),
        page.locator('a[href*="/family/invite"], a[href*="/families/invite"]'),
      ],
      3500,
    );

    if (!clickedInvite) {
      // Check if family group is already full before falling back to direct invite URL
      const preError = await extractGoogleOfficialError(page);
      if (preError) {
        ctx.log('error', `Google 官方限制（${preError.category}）原文：${preError.rawMessage}`);
        throw new PlatformOperationError(
          `Google 家庭组邀请受限（${preError.category}）：${preError.rawMessage}`,
          preError.rawMessage,
        );
      }

      await safeGoto(page, 'https://myaccount.google.com/family/invite');
    }

    await ctx.sleep(2000);

    // Google frequently triggers Password Re-authentication here — seamlessly pause for human input
    await handleGoogleAuthGateIfPresent(ctx, '邀请 Google 家庭成员');
    page = await ctx.getPage();

    const gateError = await extractGoogleOfficialError(page);
    if (gateError) {
      ctx.log('error', `Google 官方错误（${gateError.category}）原文：${gateError.rawMessage}`);
      throw new PlatformOperationError(
        `Google 家庭组拒绝邀请（${gateError.category}）：${gateError.rawMessage}`,
        gateError.rawMessage,
      );
    }

    let emailInput = await findFirstVisible(
      [
        page.locator('input[type="email"]'),
        page.locator('input[aria-label*="email" i]'),
        page.locator('input[aria-label*="邮箱"]'),
        page.locator('input[aria-label*="电子邮件"]'),
        page.locator('input[placeholder*="email" i]'),
        page.locator('input[placeholder*="邮箱"]'),
        page.locator('input[placeholder*="电子邮件"]'),
        page.locator('input[role="combobox"]'),
      ],
      3500,
    );

    if (!emailInput) {
      await ctx.waitForUser(
        `未能自动定位 Google 家庭组邀请邮箱输入框。请在可见 Edge 窗口中打开「发送邀请 / Send invitations」表单页（目标邮箱：${emails.join(', ')}），表单就绪后点击「我已完成验证，继续执行」。`,
      );
      page = await ctx.getPage();
      emailInput = await findFirstVisible(
        [
          page.locator('input[type="email"]'),
          page.locator('input[aria-label*="email" i]'),
          page.locator('input[aria-label*="邮箱"]'),
          page.locator('input[aria-label*="电子邮件"]'),
          page.locator('input[role="combobox"]'),
          page.locator('input[type="text"]'),
        ],
        3000,
      );
    }

    let confirmedSent = false;

    if (emailInput) {
      ctx.setStep(`正在填入受邀 Google 邮箱：${emails.join(', ')}`);
      await emailInput.click();
      for (const email of emails) {
        ctx.throwIfCancelled();
        await emailInput.fill(email);
        await page.keyboard.press('Enter');
        await ctx.sleep(400);
      }

      await ctx.sleep(800);
      const clickedSend = await clickFirstVisible(
        [
          page.getByRole('button', { name: /^(send|send\s+invitations?|发送|发送邀请|傳送)$/i }),
          page.locator('button[type="submit"]'),
        ],
        3000,
      );

      if (clickedSend) {
        await ctx.sleep(2000);

        // Handle Re-authentication if triggered upon submitting Send
        await handleGoogleAuthGateIfPresent(ctx, '确认发送 Google 家庭组邀请');
        page = await ctx.getPage();

        // Capture any official Google restriction (cross-region, 12-month cooldown, full, etc.)
        const postError = await extractGoogleOfficialError(page);
        if (postError) {
          ctx.log(
            'error',
            `Google 官方错误（${postError.category}）原文：${postError.rawMessage}`,
          );
          throw new PlatformOperationError(
            `Google 家庭组邀请失败（${postError.category}）：${postError.rawMessage}`,
            postError.rawMessage,
          );
        }

        const bodyText = await page
          .evaluate(() => ((globalThis as unknown as EvalGlobal).document.body?.innerText || '').slice(0, 6000))
          .catch(() => '');
        if (
          /invitation\s+sent|invitations\s+sent|got\s+it/i.test(bodyText) ||
          /已发送邀请|邀请已发送|知道了|已傳送邀請/.test(bodyText)
        ) {
          confirmedSent = true;
          await clickFirstVisible(
            [
              page.getByRole('button', { name: /^(got\s+it|done|close|ok|知道了|完成|关闭)$/i }),
            ],
            1500,
          );
        }
      }
    }

    if (!confirmedSent) {
      await ctx.waitForUser(
        `未能自动确认 Google 家庭组邀请发送结果。请在可见 Edge 窗口中核对邮箱（${emails.join(', ')}）并完成发送（如弹出密码验证或错误提示请查看），确认发送成功后点击「我已完成验证，继续执行」，否则点击取消。`,
      );
      page = await ctx.getPage();
      const manualError = await extractGoogleOfficialError(page);
      if (manualError) {
        ctx.log(
          'error',
          `Google 官方错误（${manualError.category}）原文：${manualError.rawMessage}`,
        );
        throw new PlatformOperationError(
          `Google 家庭组邀请失败（${manualError.category}）：${manualError.rawMessage}`,
          manualError.rawMessage,
        );
      }
    }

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
      summary: `已发送 Google 家庭组邀请（${emails.length} 人）：${emails.join(', ')}`,
      sessionStatus: 'ready',
      syncedAt: now,
    };
  },

  async revokeInvite(
    ctx: TaskExecutionContext,
    memberEmail: string,
  ): Promise<AdapterActionResult> {
    let page = await ensureOnGoogleFamilyPage(ctx);
    ctx.setStep(`正在查找 Google 家庭组待接受邀请：${memberEmail}...`);

    const located = await findGoogleMemberElementByEmail(page, memberEmail);
    let revoked = false;

    if (located.inlineLocator) {
      await located.inlineLocator.click().catch(() => {});
      await ctx.sleep(1500);
    } else if (located.detailHref) {
      await safeGoto(page, located.detailHref);
      await ctx.sleep(1500);
    }

    if (located.inlineLocator || located.detailHref) {
      await handleGoogleAuthGateIfPresent(ctx, `查看待接受邀请 ${memberEmail}`);
      page = await ctx.getPage();

      const clickedCancel = await clickFirstVisible(
        [
          page.getByRole('button', {
            name: /cancel\s+invitation|cancel\s+invite|revoke|delete\s+invitation|取消邀请|撤回邀请|刪除邀請/i,
          }),
          page.getByRole('link', {
            name: /cancel\s+invitation|cancel\s+invite|取消邀请|撤回邀请/i,
          }),
        ],
        3000,
      );

      if (clickedCancel) {
        await ctx.sleep(1200);
        await handleGoogleAuthGateIfPresent(ctx, `取消邀请 ${memberEmail}`);
        page = await ctx.getPage();

        // Confirm cancellation modal if shown
        await clickFirstVisible(
          [
            page.locator('[role="dialog"]').getByRole('button', {
              name: /cancel\s+invitation|confirm|yes|cancel|取消邀请|确认|确定/i,
            }),
          ],
          2000,
        );
        await ctx.sleep(1500);

        const officialError = await extractGoogleOfficialError(page);
        if (officialError) {
          ctx.log(
            'error',
            `Google 官方错误（${officialError.category}）原文：${officialError.rawMessage}`,
          );
          throw new PlatformOperationError(
            `Google 撤回邀请失败（${officialError.category}）：${officialError.rawMessage}`,
            officialError.rawMessage,
          );
        }

        revoked = true;
      }
    }

    if (!revoked) {
      await ctx.waitForUser(
        `未能自动完成撤回「${memberEmail}」的 Google 家庭组邀请。请在可见 Edge 窗口中手动找到该待接受邀请并点击「取消邀请 / Cancel invitation」，完成后点击「我已完成验证，继续执行」。`,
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
      summary: `已撤回 Google 家庭组待接受邀请：${memberEmail}`,
      sessionStatus: 'ready',
      syncedAt: new Date().toISOString(),
    };
  },

  async removeMember(
    ctx: TaskExecutionContext,
    memberEmail: string,
  ): Promise<AdapterActionResult> {
    if (memberEmail.trim().toLowerCase() === ctx.account.email.trim().toLowerCase()) {
      throw new Error('安全保护：不允许自动移除 Google 家庭组管理员自身（Owner）');
    }

    let page = await ensureOnGoogleFamilyPage(ctx);
    ctx.setStep(`正在查找 Google 家庭组成员：${memberEmail}...`);

    const located = await findGoogleMemberElementByEmail(page, memberEmail);
    let removed = false;

    if (located.inlineLocator) {
      await located.inlineLocator.click().catch(() => {});
      await ctx.sleep(1500);
    } else if (located.detailHref) {
      await safeGoto(page, located.detailHref);
      await ctx.sleep(1500);
    }

    if (located.inlineLocator || located.detailHref) {
      await handleGoogleAuthGateIfPresent(ctx, `打开成员详情 ${memberEmail}`);
      page = await ctx.getPage();

      const clickedRemove = await clickFirstVisible(
        [
          page.getByRole('button', { name: /remove\s+member|移除成员|移除成員/i }),
          page.getByRole('link', { name: /remove\s+member|移除成员|移除成員/i }),
        ],
        3000,
      );

      if (clickedRemove) {
        await ctx.sleep(1500);

        // Google almost always requires password re-authentication before removing a family member
        await handleGoogleAuthGateIfPresent(ctx, `移除家庭成员 ${memberEmail}`);
        page = await ctx.getPage();

        const confirmed = await clickFirstVisible(
          [
            page.locator('[role="dialog"]').getByRole('button', {
              name: /^(remove|remove\s+member|confirm|移除|移除成员|确认)$/i,
            }),
            page.getByRole('button', {
              name: /^(remove|remove\s+member|移除|移除成员)$/i,
            }),
          ],
          3000,
        );

        await ctx.sleep(1500);
        await handleGoogleAuthGateIfPresent(ctx, `确认移除家庭成员 ${memberEmail}`);
        page = await ctx.getPage();

        const officialError = await extractGoogleOfficialError(page);
        if (officialError) {
          ctx.log(
            'error',
            `Google 官方错误（${officialError.category}）原文：${officialError.rawMessage}`,
          );
          throw new PlatformOperationError(
            `Google 移除成员失败（${officialError.category}）：${officialError.rawMessage}`,
            officialError.rawMessage,
          );
        }

        removed = confirmed;
      }
    }

    if (!removed) {
      await ctx.waitForUser(
        `未能自动完成移除 Google 家庭组成员「${memberEmail}」。请在可见 Edge 窗口中手动移除该成员并完成 Google 二次密码验证，确认移除生效后点击「我已完成验证，继续执行」。`,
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
      summary: `已将成员移出 Google 家庭组：${memberEmail}`,
      sessionStatus: 'ready',
      syncedAt: new Date().toISOString(),
    };
  },
};
