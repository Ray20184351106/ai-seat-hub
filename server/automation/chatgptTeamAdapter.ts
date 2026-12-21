import type { AccountDTO, BatchInviteItem } from '../../shared/types.js';
import type {
  BrowserExecutableInfo,
  BrowserLaunchPlan,
  ProviderDirectAdapter,
} from './browserManager.js';

export const CHATGPT_HOME_URL = 'https://chatgpt.com/';
export const CHATGPT_ADMIN_MEMBERS_URL = 'https://chatgpt.com/admin/members';

export function resolveChatGptTargetUrl(
  account: Pick<AccountDTO, 'planType'>,
  action: 'open_login' | 'sync_seats' | 'invite_members' | 'revoke_invite' | 'remove_member',
): string {
  if (action === 'open_login') {
    return CHATGPT_HOME_URL;
  }
  if (action === 'sync_seats') {
    return account.planType === 'chatgpt_team' ? CHATGPT_ADMIN_MEMBERS_URL : CHATGPT_HOME_URL;
  }
  return CHATGPT_ADMIN_MEMBERS_URL;
}

export const chatgptTeamAdapter: ProviderDirectAdapter = {
  provider: 'chatgpt',

  buildOpenLoginPlan(account: AccountDTO, browser: BrowserExecutableInfo): BrowserLaunchPlan {
    const targetUrl = resolveChatGptTargetUrl(account, 'open_login');
    return {
      targetUrl,
      stepMessage: `正在启动专属 ${browser.name} 窗口直达 ChatGPT 首页...`,
      completedSummary: `已使用专属 ${browser.name} 打开 ChatGPT 首页（${targetUrl}）`,
      guidanceLog: `操作提示：已在独立配置目录启动普通版 ${browser.name}，请在该窗口完成「${account.email}」登录（可在平台一键复制密码与实时 2FA 动态码），登录后 Cookie 将自动保存在该主号隔离目录中防串号。`,
    };
  },

  buildSyncSeatsPlan(account: AccountDTO, browser: BrowserExecutableInfo): BrowserLaunchPlan {
    const targetUrl = resolveChatGptTargetUrl(account, 'sync_seats');
    const isTeam = account.planType === 'chatgpt_team';
    return {
      targetUrl,
      stepMessage: isTeam
        ? `正在启动专属 ${browser.name} 直达 ChatGPT Team 成员管理页...`
        : `正在启动专属 ${browser.name} 直达 ChatGPT 首页核对账号状态...`,
      completedSummary: isTeam
        ? `已使用专属 ${browser.name} 打开 ChatGPT Team 成员页（${targetUrl}）`
        : `已使用专属 ${browser.name} 打开 ChatGPT 首页（${targetUrl}）`,
      guidanceLog: isTeam
        ? '操作提示：请在打开的 ChatGPT Team 成员管理页核对已上车成员与 Pending invites，并在平台台账中同步更新客户信息与到期日。'
        : '操作提示：请在打开的 ChatGPT 首页核对账号登录态与套餐到期情况。',
    };
  },

  buildInviteMembersPlan(
    account: AccountDTO,
    invites: BatchInviteItem[],
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan {
    const targetUrl = resolveChatGptTargetUrl(account, 'invite_members');
    const emails = invites.map((item) => item.email.trim()).filter(Boolean);
    const emailList = emails.join(', ');
    return {
      targetUrl,
      stepMessage: `正在启动专属 ${browser.name} 直达 ChatGPT Team 成员页准备邀请 ${emails.length} 人...`,
      completedSummary: `已打开专属 ${browser.name} 直达 ChatGPT Team 成员页（拟邀请 ${emails.length} 人：${emailList}）`,
      guidanceLog: `操作提示：请在官方成员管理页点击「Invite member / 邀请成员」，直接粘贴已复制的邮箱（${emailList}）并发送邀请；本地台账已同步登记待接受席位。`,
    };
  },

  buildRevokeInvitePlan(
    account: AccountDTO,
    memberEmail: string,
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan {
    const targetUrl = resolveChatGptTargetUrl(account, 'revoke_invite');
    return {
      targetUrl,
      stepMessage: `正在启动专属 ${browser.name} 直达成员页撤回 ${memberEmail} 的邀请...`,
      completedSummary: `已打开专属 ${browser.name} 直达 ChatGPT Team 成员页（目标撤回邀请：${memberEmail}）`,
      guidanceLog: `操作提示：请在官方成员页切换到「Pending invites / 待处理邀请」，搜索或定位「${memberEmail}」并点击撤回（Cancel invite）。`,
    };
  },

  buildRemoveMemberPlan(
    account: AccountDTO,
    memberEmail: string,
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan {
    const targetUrl = resolveChatGptTargetUrl(account, 'remove_member');
    return {
      targetUrl,
      stepMessage: `正在启动专属 ${browser.name} 直达成员页移除 ${memberEmail}...`,
      completedSummary: `已打开专属 ${browser.name} 直达 ChatGPT Team 成员页（目标移除成员：${memberEmail}）`,
      guidanceLog: `操作提示：请在官方成员页「Members / 成员」列表中搜索或定位「${memberEmail}」，点击右侧菜单将其移出工作区（Remove member）。`,
    };
  },
};
