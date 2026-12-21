(function initAiSeatHubContent(globalScope) {
  'use strict';

  const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const ROLE_WEIGHT = { owner: 3, admin: 2, member: 1 };
  const ROOT_ID = 'ai-seat-hub-ext-root';

  // ==================== Pure Parsing & Matching Helpers ====================

  function extractEmailsFromText(text) {
    if (typeof text !== 'string' || !text) {
      return [];
    }
    const matches = text.match(EMAIL_REGEX) || [];
    const seen = new Set();
    const out = [];
    for (const raw of matches) {
      const cleaned = raw.trim().replace(/[.,;:!?)\]]+$/, '');
      const key = cleaned.toLowerCase();
      if (cleaned && !seen.has(key)) {
        seen.add(key);
        out.push(cleaned);
      }
    }
    return out;
  }

  function isChatGptOrOpenAiHost(host) {
    const h = (host || '').toLowerCase();
    return (
      h === 'chatgpt.com' ||
      h.endsWith('.chatgpt.com') ||
      h === 'admin.openai.com' ||
      h === 'chat.openai.com' ||
      h.endsWith('.openai.com')
    );
  }

  function hasChatGptMembersDomSignals(doc) {
    if (!doc || !doc.body) {
      return false;
    }
    const text = (doc.body.innerText || doc.body.textContent || '').slice(0, 8000);
    if (!text) {
      return false;
    }
    const hasWorkspaceContext =
      /工作空间设置|身份与访问权限|管理工作区|工作区设置|workspace\s*settings|manage\s*workspace/i.test(
        text,
      ) || /(?:^|\s)成员(?:\s|$)|\bmembers\b/i.test(text);
    const hasMemberManagementUi =
      /待处理的?邀请|pending\s*invites?|邀请成员|invite\s*members?|标准席位|standard\s*seats?/i.test(
        text,
      );
    return hasWorkspaceContext && hasMemberManagementUi;
  }

  function detectPageContext(href, doc) {
    let parsed;
    try {
      parsed = new URL(href);
    } catch {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    const hash = parsed.hash.toLowerCase();

    if (isChatGptOrOpenAiHost(host)) {
      // Never activate widget on OpenAI login / SSO auth pages
      if (host === 'auth.openai.com' || host === 'auth0.openai.com' || pathname.startsWith('/auth/')) {
        return null;
      }
      const isAdminConsoleHost = host === 'admin.openai.com';
      const isMembersRoute =
        isAdminConsoleHost ||
        pathname.startsWith('/admin') ||
        pathname.startsWith('/workspace') ||
        pathname.startsWith('/settings') ||
        pathname.startsWith('/members') ||
        pathname.startsWith('/users') ||
        pathname.startsWith('/people') ||
        pathname.startsWith('/team') ||
        hash.includes('settings/members') ||
        hash.includes('members');
      if (isMembersRoute || hasChatGptMembersDomSignals(doc)) {
        return {
          provider: 'chatgpt',
          pageType: 'chatgpt_members',
          url: href,
        };
      }
      return null;
    }

    if (host === 'myaccount.google.com' && pathname.startsWith('/family')) {
      return {
        provider: 'gemini',
        pageType: 'google_family',
        url: href,
      };
    }

    if (host === 'families.google.com') {
      return {
        provider: 'gemini',
        pageType: 'google_family',
        url: href,
      };
    }

    return null;
  }

  function createDebouncedScheduler(callback, delayMs, maxWaitMs) {
    let debounceTimer = null;
    let maxWaitTimer = null;

    const flush = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (maxWaitTimer) {
        clearTimeout(maxWaitTimer);
        maxWaitTimer = null;
      }
      callback();
    };

    const schedule = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(flush, delayMs);
      if (!maxWaitTimer && maxWaitMs > 0) {
        maxWaitTimer = setTimeout(flush, maxWaitMs);
      }
    };

    const cancel = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (maxWaitTimer) {
        clearTimeout(maxWaitTimer);
        maxWaitTimer = null;
      }
    };

    return { schedule, cancel };
  }

  function isCurrentUserRow(text) {
    return /[（(]\s*(?:你|您|you)\s*[）)]/i.test(text || '');
  }

  function inferChatGptRole(text) {
    const lower = (text || '').toLowerCase();
    if (/\bowner\b/.test(lower) || /所有者|拥有者|擁有者/.test(text || '')) {
      return 'owner';
    }
    if (/\badmin\b/.test(lower) || /管理员|管理員/.test(text || '')) {
      return 'admin';
    }
    return 'member';
  }

  function inferGoogleRoleAndStatus(text, href) {
    const rawText = text || '';
    const lower = rawText.toLowerCase();
    const hrefLower = (href || '').toLowerCase();

    const isPending =
      hrefLower.includes('/invite') ||
      hrefLower.includes('/pending') ||
      /\binvited\b|\binvitation\s+sent\b|\bpending\b|\bawaiting\b/.test(lower) ||
      /已邀请|已发送邀请|待接受|等待接受|已邀請|等待回覆/.test(rawText);
    if (isPending) {
      return { role: 'member', seatStatus: 'pending' };
    }

    if (/\bfamily\s+manager\b|\bmanager\b/.test(lower) || /家庭管理员|家庭群組管理員|管理员/.test(rawText)) {
      return { role: 'owner', seatStatus: 'active' };
    }

    if (/\bparent\b/.test(lower) || /家长|家長/.test(rawText)) {
      return { role: 'admin', seatStatus: 'active' };
    }

    return { role: 'member', seatStatus: 'active' };
  }

  function dedupeSyncedMembers(list) {
    const map = new Map();
    for (const item of list) {
      if (!item || typeof item.email !== 'string') {
        continue;
      }
      const email = item.email.trim();
      if (!email) {
        continue;
      }
      const key = email.toLowerCase();
      const role = item.role === 'owner' || item.role === 'admin' ? item.role : 'member';
      const seatStatus = item.seatStatus === 'pending' ? 'pending' : 'active';
      const prev = map.get(key);
      if (!prev) {
        map.set(key, { email, role, seatStatus });
      } else {
        map.set(key, {
          email: prev.email,
          role: ROLE_WEIGHT[role] > ROLE_WEIGHT[prev.role] ? role : prev.role,
          seatStatus: prev.seatStatus === 'active' || seatStatus === 'active' ? 'active' : 'pending',
        });
      }
    }
    return Array.from(map.values());
  }

  function computeMembersSignature(members) {
    const normalized = dedupeSyncedMembers(members)
      .map((m) => `${m.email.toLowerCase()}|${m.role}|${m.seatStatus}`)
      .sort();
    return normalized.join('\n');
  }

  const SEAT_METRIC_EXACT_LABELS = {
    standard: /^(?:标准席位|standard\s*seats?)$/i,
    premium: /^(?:高级席位|premium\s*seats?)$/i,
    assigned: /^(?:已分配|assigned)$/i,
    available: /^(?:可用|available)$/i,
    reserved:
      /^(?:暂时保留|暂留|保留席位|temporarily\s*held|on\s*hold|held(?:\s*seats?)?|reserved(?:\s*seats?)?)$/i,
  };

  function classifyExactSeatMetricLabel(text) {
    const trimmed = String(text || '').replace(/\s+/g, ' ').trim();
    if (!trimmed || trimmed.length > 40) {
      return null;
    }
    for (const [key, re] of Object.entries(SEAT_METRIC_EXACT_LABELS)) {
      if (re.test(trimmed)) {
        return key;
      }
    }
    return null;
  }

  function matchCombinedSingleTile(text) {
    const trimmed = String(text || '').replace(/\s+/g, ' ').trim();
    if (!trimmed || trimmed.length > 50) {
      return null;
    }
    const pairs = [
      ['standard', '标准席位|standard\\s*seats?'],
      ['premium', '高级席位|premium\\s*seats?'],
      ['assigned', '已分配|assigned'],
      ['available', '可用|available'],
      [
        'reserved',
        '暂时保留|暂留|保留席位|temporarily\\s*held|on\\s*hold|held\\s*seats?|reserved\\s*seats?',
      ],
    ];
    for (const [key, labelSrc] of pairs) {
      const numFirst = new RegExp(`^(\\d+)\\s*(?:${labelSrc})$`, 'i').exec(trimmed);
      if (numFirst) {
        return { key, value: Number(numFirst[1]) };
      }
      const labelFirst = new RegExp(`^(?:${labelSrc})\\s*(\\d+)$`, 'i').exec(trimmed);
      if (labelFirst) {
        return { key, value: Number(labelFirst[1]) };
      }
    }
    return null;
  }

  function buildQuotaResultFromTotals(totals, pendingCount, fallbackBodyText) {
    const hasTierCard = totals.standard.matched || totals.premium.matched;
    const hasSeatSummaryCard =
      hasTierCard ||
      (totals.assigned.matched && totals.available.matched) ||
      totals.reserved.matched;

    if (!hasSeatSummaryCard && !fallbackBodyText) {
      return null;
    }

    let seatLimitHint = null;
    if (hasTierCard) {
      const totalSeats = totals.standard.total + totals.premium.total;
      if (Number.isFinite(totalSeats) && totalSeats >= 1 && totalSeats <= 500) {
        seatLimitHint = Math.floor(totalSeats);
      }
    }

    if (seatLimitHint === null && totals.assigned.matched && totals.available.matched) {
      const summed =
        totals.assigned.total +
        totals.available.total +
        (totals.reserved.matched ? totals.reserved.total : 0);
      if (Number.isFinite(summed) && summed >= 1 && summed <= 500) {
        seatLimitHint = Math.floor(summed);
      }
    }

    if (seatLimitHint === null && fallbackBodyText) {
      const legacyPatterns = [
        /\b\d+\s*(?:of|\/)\s*(\d+)\s*(?:seats?|members?)\b/i,
        /(?:seats?|席位|名额)[^\d]{0,10}\d+\s*\/\s*(\d+)/i,
        /已使用\s*\d+\s*\/\s*(\d+)\s*席?/,
      ];
      for (const re of legacyPatterns) {
        const m = re.exec(fallbackBodyText);
        if (m && m[1]) {
          const num = Number(m[1]);
          if (Number.isFinite(num) && num >= 1 && num <= 500) {
            seatLimitHint = Math.floor(num);
            break;
          }
        }
      }
    }

    const availableSeatsHint =
      totals.available.matched && totals.available.total >= 0 && totals.available.total <= 500
        ? totals.available.total
        : null;

    let reservedSeatsHint = null;
    if (totals.reserved.matched) {
      if (totals.reserved.total >= 0 && totals.reserved.total <= 500) {
        reservedSeatsHint = totals.reserved.total;
      }
    } else if (hasSeatSummaryCard) {
      if (seatLimitHint !== null && totals.assigned.matched && totals.available.matched) {
        const inferred =
          seatLimitHint - totals.assigned.total - totals.available.total - pendingCount;
        reservedSeatsHint = inferred > 0 && inferred <= 500 ? Math.floor(inferred) : 0;
      } else {
        reservedSeatsHint = 0;
      }
    }

    // Mathematical consistency cap: reserved seats can never exceed (seatLimit - assigned - available)
    if (
      reservedSeatsHint !== null &&
      seatLimitHint !== null &&
      totals.assigned.matched &&
      totals.available.matched
    ) {
      const maxPossibleReserved = Math.max(
        0,
        seatLimitHint - totals.assigned.total - totals.available.total,
      );
      if (reservedSeatsHint > maxPossibleReserved) {
        reservedSeatsHint = maxPossibleReserved;
      }
    }

    return {
      seatLimitHint,
      reservedSeatsHint,
      availableSeatsHint,
    };
  }

  function sumRegexNumbers(text, regex) {
    let total = 0;
    let count = 0;
    let m;
    while ((m = regex.exec(text)) !== null) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val >= 0) {
        count += 1;
        total += Math.floor(val);
      }
    }
    return { matched: count > 0, count, total };
  }

  /**
   * Parses dynamic seat quota counters from text (fallback when DOM single-cell parser doesn't match).
   * Supports BOTH "number-before-label" (`4 已分配`) AND `flex-col-reverse` "label-before-number"
   * (`已分配\n4\n可用\n0\n暂时保留\n1`) without cross-tile number stealing!
   */
  function extractSeatQuotaHints(bodyText, provider, membersOrCount) {
    const empty = {
      seatLimitHint: null,
      reservedSeatsHint: null,
      availableSeatsHint: null,
    };
    if (typeof bodyText !== 'string' || !bodyText) {
      return empty;
    }

    const members = Array.isArray(membersOrCount) ? membersOrCount : null;
    const occupiedCount =
      typeof membersOrCount === 'number'
        ? membersOrCount
        : members
          ? members.length
          : 0;
    const pendingCount = members
      ? members.filter((m) => m && m.seatStatus === 'pending').length
      : 0;

    if (provider === 'gemini') {
      let seatLimitHint = null;
      let availableSeatsHint = null;

      // 1. Explicit capacity X / Y (e.g., "4 / 6 family members" or "家庭成员 3/6")
      const googleCapPatterns = [
        /\b\d+\s*(?:of|\/)\s*(\d+)\s*(?:family\s*members?|members?|spots?|slots?|位成员|名成员|人)\b/i,
        /(?:家庭成员|家庭组成员|family\s*members?)[^\d]{0,12}\d+\s*\/\s*(\d+)/i,
      ];
      for (const re of googleCapPatterns) {
        const m = re.exec(bodyText);
        if (m && m[1]) {
          const total = Number(m[1]);
          if (Number.isFinite(total) && total >= 1 && total <= 500) {
            seatLimitHint = Math.floor(total);
            break;
          }
        }
      }

      // 2. Explicit remaining invite count -> occupiedCount (active + pending) + remaining
      const remainingPatterns = [
        /(?:还可邀请|还可以邀请|还能邀请|最多还可邀请|还可添加)\s*(?:最多\s*)?(\d+)\s*(?:位|名|人|个)?/,
        /you\s+can\s+invite\s+(?:up\s+to\s+)?(\d+)\s+more/i,
        /invite\s+up\s+to\s+(\d+)\s+more/i,
        /(\d+)\s+(?:invitations?|invites?|spots?|slots?)\s+(?:left|remaining|available)/i,
        /剩余\s*(\d+)\s*(?:个)?(?:邀请|名额|空位|席位)/,
      ];
      for (const re of remainingPatterns) {
        const m = re.exec(bodyText);
        if (m && m[1] !== undefined) {
          const remaining = Number(m[1]);
          if (Number.isFinite(remaining) && remaining >= 0 && remaining <= 500) {
            availableSeatsHint = Math.floor(remaining);
            if (seatLimitHint === null && Number.isFinite(occupiedCount) && occupiedCount > 0) {
              const total = Math.floor(occupiedCount) + availableSeatsHint;
              if (total >= 1 && total <= 500) {
                seatLimitHint = total;
              }
            }
            break;
          }
        }
      }

      return {
        seatLimitHint,
        reservedSeatsHint: null,
        availableSeatsHint,
      };
    }

    // ChatGPT Business / Team text fallback:
    // Step 1: detect orientation for Tier headers (Standard / Premium) and strip matched spans so their numbers
    // never bleed into adjacent metric tiles (e.g. "标准席位\n5\n已分配\n4" must not let 已分配 steal 5).
    const stdNumFirst = sumRegexNumbers(bodyText, /(\d+)\s*(?:标准席位|standard\s*seats?)/gi);
    const premNumFirst = sumRegexNumbers(bodyText, /(\d+)\s*(?:高级席位|premium\s*seats?)/gi);
    const stdLabelFirst = sumRegexNumbers(bodyText, /(?:标准席位|standard\s*seats?)\s*(\d+)/gi);
    const premLabelFirst = sumRegexNumbers(bodyText, /(?:高级席位|premium\s*seats?)\s*(\d+)/gi);

    const tierUseLabelFirst =
      stdLabelFirst.count + premLabelFirst.count > stdNumFirst.count + premNumFirst.count;
    const standardStat = tierUseLabelFirst ? stdLabelFirst : stdNumFirst;
    const premiumStat = tierUseLabelFirst ? premLabelFirst : premNumFirst;

    const textWithoutTiers = tierUseLabelFirst
      ? bodyText
          .replace(/(?:标准席位|standard\s*seats?)\s*\d+/gi, ' | ')
          .replace(/(?:高级席位|premium\s*seats?)\s*\d+/gi, ' | ')
      : bodyText
          .replace(/\d+\s*(?:标准席位|standard\s*seats?)/gi, ' | ')
          .replace(/\d+\s*(?:高级席位|premium\s*seats?)/gi, ' | ');

    // Step 2: detect orientation for Metric tiles (Assigned / Available / Reserved) on remaining text
    const assignedNum = sumRegexNumbers(textWithoutTiers, /(\d+)\s*(?:已分配|assigned)/gi);
    const availableNum = sumRegexNumbers(textWithoutTiers, /(\d+)\s*(?:可用|available)/gi);
    const reservedNum = sumRegexNumbers(
      textWithoutTiers,
      /(\d+)\s*(?:暂时保留|暂留|保留席位|temporarily\s*held|on\s*hold|held\s*seats?|reserved\s*seats?)/gi,
    );

    const assignedLbl = sumRegexNumbers(textWithoutTiers, /(?:已分配|assigned)\s*(\d+)/gi);
    const availableLbl = sumRegexNumbers(textWithoutTiers, /(?:可用|available)\s*(\d+)/gi);
    const reservedLbl = sumRegexNumbers(
      textWithoutTiers,
      /(?:暂时保留|暂留|保留席位|temporarily\s*held|on\s*hold|held\s*seats?|reserved\s*seats?)\s*(\d+)/gi,
    );

    const numHits = assignedNum.count + availableNum.count + reservedNum.count;
    const lblHits = assignedLbl.count + availableLbl.count + reservedLbl.count;
    const metricsUseLabelFirst =
      lblHits > numHits || (lblHits > 0 && lblHits === numHits && tierUseLabelFirst);

    const totals = {
      standard: standardStat,
      premium: premiumStat,
      assigned: metricsUseLabelFirst ? assignedLbl : assignedNum,
      available: metricsUseLabelFirst ? availableLbl : availableNum,
      reserved: metricsUseLabelFirst ? reservedLbl : reservedNum,
    };

    return buildQuotaResultFromTotals(totals, pendingCount, bodyText) || empty;
  }

  function extractSeatLimitHint(bodyText, provider, occupiedCount) {
    return extractSeatQuotaHints(bodyText, provider, occupiedCount).seatLimitHint;
  }

  function parseChatGptRows(rows, defaultStatus) {
    const collected = [];
    for (const row of rows) {
      const text = (row && row.text) || '';
      const emails =
        row && Array.isArray(row.emails) && row.emails.length > 0
          ? row.emails
          : extractEmailsFromText(text);
      if (emails.length === 0) {
        continue;
      }
      const lower = text.toLowerCase();
      const looksPending =
        defaultStatus === 'pending' ||
        /\bpending\b|\binvited\b|\binvitation\s+sent\b|\bawaiting\b/.test(lower) ||
        /待接受|已邀请|待处理的?邀请|等待接受|待處理|已邀請/.test(text);
      const seatStatus = looksPending ? 'pending' : 'active';
      const role = inferChatGptRole(text);
      collected.push({
        email: emails[0],
        role,
        seatStatus,
      });
    }
    return dedupeSyncedMembers(collected);
  }

  function findChatGptOwnerEmail(rows, parsedMembers) {
    // Priority 1: row explicitly marked with （你） / (你) / (You) — essential when all members are Owners
    for (const row of rows || []) {
      const text = (row && row.text) || '';
      if (!isCurrentUserRow(text)) {
        continue;
      }
      const emails =
        row && Array.isArray(row.emails) && row.emails.length > 0
          ? row.emails
          : extractEmailsFromText(text);
      if (emails.length > 0) {
        return emails[0];
      }
    }
    // Priority 2: first member with owner role
    const ownerEntry = (parsedMembers || []).find((m) => m.role === 'owner');
    return ownerEntry ? ownerEntry.email : null;
  }

  function parseGoogleEntries(entries, detectedAccountEmail, sawFamilyManagerRow) {
    const collected = [];
    const ownerLower = (detectedAccountEmail || '').trim().toLowerCase();

    for (const entry of entries) {
      const text = (entry && entry.text) || '';
      const href = (entry && entry.href) || '';
      const emails =
        entry && Array.isArray(entry.emails) && entry.emails.length > 0
          ? entry.emails
          : extractEmailsFromText(text);
      const inferred = inferGoogleRoleAndStatus(text, href);

      if (emails.length === 0) {
        if (inferred.role === 'owner' && ownerLower) {
          collected.push({
            email: detectedAccountEmail.trim(),
            role: 'owner',
            seatStatus: 'active',
          });
        }
        continue;
      }

      const email = emails[0];
      const isHost = ownerLower && email.toLowerCase() === ownerLower;
      collected.push({
        email,
        role: isHost ? 'owner' : inferred.role,
        seatStatus: isHost ? 'active' : inferred.seatStatus,
      });
    }

    if (sawFamilyManagerRow && ownerLower) {
      collected.push({
        email: detectedAccountEmail.trim(),
        role: 'owner',
        seatStatus: 'active',
      });
    }

    return dedupeSyncedMembers(collected);
  }

  // ==================== DOM Scrapers ====================

  function isElementInsideOurWidget(el) {
    if (!el) {
      return false;
    }
    if (el.id === ROOT_ID) {
      return true;
    }
    return Boolean(typeof el.closest === 'function' && el.closest(`#${ROOT_ID}`));
  }

  const IGNORED_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'template']);

  function collectTextSegments(node, out) {
    if (!node) {
      return;
    }
    if (node.nodeType === 3) {
      const val = String(node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (val) {
        out.push(val);
      }
      return;
    }
    if (node.nodeType === 1) {
      if (isElementInsideOurWidget(node)) {
        return;
      }
      const tag = String(node.tagName || '').toLowerCase();
      if (IGNORED_TEXT_TAGS.has(tag)) {
        return;
      }
    }
    const children = node.childNodes;
    if (children && children.length > 0) {
      for (let i = 0; i < children.length; i += 1) {
        collectTextSegments(children[i], out);
      }
    }
  }

  /**
   * Joins every descendant TEXT_NODE with a single space so adjacent block elements like
   * `<div>Ray Demo</div><div>raydemo@example.com</div>` NEVER concatenate into one token.
   */
  function getSpacedElementText(el) {
    if (!el || isElementInsideOurWidget(el)) {
      return '';
    }
    const segments = [];
    collectTextSegments(el, segments);
    if (segments.length > 0) {
      return segments.join(' ').replace(/\s+/g, ' ').trim();
    }
    const fallback = typeof el.innerText === 'string' && el.innerText ? el.innerText : el.textContent;
    return String(fallback || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Extracts emails cleanly from an element by inspecting `data-email`, `mailto:` links,
   * and each isolated TEXT_NODE individually before falling back to spaced element text.
   */
  function extractEmailsFromElement(el) {
    if (!el || isElementInsideOurWidget(el)) {
      return [];
    }
    const seen = new Set();
    const out = [];
    const addMatches = (rawText) => {
      for (const email of extractEmailsFromText(rawText)) {
        const key = email.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          out.push(email);
        }
      }
    };

    // 1. Explicit data-email attributes
    if (typeof el.getAttribute === 'function') {
      const selfDataEmail = el.getAttribute('data-email');
      if (selfDataEmail) {
        addMatches(selfDataEmail);
      }
      const selfHref = el.getAttribute('href');
      if (selfHref && /^mailto:/i.test(selfHref)) {
        try {
          addMatches(decodeURIComponent(selfHref.replace(/^mailto:/i, '').split('?')[0]));
        } catch {
          addMatches(selfHref.replace(/^mailto:/i, '').split('?')[0]);
        }
      }
    }

    if (typeof el.querySelectorAll === 'function') {
      const dataEmailNodes = Array.from(el.querySelectorAll('[data-email]'));
      for (const node of dataEmailNodes) {
        if (!isElementInsideOurWidget(node)) {
          addMatches(node.getAttribute('data-email') || '');
        }
      }
      const mailtoNodes = Array.from(el.querySelectorAll('a[href^="mailto:" i]'));
      for (const link of mailtoNodes) {
        if (!isElementInsideOurWidget(link)) {
          const href = link.getAttribute('href') || '';
          const rawAddr = href.replace(/^mailto:/i, '').split('?')[0];
          try {
            addMatches(decodeURIComponent(rawAddr));
          } catch {
            addMatches(rawAddr);
          }
        }
      }
    }

    // 2. Each isolated TEXT_NODE separately (prevents name+email concatenation across sibling divs)
    const segments = [];
    collectTextSegments(el, segments);
    for (const seg of segments) {
      addMatches(seg);
    }

    // 3. Fallback to spaced text only when no isolated node matched
    if (out.length === 0) {
      addMatches(getSpacedElementText(el));
    }

    return out;
  }

  function isElementVisible(el) {
    if (!el || isElementInsideOurWidget(el)) {
      return false;
    }
    if (typeof el.getBoundingClientRect !== 'function') {
      return true;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  }

  function classifyChatGptTabLabel(tabText) {
    const txt = (tabText || '').trim();
    if (/待处理的?请求|pending\s*requests?/i.test(txt)) {
      return 'pending_requests';
    }
    if (/待处理的?邀请|pending\s*invites?|invites?|待接受邀请|已邀请/i.test(txt)) {
      return 'pending_invites';
    }
    return 'active';
  }

  function detectChatGptTabKind(doc) {
    const selectedTabs = Array.from(
      doc.querySelectorAll(
        '[role="tab"][aria-selected="true"], [role="tab"][data-state="active"], button[aria-pressed="true"], [role="tablist"] button[aria-current="page"], [role="tablist"] a[aria-current="page"]',
      ),
    );
    for (const tab of selectedTabs) {
      if (isElementInsideOurWidget(tab)) {
        continue;
      }
      const kind = classifyChatGptTabLabel(getSpacedElementText(tab));
      if (kind !== 'active') {
        return kind;
      }
    }
    return 'active';
  }

  function expandToSingleEmailRowContainer(el) {
    let current = el;
    for (let depth = 0; depth < 3; depth += 1) {
      const parent = current && current.parentElement;
      if (!parent || isElementInsideOurWidget(parent)) {
        break;
      }
      const tag = (parent.tagName || '').toLowerCase();
      if (tag === 'tbody' || tag === 'table' || tag === 'main' || tag === 'body') {
        break;
      }
      const parentText = getSpacedElementText(parent);
      if (!parentText || parentText.length > 1600) {
        break;
      }
      const parentEmails = extractEmailsFromElement(parent);
      if (parentEmails.length !== 1) {
        break;
      }
      current = parent;
    }
    return current;
  }

  function isDomContainerOverlapping(a, b) {
    if (!a || !b) {
      return false;
    }
    if (a === b) {
      return true;
    }
    if (typeof a.contains === 'function' && a.contains(b)) {
      return true;
    }
    if (typeof b.contains === 'function' && b.contains(a)) {
      return true;
    }
    let cur = a.parentElement;
    while (cur) {
      if (cur === b) {
        return true;
      }
      cur = cur.parentElement;
    }
    cur = b.parentElement;
    while (cur) {
      if (cur === a) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isMetricElementVisible(el) {
    if (!el || isElementInsideOurWidget(el)) {
      return false;
    }

    // Reject aria-hidden / hidden / sr-only nodes and descendants thereof
    let cur = el;
    for (let depth = 0; depth < 6 && cur; depth += 1) {
      if (typeof cur.getAttribute === 'function') {
        if (cur.getAttribute('aria-hidden') === 'true' || cur.getAttribute('hidden') !== null) {
          return false;
        }
        const cls = cur.getAttribute('class') || '';
        if (/\bsr-only\b|\bvisually-hidden\b/i.test(cls)) {
          return false;
        }
      }
      cur = cur.parentElement;
    }

    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if ((rect.width <= 1 && rect.height <= 1) || rect.width <= 0 || rect.height <= 0) {
        return false;
      }
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const style = window.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.opacity === '0' ||
          style.clip === 'rect(0px, 0px, 0px, 0px)' ||
          style.clipPath === 'inset(50%)'
        ) {
          return false;
        }
      }
    }

    return true;
  }

  /**
   * DOM single-cell parser for ChatGPT Business / Team seat summary cards.
   * Locates each exact metric label leaf element and walks up 1..3 levels to its smallest
   * single-metric tile container holding strictly 1 label + 1 pure integer, making it 100%
   * immune to CSS `flex-col-reverse`, nested tooltip/button wrappers, and `sr-only` copies.
   */
  function scrapeChatGptSeatCardsFromDom(doc, members) {
    if (!doc) {
      return null;
    }
    const root = (typeof doc.querySelector === 'function' && doc.querySelector('main')) || doc.body;
    if (!root || typeof root.querySelectorAll !== 'function') {
      return null;
    }

    const totals = {
      standard: { matched: false, total: 0 },
      premium: { matched: false, total: 0 },
      assigned: { matched: false, total: 0 },
      available: { matched: false, total: 0 },
      reserved: { matched: false, total: 0 },
    };

    const usedContainers = [];
    const candidates = Array.from(
      root.querySelectorAll('div, span, p, dt, dd, h1, h2, h3, h4, strong, b, label'),
    );

    const recordMetric = (container, key, value) => {
      if (!Number.isFinite(value) || value < 0 || value > 500) {
        return;
      }
      if (!isMetricElementVisible(container)) {
        return;
      }
      for (const existing of usedContainers) {
        if (isDomContainerOverlapping(existing, container)) {
          return;
        }
      }
      usedContainers.push(container);
      totals[key].matched = true;
      totals[key].total += Math.floor(value);
    };

    // Pass 1 (Case A): innermost exact-label elements walking up 1..3 levels to smallest single-metric tile
    for (const el of candidates) {
      if (!isMetricElementVisible(el)) {
        continue;
      }
      const elText = getSpacedElementText(el);
      if (!elText || elText.length > 50) {
        continue;
      }

      const exactKey = classifyExactSeatMetricLabel(elText);
      if (!exactKey) {
        continue;
      }

      // Ensure innermost label element (no visible child with identical exact label)
      let childHasSameLabel = false;
      const childElems = el.children || [];
      for (let i = 0; i < childElems.length; i += 1) {
        if (classifyExactSeatMetricLabel(getSpacedElementText(childElems[i])) === exactKey) {
          childHasSameLabel = true;
          break;
        }
      }
      if (childHasSameLabel) {
        continue;
      }

      // Walk up 1..3 levels to find the smallest single-metric tile holding strictly 1 label + 1 integer
      let cur = el.parentElement;
      for (let depth = 0; depth < 3 && cur; depth += 1) {
        if (isElementInsideOurWidget(cur)) {
          break;
        }
        const tag = String(cur.tagName || '').toLowerCase();
        if (tag === 'main' || tag === 'body' || tag === 'table' || tag === 'tbody') {
          break;
        }

        const segs = [];
        collectTextSegments(cur, segs);
        let labelHits = 0;
        const intValues = [];
        for (const seg of segs) {
          if (classifyExactSeatMetricLabel(seg) !== null) {
            labelHits += 1;
          } else if (/^\d+$/.test(seg)) {
            intValues.push(Number(seg));
          }
        }

        if (labelHits > 1) {
          // Crossed into parent holding multiple metric tiles — stop immediately!
          break;
        }
        if (labelHits === 1 && intValues.length === 1) {
          recordMetric(cur, exactKey, intValues[0]);
          break;
        }

        cur = cur.parentElement;
      }
    }

    // Pass 2 (Case B): true leaf elements holding both number + label in one single text node (e.g. <h3>5 标准席位</h3>)
    // Strictly skips any element with child elements or overlapping any container already matched in Pass 1.
    for (const el of candidates) {
      if (!isMetricElementVisible(el)) {
        continue;
      }
      if (el.children && el.children.length > 0) {
        continue;
      }
      const elText = getSpacedElementText(el);
      if (!elText || elText.length > 50) {
        continue;
      }
      const combined = matchCombinedSingleTile(elText);
      if (combined) {
        recordMetric(el, combined.key, combined.value);
      }
    }

    const pendingCount = Array.isArray(members)
      ? members.filter((m) => m && m.seatStatus === 'pending').length
      : 0;
    return buildQuotaResultFromTotals(totals, pendingCount, '');
  }

  function scrapeChatGptDom(doc) {
    const tabKind = detectChatGptTabKind(doc);
    const isPendingTab = tabKind === 'pending_invites';
    const isRequestsTab = tabKind === 'pending_requests';
    const rows = [];
    const seen = new Set();

    const addRow = (el) => {
      if (isElementInsideOurWidget(el)) {
        return;
      }
      const text = getSpacedElementText(el);
      if (!text || text.length > 1600) {
        return;
      }
      const emails = extractEmailsFromElement(el);
      if (emails.length === 0) {
        return;
      }
      const sig = `${emails[0].toLowerCase()}|${text.slice(0, 80)}`;
      if (seen.has(sig)) {
        return;
      }
      seen.add(sig);
      rows.push({ text, emails });
    };

    const tableRows = Array.from(doc.querySelectorAll('table tbody tr, [role="row"]'));
    for (const row of tableRows) {
      if (row.closest && row.closest('thead')) {
        continue;
      }
      addRow(row);
    }

    if (rows.length === 0) {
      const items = Array.from(
        doc.querySelectorAll(
          '[role="listitem"], [data-testid*="member"], [data-testid*="invite"], main li',
        ),
      );
      for (const item of items) {
        addRow(expandToSingleEmailRowContainer(item));
      }
    }

    if (rows.length === 0) {
      const root = doc.querySelector('main') || doc.body;
      if (root) {
        const blocks = Array.from(root.querySelectorAll('div, li, tr, section'));
        for (const el of blocks) {
          if (isElementInsideOurWidget(el) || el.children.length > 8) {
            continue;
          }
          const text = getSpacedElementText(el);
          if (text.length > 260) {
            continue;
          }
          const emails = extractEmailsFromElement(el);
          if (emails.length === 1) {
            addRow(expandToSingleEmailRowContainer(el));
          }
        }
      }
    }

    const parsed = isRequestsTab
      ? []
      : parseChatGptRows(rows, isPendingTab ? 'pending' : 'active');
    const bodyText = doc.body
      ? (doc.body.innerText || getSpacedElementText(doc.body)).slice(0, 6000)
      : '';

    const domQuotaHints = scrapeChatGptSeatCardsFromDom(doc, parsed);
    const quotaHints = domQuotaHints || extractSeatQuotaHints(bodyText, 'chatgpt', parsed);
    return {
      tabKind,
      isPendingTab,
      isRequestsTab,
      members: parsed,
      detectedOwnerEmail: findChatGptOwnerEmail(rows, parsed),
      seatLimitHint: quotaHints.seatLimitHint,
      reservedSeatsHint: quotaHints.reservedSeatsHint,
      availableSeatsHint: quotaHints.availableSeatsHint,
    };
  }

  function detectGoogleLoggedInEmail(doc) {
    const selectors = [
      'a[aria-label*="Google Account" i]',
      'a[aria-label*="Google 账号"]',
      'a[aria-label*="Google 帳戶"]',
      'a[aria-label*="@"]',
      'button[aria-label*="@"]',
      'img[alt*="@"]',
    ];
    for (const sel of selectors) {
      const nodes = Array.from(doc.querySelectorAll(sel));
      for (const node of nodes) {
        if (isElementInsideOurWidget(node)) {
          continue;
        }
        const label =
          node.getAttribute('aria-label') ||
          node.getAttribute('alt') ||
          node.getAttribute('title') ||
          '';
        const emails = extractEmailsFromText(label);
        if (emails.length > 0) {
          return emails[0];
        }
      }
    }
    return null;
  }

  function scrapeGoogleFamilyDom(doc) {
    const entries = [];
    const seen = new Set();
    let sawFamilyManagerRow = false;

    const record = (el, href) => {
      if (isElementInsideOurWidget(el)) {
        return;
      }
      const text = getSpacedElementText(el);
      if (!text || text.length > 800) {
        return;
      }
      if (/family\s+manager|家庭管理员|家庭群組管理員/i.test(text)) {
        sawFamilyManagerRow = true;
      }
      const emails = extractEmailsFromElement(el);
      if (emails.length > 0) {
        const key = `${emails[0].toLowerCase()}|${href || ''}`;
        if (!seen.has(key)) {
          seen.add(key);
          entries.push({ text, emails, href: href || '' });
        }
      }
    };

    const links = Array.from(
      doc.querySelectorAll(
        'a[href*="/family/member"], a[href*="/family/invite"], a[href*="/family/pending"], a[href*="/families/member"], a[href*="/families/invite"]',
      ),
    );
    for (const link of links) {
      const href = link.href || link.getAttribute('href') || '';
      if (/\/family\/invite(\?|$|#)/i.test(href) && !/\/family\/invite\//i.test(href)) {
        continue;
      }
      record(link, href);
    }

    const listItems = Array.from(
      doc.querySelectorAll('[role="listitem"], main li, [data-member-id], [data-email]'),
    );
    for (const item of listItems) {
      if (isElementInsideOurWidget(item)) {
        continue;
      }
      const anchor = item.querySelector('a[href]');
      const dataEmail = item.getAttribute('data-email');
      if (dataEmail) {
        const text = `${getSpacedElementText(item)} ${dataEmail}`.trim();
        const key = `${dataEmail.toLowerCase()}|data-email`;
        if (!seen.has(key)) {
          seen.add(key);
          entries.push({ text, emails: [dataEmail], href: anchor ? anchor.href : '' });
        }
      } else {
        record(item, anchor ? anchor.href : '');
      }
    }

    if (entries.length === 0) {
      const root = doc.querySelector('main') || doc.body;
      if (root) {
        const blocks = Array.from(root.querySelectorAll('div, section, li, a'));
        for (const el of blocks) {
          if (isElementInsideOurWidget(el) || el.children.length > 6) {
            continue;
          }
          const text = getSpacedElementText(el);
          if (text.length > 260) {
            continue;
          }
          const emails = extractEmailsFromElement(el);
          if (emails.length === 1) {
            record(el, '');
          }
        }
      }
    }

    const loggedInEmail = detectGoogleLoggedInEmail(doc);
    const parsed = parseGoogleEntries(entries, loggedInEmail, sawFamilyManagerRow);
    const ownerEntry = parsed.find((m) => m.role === 'owner');
    const bodyText = doc.body
      ? (doc.body.innerText || getSpacedElementText(doc.body)).slice(0, 6000)
      : '';

    const quotaHints = extractSeatQuotaHints(bodyText, 'gemini', parsed);
    return {
      isPendingTab: false,
      members: parsed,
      detectedOwnerEmail: (ownerEntry && ownerEntry.email) || loggedInEmail || null,
      seatLimitHint: quotaHints.seatLimitHint,
      reservedSeatsHint: quotaHints.reservedSeatsHint,
      availableSeatsHint: quotaHints.availableSeatsHint,
    };
  }

  // ==================== Native Input Filler (NEVER clicks Send) ====================

  function setNativeInputValue(inputEl, value) {
    const isTextarea = inputEl.tagName && inputEl.tagName.toLowerCase() === 'textarea';
    const proto = isTextarea
      ? globalScope.HTMLTextAreaElement && globalScope.HTMLTextAreaElement.prototype
      : globalScope.HTMLInputElement && globalScope.HTMLInputElement.prototype;
    const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(inputEl, value);
    } else {
      inputEl.value = value;
    }

    const InputEventCtor = globalScope.InputEvent || globalScope.Event;
    inputEl.dispatchEvent(new InputEventCtor('input', { bubbles: true, cancelable: true }));
    inputEl.dispatchEvent(new globalScope.Event('change', { bubbles: true }));
  }

  function dispatchEnterKey(inputEl) {
    const KeyboardEventCtor = globalScope.KeyboardEvent || globalScope.Event;
    const opts = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    };
    inputEl.dispatchEvent(new KeyboardEventCtor('keydown', opts));
    inputEl.dispatchEvent(new KeyboardEventCtor('keypress', opts));
    inputEl.dispatchEvent(new KeyboardEventCtor('keyup', opts));
  }

  async function fillEmailsIntoInput(inputEl, emails) {
    const cleanEmails = (emails || []).map((e) => String(e || '').trim()).filter(Boolean);
    if (cleanEmails.length === 0) {
      return 0;
    }
    if (typeof inputEl.focus === 'function') {
      inputEl.focus();
    }
    const isTextarea = inputEl.tagName && inputEl.tagName.toLowerCase() === 'textarea';
    if (isTextarea) {
      setNativeInputValue(inputEl, cleanEmails.join('\n'));
      return cleanEmails.length;
    }

    for (let i = 0; i < cleanEmails.length; i += 1) {
      setNativeInputValue(inputEl, cleanEmails[i]);
      dispatchEnterKey(inputEl);
      await new Promise((r) => setTimeout(r, 150));
    }

    // Fallback for plain single-value inputs that didn't consume Enter into chips
    if (cleanEmails.length > 1 && inputEl.value === cleanEmails[cleanEmails.length - 1]) {
      setNativeInputValue(inputEl, cleanEmails.join(', '));
    }
    return cleanEmails.length;
  }

  // Expose pure functions for isolated verification tests
  globalScope.__AI_SEAT_HUB_EXT_HELPERS__ = {
    extractEmailsFromText,
    getSpacedElementText,
    extractEmailsFromElement,
    isChatGptOrOpenAiHost,
    hasChatGptMembersDomSignals,
    detectPageContext,
    createDebouncedScheduler,
    isCurrentUserRow,
    inferChatGptRole,
    inferGoogleRoleAndStatus,
    dedupeSyncedMembers,
    computeMembersSignature,
    extractSeatQuotaHints,
    extractSeatLimitHint,
    parseChatGptRows,
    findChatGptOwnerEmail,
    classifyChatGptTabLabel,
    parseGoogleEntries,
    scrapeChatGptSeatCardsFromDom,
    scrapeChatGptDom,
    scrapeGoogleFamilyDom,
    setNativeInputValue,
    fillEmailsIntoInput,
  };

  // Stop here when loaded inside a non-extension test harness without chrome.runtime
  if (
    typeof chrome === 'undefined' ||
    !chrome.runtime ||
    typeof chrome.runtime.sendMessage !== 'function' ||
    typeof document === 'undefined'
  ) {
    return;
  }

  // Idempotent guard against duplicate on-demand injection via chrome.scripting.executeScript
  if (globalScope.__AI_SEAT_HUB_CONTENT_BOOTED__) {
    if (typeof globalScope.__AI_SEAT_HUB_RECHECK_ROUTE__ === 'function') {
      globalScope.__AI_SEAT_HUB_RECHECK_ROUTE__();
    }
    return;
  }
  globalScope.__AI_SEAT_HUB_CONTENT_BOOTED__ = true;

  // ==================== Background Messaging Bridge ====================

  function sendBg(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message || '扩展通信失败'));
            return;
          }
          if (!response || !response.ok) {
            reject(new Error((response && response.error) || '本地平台返回异常'));
            return;
          }
          resolve(response);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  async function copyTextSafe(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  // ==================== In-Page Highlighting (Send Button & Target Row) ====================

  let activeSendHighlight = null;
  let activeTargetHighlight = null;

  function clearSendHighlight() {
    if (!activeSendHighlight) {
      return;
    }
    const { el, badge, cleanup } = activeSendHighlight;
    if (el) {
      el.classList.remove('ai-seat-hub-send-highlight');
    }
    if (badge) {
      badge.remove();
    }
    if (cleanup) {
      cleanup();
    }
    activeSendHighlight = null;
  }

  function highlightOfficialSendButton(btn) {
    clearSendHighlight();
    if (!btn) {
      return;
    }
    btn.classList.add('ai-seat-hub-send-highlight');
    const badge = document.createElement('div');
    badge.className = 'ai-seat-hub-send-badge';
    badge.textContent = '✨ 邮箱已填好，请核对后亲手点击发送';
    document.body.appendChild(badge);

    const reposition = () => {
      if (!document.body.contains(btn) || !isElementVisible(btn)) {
        clearSendHighlight();
        return;
      }
      const rect = btn.getBoundingClientRect();
      const badgeRect = badge.getBoundingClientRect();
      const top = Math.max(10, rect.top - badgeRect.height - 10);
      const left = Math.min(
        window.innerWidth - badgeRect.width - 12,
        Math.max(12, rect.left + rect.width / 2 - badgeRect.width / 2),
      );
      badge.style.top = `${top}px`;
      badge.style.left = `${left}px`;
    };

    reposition();
    const onScrollOrResize = () => reposition();
    const onUserClick = () => {
      // Passive cleanup once the human user clicks the official send button
      setTimeout(() => clearSendHighlight(), 300);
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    btn.addEventListener('click', onUserClick, { once: true });

    const watchdog = setInterval(() => {
      if (!document.body.contains(btn)) {
        clearSendHighlight();
      } else {
        reposition();
      }
    }, 600);

    activeSendHighlight = {
      el: btn,
      badge,
      cleanup: () => {
        clearInterval(watchdog);
        window.removeEventListener('scroll', onScrollOrResize, true);
        window.removeEventListener('resize', onScrollOrResize);
        btn.removeEventListener('click', onUserClick);
      },
    };
  }

  function clearTargetHighlight() {
    if (!activeTargetHighlight) {
      return;
    }
    const { el, badge, cleanup } = activeTargetHighlight;
    if (el) {
      el.classList.remove('ai-seat-hub-target-highlight');
    }
    if (badge) {
      badge.remove();
    }
    if (cleanup) {
      cleanup();
    }
    activeTargetHighlight = null;
  }

  function highlightTargetRow(rowEl, labelText) {
    clearTargetHighlight();
    if (!rowEl) {
      return;
    }
    rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    rowEl.classList.add('ai-seat-hub-target-highlight');

    const badge = document.createElement('div');
    badge.className = 'ai-seat-hub-target-badge';
    badge.textContent = labelText;
    document.body.appendChild(badge);

    const reposition = () => {
      if (!document.body.contains(rowEl)) {
        clearTargetHighlight();
        return;
      }
      const rect = rowEl.getBoundingClientRect();
      const badgeRect = badge.getBoundingClientRect();
      const top = Math.max(10, Math.min(window.innerHeight - badgeRect.height - 10, rect.top - badgeRect.height - 8));
      const left = Math.max(12, Math.min(window.innerWidth - badgeRect.width - 12, rect.right - badgeRect.width));
      badge.style.top = `${top}px`;
      badge.style.left = `${left}px`;
    };

    setTimeout(reposition, 260);
    const onScrollOrResize = () => reposition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    const timer = setTimeout(() => clearTargetHighlight(), 30_000);

    activeTargetHighlight = {
      el: rowEl,
      badge,
      cleanup: () => {
        clearTimeout(timer);
        window.removeEventListener('scroll', onScrollOrResize, true);
        window.removeEventListener('resize', onScrollOrResize);
      },
    };
  }

  // ==================== Interactive Page Helpers (Assisted Fill & Locate) ====================

  function findVisibleButtonByRegex(root, regex) {
    const candidates = Array.from(
      root.querySelectorAll('button, [role="button"], a[href]'),
    );
    for (const el of candidates) {
      if (!isElementVisible(el)) {
        continue;
      }
      const txt = (getSpacedElementText(el) || el.getAttribute('aria-label') || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (regex.test(txt)) {
        return el;
      }
    }
    return null;
  }

  function findInviteEmailInput(provider) {
    const dialog = document.querySelector('[role="dialog"]');
    const scopes = dialog && isElementVisible(dialog) ? [dialog, document] : [document];
    const selectors =
      provider === 'chatgpt'
        ? [
            'input[type="email"]',
            'input[placeholder*="email" i]',
            'input[placeholder*="邮箱"]',
            'input[placeholder*="地址"]',
            'textarea[placeholder*="email" i]',
            'textarea[placeholder*="邮箱"]',
            '[role="dialog"] textarea',
            '[role="dialog"] input[type="text"]',
          ]
        : [
            'input[type="email"]',
            'input[aria-label*="email" i]',
            'input[aria-label*="邮箱"]',
            'input[aria-label*="电子邮件"]',
            'input[placeholder*="email" i]',
            'input[placeholder*="邮箱"]',
            'input[placeholder*="电子邮件"]',
            'input[role="combobox"]',
          ];

    for (const scope of scopes) {
      for (const sel of selectors) {
        const nodes = Array.from(scope.querySelectorAll(sel));
        for (const node of nodes) {
          if (isElementVisible(node)) {
            return node;
          }
        }
      }
    }
    return null;
  }

  function findOfficialSendButton(provider) {
    const dialog = document.querySelector('[role="dialog"]');
    const scope = dialog && isElementVisible(dialog) ? dialog : document;
    const regex =
      provider === 'chatgpt'
        ? /^(send\s*invites?|invite|next|continue|发送邀请|发送|下一步|继续)$/i
        : /^(send|send\s+invitations?|发送|发送邀请|傳送)$/i;

    const btn = findVisibleButtonByRegex(scope, regex);
    if (btn) {
      return btn;
    }
    const submitBtns = Array.from(scope.querySelectorAll('button[type="submit"]'));
    for (const candidate of submitBtns) {
      if (isElementVisible(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  async function waitForInviteInput(provider, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = findInviteEmailInput(provider);
      if (found) {
        return found;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  }

  function findMemberRowElement(targetEmail) {
    const needle = targetEmail.trim().toLowerCase();
    if (!needle) {
      return null;
    }

    const groupSelectors = [
      'table tbody tr',
      '[role="row"]',
      'a[href*="/family/"]',
      '[role="listitem"]',
      'main li',
    ];

    for (const sel of groupSelectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const node of nodes) {
        if (!isElementVisible(node)) {
          continue;
        }
        const rowEmails = extractEmailsFromElement(node);
        if (
          rowEmails.some((e) => e.toLowerCase() === needle) ||
          getSpacedElementText(node).toLowerCase().includes(needle)
        ) {
          return node;
        }
      }
    }

    // Fallback: smallest visible container holding target email
    const root = document.querySelector('main') || document.body;
    if (!root) {
      return null;
    }
    let best = null;
    let bestLen = Infinity;
    const blocks = Array.from(root.querySelectorAll('div, section, li, tr, a'));
    for (const el of blocks) {
      if (!isElementVisible(el)) {
        continue;
      }
      const text = getSpacedElementText(el);
      const rowEmails = extractEmailsFromElement(el);
      if (
        text.length < bestLen &&
        text.length <= 500 &&
        (rowEmails.some((e) => e.toLowerCase() === needle) ||
          text.toLowerCase().includes(needle))
      ) {
        best = el;
        bestLen = text.length;
      }
    }
    return best;
  }

  // ==================== Widget State & Controller ====================

  const state = {
    context: null,
    collapsed: false,
    connected: false,
    settings: {
      serverUrl: 'http://127.0.0.1:3845',
      autoSyncEnabled: true,
      boundAccountByProvider: {},
      lastSyncSummary: null,
    },
    accounts: [],
    commands: [],
    viewCache: {
      active: [],
      pending: [],
      sawActiveTab: false,
      sawPendingTab: false,
    },
    lastScraped: {
      members: [],
      detectedOwnerEmail: null,
      seatLimitHint: null,
      reservedSeatsHint: null,
      availableSeatsHint: null,
      isPendingTab: false,
    },
    lastSyncedSignature: '',
    syncing: false,
    notice: null, // { type: 'info'|'success'|'warn'|'error', text: string }
  };

  let rootEl = null;
  let observer = null;
  let pollTimer = null;
  let urlWatcherTimer = null;
  let lastUrl = '';

  const scanScheduler = createDebouncedScheduler(
    () => {
      if (!state.context) {
        return;
      }
      scrapeCurrentPage();
      renderWidget();
      if (state.settings.autoSyncEnabled) {
        void performSync('auto');
      }
    },
    1500,
    3500,
  );

  function setNotice(type, text) {
    state.notice = { type, text };
    renderWidget();
  }

  function getBoundAccount() {
    if (!state.context) {
      return null;
    }
    const boundId = state.settings.boundAccountByProvider[state.context.provider];
    if (!boundId) {
      return null;
    }
    return state.accounts.find((a) => a.id === boundId) || null;
  }

  function getCombinedMembersForSync() {
    if (!state.context) {
      return { members: [], canSafelySync: false, warning: '' };
    }
    const scraped = state.lastScraped;

    if (state.context.provider === 'chatgpt') {
      if (scraped.isRequestsTab) {
        if (!state.viewCache.sawActiveTab) {
          return {
            members: [],
            canSafelySync: false,
            warning: '当前处于「待处理请求」页签，请先切回「用户 / 成员」页签同步已分配席位。',
          };
        }
        const activeEmails = new Set(state.viewCache.active.map((m) => m.email.toLowerCase()));
        const mergedPending = state.viewCache.pending.filter(
          (m) => !activeEmails.has(m.email.toLowerCase()),
        );
        return {
          members: dedupeSyncedMembers([...state.viewCache.active, ...mergedPending]),
          canSafelySync: true,
          warning: '',
        };
      }

      if (scraped.isPendingTab) {
        state.viewCache.pending = scraped.members;
        state.viewCache.sawPendingTab = true;
        if (!state.viewCache.sawActiveTab) {
          return {
            members: scraped.members,
            canSafelySync: false,
            warning: `当前在「待处理的邀请」页签（识别 ${scraped.members.length} 条），请先切回「用户 / 成员」页签以防漏同步已上车成员。`,
          };
        }
        const activeEmails = new Set(state.viewCache.active.map((m) => m.email.toLowerCase()));
        const mergedPending = state.viewCache.pending.filter(
          (m) => !activeEmails.has(m.email.toLowerCase()),
        );
        return {
          members: dedupeSyncedMembers([...state.viewCache.active, ...mergedPending]),
          canSafelySync: true,
          warning: '',
        };
      }

      if (scraped.members.length > 0) {
        state.viewCache.active = scraped.members;
        state.viewCache.sawActiveTab = true;
      }
      const activeEmails = new Set(state.viewCache.active.map((m) => m.email.toLowerCase()));
      const mergedPending = state.viewCache.pending.filter(
        (m) => !activeEmails.has(m.email.toLowerCase()),
      );
      const combined = dedupeSyncedMembers([...state.viewCache.active, ...mergedPending]);
      return {
        members: combined,
        canSafelySync: combined.length > 0,
        warning: '',
      };
    }

    return {
      members: scraped.members,
      canSafelySync: scraped.members.length > 0,
      warning: '',
    };
  }

  function scrapeCurrentPage() {
    if (!state.context) {
      return;
    }
    state.lastScraped =
      state.context.provider === 'chatgpt'
        ? scrapeChatGptDom(document)
        : scrapeGoogleFamilyDom(document);
  }

  async function performSync(source) {
    if (!state.context || state.syncing) {
      return null;
    }

    scrapeCurrentPage();
    const { members, canSafelySync, warning } = getCombinedMembersForSync();

    if (!canSafelySync) {
      if (source === 'manual') {
        setNotice(
          'warn',
          warning ||
            '当前页面尚未识别到成员邮箱，请确认成员列表已加载完成后再试。',
        );
      }
      return null;
    }

    const signature = `${computeMembersSignature(members)}||limit=${state.lastScraped.seatLimitHint ?? ''}||reserved=${state.lastScraped.reservedSeatsHint ?? ''}`;
    if (source === 'auto' && signature === state.lastSyncedSignature) {
      return null;
    }

    state.syncing = true;
    renderWidget();

    try {
      const resp = await sendBg({
        type: 'SYNC_SEATS',
        payload: {
          accountId: state.settings.boundAccountByProvider[state.context.provider] || null,
          provider: state.context.provider,
          pageUrl: window.location.href,
          detectedOwnerEmail: state.lastScraped.detectedOwnerEmail,
          members,
          seatLimitHint: state.lastScraped.seatLimitHint,
          reservedSeatsHint: state.lastScraped.reservedSeatsHint,
          availableSeatsHint: state.lastScraped.availableSeatsHint,
          source,
        },
      });

      state.connected = true;
      state.lastSyncedSignature = signature;

      // Reload settings in case backend auto-matched & bound accountId
      const settingsResp = await sendBg({ type: 'GET_SETTINGS' });
      state.settings = settingsResp.data;

      const data = resp.data || {};
      const aliasLabel = data.accountAlias || data.accountEmail || '当前主号';
      const reservedDisplay =
        typeof data.reservedSeats === 'number' && data.reservedSeats > 0
          ? ` · 暂留 ${data.reservedSeats} 席(不可用)`
          : '';
      const limitSuffix =
        data.seatLimitUpdated === true && typeof data.seatLimit === 'number'
          ? `（席位上限已同步为 ${data.seatLimit} 席）`
          : '';
      const summaryText = `已同步至「${aliasLabel}」：已上车 ${data.activeCount ?? 0} · 待接受 ${data.pendingCount ?? 0} · 移除 ${data.removedCount ?? 0}${reservedDisplay}${limitSuffix}`;
      setNotice('success', summaryText);

      // Refresh commands after syncing/binding
      await refreshCommands();
      return resp;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/无法连接本地平台|超时/.test(msg)) {
        state.connected = false;
      }
      if (source === 'manual') {
        setNotice('error', msg);
      } else {
        setNotice('warn', `自动同步未完成：${msg}`);
      }
      return null;
    } finally {
      state.syncing = false;
      renderWidget();
    }
  }

  async function refreshCommands() {
    if (!state.context) {
      return;
    }
    try {
      const boundId = state.settings.boundAccountByProvider[state.context.provider];
      const resp = await sendBg({
        type: 'GET_COMMANDS',
        provider: state.context.provider,
        accountId: boundId || undefined,
        status: 'pending',
      });
      state.connected = true;
      state.commands = Array.isArray(resp.data) ? resp.data : [];
      renderWidget();
    } catch {
      // Keep quiet on background poll error; heartbeat tracks connectivity
    }
  }

  async function refreshHeartbeatAndData() {
    if (!state.context) {
      return;
    }
    try {
      const settingsResp = await sendBg({ type: 'GET_SETTINGS' });
      state.settings = settingsResp.data;

      await sendBg({
        type: 'HEARTBEAT',
        provider: state.context.provider,
        pageUrl: window.location.href,
      });
      state.connected = true;

      const accResp = await sendBg({ type: 'GET_ACCOUNTS' });
      state.accounts = Array.isArray(accResp.data) ? accResp.data : [];

      await refreshCommands();
    } catch {
      state.connected = false;
      renderWidget();
    }
  }

  async function executeInviteCommand(cmd) {
    if (!state.context) {
      return;
    }
    const emails = Array.isArray(cmd.targetEmails) ? cmd.targetEmails.filter(Boolean) : [];
    if (emails.length === 0) {
      setNotice('warn', '该邀请指令没有包含有效邮箱');
      return;
    }

    const provider = state.context.provider;
    let emailInput = findInviteEmailInput(provider);

    if (!emailInput) {
      const openBtnRegex =
        provider === 'chatgpt'
          ? /invite\s*members?|add\s*members?|邀请成员|添加成员/i
          : /send\s+invitations?|invite\s+family\s+members?|add\s+member|发送邀请|邀请家庭成员|邀請家庭成員/i;

      const isAlreadyOnGoogleInvitePage =
        provider === 'gemini' && window.location.pathname.toLowerCase().includes('/invite');
      const opener = isAlreadyOnGoogleInvitePage
        ? null
        : findVisibleButtonByRegex(document, openBtnRegex);
      const safeToOpenModal =
        opener &&
        !(opener.closest && opener.closest('[role="dialog"]')) &&
        opener.getAttribute('type') !== 'submit';

      if (safeToOpenModal) {
        opener.click();
        emailInput = await waitForInviteInput(provider, 4000);
      }
    }

    if (!emailInput) {
      await copyTextSafe(emails.join('\n'));
      setNotice(
        'warn',
        `未检测到邀请输入框，已将 ${emails.length} 个邮箱复制到剪贴板，请手动打开官方邀请框并粘贴发送。`,
      );
      return;
    }

    const filledCount = await fillEmailsIntoInput(emailInput, emails);
    await copyTextSafe(emails.join('\n'));

    // Strictly STOP before clicking Send — highlight the official Send button for human review!
    await new Promise((r) => setTimeout(r, 250));
    const sendBtn = findOfficialSendButton(provider);
    if (sendBtn) {
      highlightOfficialSendButton(sendBtn);
    }

    setNotice(
      'success',
      `已自动填入 ${filledCount} 个受邀邮箱并高亮官方发送按钮，请核对后亲手点击发送；完成后可点击下方「已完成」。`,
    );
  }

  async function executeLocateMemberCommand(cmd) {
    if (!state.context) {
      return;
    }
    const targetEmail = Array.isArray(cmd.targetEmails) && cmd.targetEmails[0] ? cmd.targetEmails[0] : '';
    if (!targetEmail) {
      setNotice('warn', '该指令未指定目标成员邮箱');
      return;
    }

    await copyTextSafe(targetEmail);

    if (state.context.provider === 'chatgpt') {
      if (cmd.type === 'revoke_invite') {
        const pendingTab = findVisibleButtonByRegex(
          document,
          /待处理的?邀请|pending\s*invites?|待接受邀请|已邀请/i,
        );
        if (pendingTab) {
          pendingTab.click();
          await new Promise((r) => setTimeout(r, 800));
        }
      } else if (cmd.type === 'remove_member') {
        const membersTab = findVisibleButtonByRegex(
          document,
          /^(用户|成员|已加入成员|users?|members?|active\s*members?)$/i,
        );
        if (membersTab) {
          membersTab.click();
          await new Promise((r) => setTimeout(r, 700));
        }
      }
    }

    const rowEl = findMemberRowElement(targetEmail);
    if (rowEl) {
      const label =
        cmd.type === 'revoke_invite'
          ? '◀ 平台待撤回邀请目标'
          : '◀ 平台待移除成员目标';
      highlightTargetRow(rowEl, label);
      setNotice(
        'info',
        `已高亮定位「${targetEmail}」（并已复制邮箱），请在页面上操作后点击下方「已完成」。`,
      );
    } else {
      setNotice(
        'warn',
        `当前视图未直接找到「${targetEmail}」，已复制邮箱到剪贴板，请在页面搜索框粘贴查找或确认是否已处理。`,
      );
    }
  }

  async function handleAckCommand(cmd, status) {
    try {
      await sendBg({
        type: 'ACK_COMMAND',
        commandId: cmd.id,
        status,
        note: status === 'completed' ? '已在 Chrome 扩展中确认完成' : '已在 Chrome 扩展中忽略',
      });
      clearSendHighlight();
      clearTargetHighlight();
      state.commands = state.commands.filter((c) => c.id !== cmd.id);
      setNotice(
        'success',
        status === 'completed' ? '已回报平台标记该指令完成' : '已忽略该待办指令',
      );
      if (status === 'completed') {
        setTimeout(() => {
          void performSync('manual');
        }, 900);
      }
    } catch (err) {
      setNotice('error', err instanceof Error ? err.message : '回报平台指令状态失败');
    }
  }

  // ==================== Safe DOM Builder (Zero innerHTML — Google Trusted Types Safe) ====================

  function createEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function renderWidget() {
    if (!state.context) {
      if (rootEl) {
        rootEl.remove();
        rootEl = null;
      }
      return;
    }

    if (!rootEl) {
      rootEl = document.createElement('div');
      rootEl.id = ROOT_ID;
      document.body.appendChild(rootEl);
    }

    if (state.collapsed) {
      const pill = createEl('button', 'ai-seat-hub-pill');
      pill.type = 'button';
      pill.appendChild(createEl('span', 'ai-seat-hub-pill-brand'));
      pill.appendChild(createEl('span', '', '席位管家'));
      if (state.commands.length > 0) {
        pill.appendChild(createEl('span', 'ai-seat-hub-pill-count', state.commands.length));
      }
      pill.addEventListener('click', () => {
        state.collapsed = false;
        renderWidget();
      });
      rootEl.replaceChildren(pill);
      return;
    }

    const card = createEl('div', 'ai-seat-hub-card');
    card.appendChild(createEl('div', 'ai-seat-hub-accent'));

    // Header
    const header = createEl('div', 'ai-seat-hub-header');
    const titleWrap = createEl('div', 'ai-seat-hub-title-wrap');
    titleWrap.appendChild(createEl('span', 'ai-seat-hub-pill-brand'));
    titleWrap.appendChild(createEl('span', 'ai-seat-hub-title', 'AI 席位管家'));

    const statusPill = createEl(
      'span',
      `ai-seat-hub-status-pill ${state.connected ? 'ai-seat-hub-status-online' : 'ai-seat-hub-status-offline'}`,
    );
    statusPill.appendChild(createEl('span', 'ai-seat-hub-status-dot'));
    statusPill.appendChild(createEl('span', '', state.connected ? '已连平台' : '未连接'));
    titleWrap.appendChild(statusPill);
    header.appendChild(titleWrap);

    const collapseBtn = createEl('button', 'ai-seat-hub-icon-btn', '—');
    collapseBtn.type = 'button';
    collapseBtn.title = '收起悬浮助手';
    collapseBtn.addEventListener('click', () => {
      state.collapsed = true;
      renderWidget();
    });
    header.appendChild(collapseBtn);
    card.appendChild(header);

    // Body
    const body = createEl('div', 'ai-seat-hub-body');

    // Bound account & provider row
    const metaRow = createEl('div', 'ai-seat-hub-meta-row');
    const boundAccount = getBoundAccount();
    const providerLabel = state.context.provider === 'chatgpt' ? 'ChatGPT Team' : 'Google 家庭组';
    const badgeClass =
      state.context.provider === 'chatgpt'
        ? 'ai-seat-hub-badge ai-seat-hub-badge-chatgpt'
        : 'ai-seat-hub-badge ai-seat-hub-badge-gemini';
    metaRow.appendChild(
      createEl(
        'span',
        badgeClass,
        boundAccount ? `${boundAccount.alias || boundAccount.email}` : `${providerLabel} · 自动匹配`,
      ),
    );
    metaRow.appendChild(
      createEl('span', '', state.settings.autoSyncEnabled ? '自动同步开' : '仅手动同步'),
    );
    body.appendChild(metaRow);

    // Current DOM recognition summary
    const combined = getCombinedMembersForSync();
    const activeCount = combined.members.filter((m) => m.seatStatus === 'active').length;
    const pendingCount = combined.members.filter((m) => m.seatStatus === 'pending').length;
    const reservedCount =
      typeof state.lastScraped.reservedSeatsHint === 'number' &&
      state.lastScraped.reservedSeatsHint > 0
        ? state.lastScraped.reservedSeatsHint
        : 0;
    const stats = createEl('div', 'ai-seat-hub-stats');
    stats.appendChild(createEl('span', '', '当前页识别'));
    stats.appendChild(
      createEl(
        'strong',
        '',
        reservedCount > 0
          ? `已上车 ${activeCount} · 待接受 ${pendingCount} · 暂留 ${reservedCount} 席(不可用)`
          : `已上车 ${activeCount} · 待接受 ${pendingCount}`,
      ),
    );
    body.appendChild(stats);

    // Manual Sync Button
    const syncBtn = createEl(
      'button',
      'ai-seat-hub-btn ai-seat-hub-btn-primary',
      state.syncing ? '正在同步席位...' : '🔄 立即同步席位',
    );
    syncBtn.type = 'button';
    syncBtn.disabled = state.syncing;
    syncBtn.addEventListener('click', () => {
      void performSync('manual');
    });
    body.appendChild(syncBtn);

    // Inline Notice
    if (state.notice && state.notice.text) {
      const noticeEl = createEl(
        'div',
        `ai-seat-hub-notice ai-seat-hub-notice-${state.notice.type || 'info'}`,
        state.notice.text,
      );
      body.appendChild(noticeEl);
    }

    // Pending Platform Commands
    if (state.commands.length > 0) {
      const secTitle = createEl('div', 'ai-seat-hub-section-title');
      secTitle.appendChild(createEl('span', '', '平台待处理指令'));
      secTitle.appendChild(createEl('span', '', `${state.commands.length} 条`));
      body.appendChild(secTitle);

      const cmdList = createEl('div', 'ai-seat-hub-cmd-list');
      for (const cmd of state.commands) {
        const typeClass =
          cmd.type === 'invite_members'
            ? 'ai-seat-hub-cmd-invite'
            : cmd.type === 'revoke_invite'
              ? 'ai-seat-hub-cmd-revoke'
              : 'ai-seat-hub-cmd-remove';
        const cmdCard = createEl('div', `ai-seat-hub-cmd-card ${typeClass}`);

        const typeTitle =
          cmd.type === 'invite_members'
            ? '邀请新成员上车'
            : cmd.type === 'revoke_invite'
              ? '撤回待接受邀请'
              : '移除已上车成员';
        const cmdHead = createEl('div', 'ai-seat-hub-cmd-head');
        cmdHead.appendChild(createEl('span', '', typeTitle));
        cmdHead.appendChild(createEl('span', '', cmd.accountAlias || ''));
        cmdCard.appendChild(cmdHead);

        const chips = createEl('div', 'ai-seat-hub-email-chips');
        for (const email of cmd.targetEmails || []) {
          chips.appendChild(createEl('span', 'ai-seat-hub-email-chip', email));
        }
        cmdCard.appendChild(chips);

        const actions = createEl('div', 'ai-seat-hub-cmd-actions');
        if (cmd.type === 'invite_members') {
          const fillBtn = createEl(
            'button',
            'ai-seat-hub-btn ai-seat-hub-btn-emerald',
            '✨ 一键打开邀请框并填入邮箱',
          );
          fillBtn.type = 'button';
          fillBtn.addEventListener('click', () => {
            void executeInviteCommand(cmd);
          });
          actions.appendChild(fillBtn);
        } else {
          const locateBtn = createEl(
            'button',
            'ai-seat-hub-btn ai-seat-hub-btn-rose',
            '🎯 高亮定位该成员',
          );
          locateBtn.type = 'button';
          locateBtn.addEventListener('click', () => {
            void executeLocateMemberCommand(cmd);
          });
          actions.appendChild(locateBtn);
        }

        const doneBtn = createEl('button', 'ai-seat-hub-btn ai-seat-hub-btn-ghost', '已完成');
        doneBtn.type = 'button';
        doneBtn.addEventListener('click', () => {
          void handleAckCommand(cmd, 'completed');
        });
        actions.appendChild(doneBtn);

        const dismissBtn = createEl('button', 'ai-seat-hub-btn ai-seat-hub-btn-ghost', '忽略');
        dismissBtn.type = 'button';
        dismissBtn.addEventListener('click', () => {
          void handleAckCommand(cmd, 'dismissed');
        });
        actions.appendChild(dismissBtn);

        cmdCard.appendChild(actions);
        cmdList.appendChild(cmdCard);
      }
      body.appendChild(cmdList);
    }

    card.appendChild(body);

    // Footer
    const footer = createEl('div', 'ai-seat-hub-footer');
    footer.appendChild(createEl('span', '', state.settings.serverUrl.replace(/^https?:\/\//, '')));
    const openBtn = createEl('button', 'ai-seat-hub-link-btn', '打开本地平台 ↗');
    openBtn.type = 'button';
    openBtn.addEventListener('click', () => {
      void sendBg({ type: 'OPEN_PLATFORM' });
    });
    footer.appendChild(openBtn);
    card.appendChild(footer);

    rootEl.replaceChildren(card);
  }

  // ==================== Lifecycle & SPA Route Activation ====================

  function scheduleDebouncedScan() {
    scanScheduler.schedule();
  }

  function deactivatePage() {
    state.context = null;
    state.commands = [];
    state.lastSyncedSignature = '';
    state.viewCache = { active: [], pending: [], sawActiveTab: false, sawPendingTab: false };
    clearSendHighlight();
    clearTargetHighlight();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    scanScheduler.cancel();
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    renderWidget();
  }

  function activatePage(ctx) {
    const providerChanged = !state.context || state.context.provider !== ctx.provider;
    state.context = ctx;
    if (providerChanged) {
      state.lastSyncedSignature = '';
      state.notice = null;
      state.viewCache = { active: [], pending: [], sawActiveTab: false, sawPendingTab: false };
    }

    scrapeCurrentPage();
    renderWidget();

    void refreshHeartbeatAndData().then(() => {
      scheduleDebouncedScan();
    });

    if (!observer && document.body) {
      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.target && isElementInsideOurWidget(m.target)) {
            return;
          }
        }
        scheduleDebouncedScan();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }

    if (!pollTimer) {
      pollTimer = setInterval(() => {
        if (state.context && document.visibilityState === 'visible') {
          void refreshHeartbeatAndData();
        }
      }, 15_000);
    }
  }

  function evaluateRoute() {
    const href = window.location.href;
    const ctx = detectPageContext(href, document);
    if (!ctx) {
      if (state.context) {
        deactivatePage();
      }
      lastUrl = href;
      return;
    }
    if (!state.context || state.context.provider !== ctx.provider || href !== lastUrl) {
      activatePage(ctx);
    }
    lastUrl = href;
  }

  globalScope.__AI_SEAT_HUB_RECHECK_ROUTE__ = evaluateRoute;

  // Listen for popup "立即同步当前标签页" command
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') {
      return false;
    }
    if (message.type === 'CONTENT_TRIGGER_SYNC') {
      evaluateRoute();
      if (!state.context) {
        sendResponse({
          ok: false,
          error: '当前页面不是受支持的 ChatGPT Business/Team 成员页或 Google 家庭组管理页',
        });
        return false;
      }
      performSync('manual')
        .then((resp) => {
          if (resp && resp.ok) {
            sendResponse({ ok: true, data: resp.data, summary: resp.summary });
          } else {
            sendResponse({
              ok: false,
              error:
                (state.notice && state.notice.text) ||
                '未能从当前页面识别到可同步的成员列表',
            });
          }
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      return true;
    }
    return false;
  });

  window.addEventListener('popstate', evaluateRoute);
  window.addEventListener('hashchange', evaluateRoute);
  urlWatcherTimer = setInterval(() => {
    const href = window.location.href;
    if (
      href !== lastUrl ||
      (!state.context && isChatGptOrOpenAiHost(window.location.hostname))
    ) {
      evaluateRoute();
    }
  }, 1000);

  window.addEventListener('beforeunload', () => {
    if (urlWatcherTimer) {
      clearInterval(urlWatcherTimer);
    }
    deactivatePage();
  });

  // Initial check
  evaluateRoute();
})(typeof window !== 'undefined' ? window : globalThis);
