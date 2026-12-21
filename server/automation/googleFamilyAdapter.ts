import type { AccountDTO, BatchInviteItem } from '../../shared/types.js';
import type {
  BrowserExecutableInfo,
  BrowserLaunchPlan,
  ProviderDirectAdapter,
} from './browserManager.js';

export const GOOGLE_ACCOUNT_HOME_URL = 'https://myaccount.google.com/';
export const GOOGLE_FAMILY_DETAILS_URL = 'https://myaccount.google.com/family/details';

export function resolveGoogleTargetUrl(
  account: Pick<AccountDTO, 'planType'>,
  action: 'open_login' | 'sync_seats' | 'invite_members' | 'revoke_invite' | 'remove_member',
): string {
  if (action === 'open_login') {
    return GOOGLE_ACCOUNT_HOME_URL;
  }
  if (action === 'sync_seats') {
    return account.planType === 'google_one_family'
      ? GOOGLE_FAMILY_DETAILS_URL
      : GOOGLE_ACCOUNT_HOME_URL;
  }
  return GOOGLE_FAMILY_DETAILS_URL;
}

export const googleFamilyAdapter: ProviderDirectAdapter = {
  provider: 'gemini',

  buildOpenLoginPlan(account: AccountDTO, browser: BrowserExecutableInfo): BrowserLaunchPlan {
    const targetUrl = resolveGoogleTargetUrl(account, 'open_login');
    return {
      targetUrl,
      stepMessage: `正在启动专属 ${browser.name} 窗口直达 Google 账号主页...`,
      completedSummary: `已使用专属 ${browser.name} 打开 Google 账号主页（${targetUrl}）`,
      guidanceLog: `操作提示：已在独立配置目录启动普通版 ${browser.name}，请在该窗口完成「${account.email}」登录与两步验证（可在平台一键复制密码与实时 2FA 动态码），登录后会话将隔离保存在独立目录中防串号。`,
    };
  },

  buildSyncSeatsPlan(account: AccountDTO, browser: BrowserExecutableInfo): BrowserLaunchPlan {
    const targetUrl = resolveGoogleTargetUrl(account, 'sync_seats');
    const isFamily = account.planType === 'google_one_family';
    return {
      targetUrl,
      stepMessage: isFamily
        ? `正在启动专属 ${browser.name} 直达 Google 家庭组管理页...`
        : `正在启动专属 ${browser.name} 直达 Google 账号主页核对状态...`,
      completedSummary: isFamily
        ? `已使用专属 ${browser.name} 打开 Google 家庭组管理页（${targetUrl}）`
        : `已使用专属 ${browser.name} 打开 Google 账号主页（${targetUrl}）`,
      guidanceLog: isFamily
        ? '操作提示：请在打开的 Google 家庭组详情页核对管理员、已加入成员与已邀请待接受成员，并在平台维护客户台账与到期日。'
        : '操作提示：请在打开的 Google 账号主页核对账号状态与订阅到期日。',
    };
  },

  buildInviteMembersPlan(
    account: AccountDTO,
    invites: BatchInviteItem[],
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan {
    const targetUrl = resolveGoogleTargetUrl(account, 'invite_members');
    const emails = invites.map((item) => item.email.trim()).filter(Boolean);
    const emailList = emails.join(', ');
    return {
      targetUrl,
      stepMessage: `正在启动专属 ${browser.name} 直达 Google 家庭组管理页准备邀请 ${emails.length} 人...`,
      completedSummary: `已打开专属 ${browser.name} 直达 Google 家庭组管理页（拟邀请 ${emails.length} 人：${emailList}）`,
      guidanceLog: `操作提示：请在 Google 家庭组管理页点击「发送邀请 / Send invitations」，粘贴已复制的邮箱（${emailList}）发送；若弹出二次密码验证请按提示输入（可在平台一键复制密码），同时留意跨区或 12 个月换组官方提示。`,
    };
  },

  buildRevokeInvitePlan(
    account: AccountDTO,
    memberEmail: string,
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan {
    const targetUrl = resolveGoogleTargetUrl(account, 'revoke_invite');
    return {
      targetUrl,
      stepMessage: `正在启动专属 ${browser.name} 直达 Google 家庭组撤回 ${memberEmail} 的邀请...`,
      completedSummary: `已打开专属 ${browser.name} 直达 Google 家庭组管理页（目标撤回邀请：${memberEmail}）`,
      guidanceLog: `操作提示：请在 Google 家庭组管理页点开「${memberEmail}」对应的待接受邀请项，点击「取消邀请 / Cancel invitation」确认撤回。`,
    };
  },

  buildRemoveMemberPlan(
    account: AccountDTO,
    memberEmail: string,
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan {
    const targetUrl = resolveGoogleTargetUrl(account, 'remove_member');
    return {
      targetUrl,
      stepMessage: `正在启动专属 ${browser.name} 直达 Google 家庭组移除 ${memberEmail}...`,
      completedSummary: `已打开专属 ${browser.name} 直达 Google 家庭组管理页（目标移除成员：${memberEmail}）`,
      guidanceLog: `操作提示：请在 Google 家庭组管理页点开成员「${memberEmail}」，点击「移除成员 / Remove member」并按 Google 要求完成二次密码确认。`,
    };
  },
};
