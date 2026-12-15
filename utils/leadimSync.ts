import { 
  getLeads, 
  saveLead, 
  updateLead, 
  getDeletedLeadimIdentifiers 
} from '@/utils/storage';
import { v4 as uuidv4 } from 'uuid';

function parseLeadimDate(dateStr?: string): string {
  if (!dateStr) return new Date().toISOString();
  // Format: "DD/MM/YYYY HH:mm" e.g. "10/08/2026 09:00"
  const parts = dateStr.match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (!parts) return new Date().toISOString();
  const [_, day, month, year, hours, minutes] = parts;
  const date = new Date(Date.UTC(+year, +month - 1, +day, +hours - 3, +minutes)); // Israel UTC+3 offset
  return date.toISOString();
}

let activeSyncPromise: Promise<number> | null = null;
let lastSyncCompletedAt = 0;
const SYNC_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes between automatic Lead.IM scrapes

export async function syncNewLeadsFromLeadim(options?: { force?: boolean }): Promise<number> {
  const force = Boolean(options?.force);
  if (!force && lastSyncCompletedAt > 0 && Date.now() - lastSyncCompletedAt < SYNC_COOLDOWN_MS) {
    return 0;
  }
  if (activeSyncPromise) {
    return activeSyncPromise;
  }
  activeSyncPromise = runSyncNewLeadsFromLeadim()
    .then((count) => {
      lastSyncCompletedAt = Date.now();
      return count;
    })
    .finally(() => {
      activeSyncPromise = null;
    });
  return activeSyncPromise;
}

async function runSyncNewLeadsFromLeadim(): Promise<number> {
  try {
    const username = process.env.LEADIM_USERNAME || 'gili.harutz@gmail.com';
    const password = process.env.LEADIM_PASSWORD || 'Gili0394!!';
    const accountId = process.env.LEADIM_ACCOUNT_ID || '6553';

    // 1. Login to Lead.IM
    const getRes = await fetch('https://sys.lead.im/account/login', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    });
    const initCookie = getRes.headers.get('set-cookie');
    const html = await getRes.text();

    const viewstate = html.match(/id="__VIEWSTATE"\s+value="([^"]+)"/)?.[1] || '';
    const viewstategen = html.match(/id="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/)?.[1] || '';

    const loginParams = new URLSearchParams();
    loginParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
    loginParams.append('__EVENTARGUMENT', '');
    loginParams.append('__CMD', 'login');
    loginParams.append('__ARG', '');
    loginParams.append('__VIEWSTATE', viewstate);
    loginParams.append('__VIEWSTATEGENERATOR', viewstategen);
    loginParams.append('lm$mpi$scms_csm_txt', 'passed');
    loginParams.append('lm$contMain$txtUser', username);
    loginParams.append('lm$contMain$txtPass', password);

    const loginRes = await fetch('https://sys.lead.im/account/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cookie': initCookie || '',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      },
      body: loginParams.toString(),
      redirect: 'manual',
    });

    const authCookie = loginRes.headers.get('set-cookie');
    const allCookies = [initCookie, authCookie].filter(Boolean).map(c => c!.split(';')[0]).join('; ');

    const dbLeads = await getLeads();
    const deleted = await getDeletedLeadimIdentifiers();

    const mainCrmLeads = dbLeads.filter(l => l.source !== 'CSV Campaign' && !l.id?.startsWith('cmp_'));
    const existingLeadimIds = new Set(mainCrmLeads.map(l => l.leadimId).filter(Boolean));

    // 2. Fetch initial leads page (Page 1) to get actual leads page ViewState
    const leadsPageRes = await fetch(`https://sys.lead.im/a/${accountId}/leads`, {
      headers: {
        'Cookie': allCookies,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      },
    });

    let currentHtml = await leadsPageRes.text();
    let currentVs = currentHtml.match(/id="__VIEWSTATE"\s+value="([^"]+)"/)?.[1] || viewstate;
    let currentVsg = currentHtml.match(/id="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/)?.[1] || viewstategen;

    // 3. Set date range to all leads
    const drangeParams = new URLSearchParams();
    drangeParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
    drangeParams.append('__EVENTARGUMENT', '');
    drangeParams.append('__CMD', 'lm_sidebar_contSidebar_sideMenu_dv_ct_dvFilters_fs_lblCRange_crange_change_drange');
    drangeParams.append('__ARG', 'allleads');
    drangeParams.append('__VIEWSTATE', currentVs);
    drangeParams.append('__VIEWSTATEGENERATOR', currentVsg);
    drangeParams.append('lm$mpi$scms_csm_txt', 'passed');

    const drangeRes = await fetch(`https://sys.lead.im/a/${accountId}/leads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cookie': allCookies,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      },
      body: drangeParams.toString(),
    });

    currentHtml = await drangeRes.text();
    currentVs = currentHtml.match(/id="__VIEWSTATE"\s+value="([^"]+)"/)?.[1] || currentVs;
    currentVsg = currentHtml.match(/id="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/)?.[1] || currentVsg;

    // 4. Set page size to 100 leads per page
    const ippParams = new URLSearchParams();
    ippParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
    ippParams.append('__EVENTARGUMENT', '');
    ippParams.append('__CMD', 'lm_toolbar_contToolbar_pgrPager_cmd');
    ippParams.append('__ARG', 'ipp100');
    ippParams.append('__VIEWSTATE', currentVs);
    ippParams.append('__VIEWSTATEGENERATOR', currentVsg);
    ippParams.append('lm$mpi$scms_csm_txt', 'passed');

    const ippRes = await fetch(`https://sys.lead.im/a/${accountId}/leads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cookie': allCookies,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      },
      body: ippParams.toString(),
    });

    currentHtml = await ippRes.text();
    currentVs = currentHtml.match(/id="__VIEWSTATE"\s+value="([^"]+)"/)?.[1] || currentVs;
    currentVsg = currentHtml.match(/id="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/)?.[1] || currentVsg;

    let totalNewLeadsCount = 0;
    let pageNum = 1;
    let keepScanningPages = true;

    // Sequentially scan Page 1, Page 2, Page 3... until we reach a page where ALL leads are already in DB!
    while (keepScanningPages && pageNum <= 15) {
      let pageInsertedCount = 0;
      const trRegex = /<tr[^>]*data-arg="(\d+)"[^>]*>([\s\S]*?)<\/tr>/gi;
      let trMatch;

      while ((trMatch = trRegex.exec(currentHtml)) !== null) {
        const leadimId = trMatch[1];
        const rowContent = trMatch[2];
        const rowText = rowContent.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

        // Skip if active lead by leadimId or tombstoned deleted lead
        if (existingLeadimIds.has(leadimId) || deleted.leadimIds.has(leadimId)) continue;

        const tds = Array.from(rowContent.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map(m => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

        const dateStr = tds[2] || '';
        const createdAt = parseLeadimDate(dateStr);

        const campaign = tds[4] || undefined;
        const rawName = tds[6] || '';
        const clientName = (rawName && rawName !== '&nbsp;' && rawName.trim().length > 0) ? rawName.trim() : 'ליד מ-LeadIM';

        const rawPhone = tds[7] || '';
        const phoneClean = (rawPhone && rawPhone !== '&nbsp;' && rawPhone.trim().length > 0) ? rawPhone.trim() : (rowText.match(/0\d{8,9}/)?.[0] || undefined);
        const phone = phoneClean || undefined;

        const taxTdVal = tds[12] || '';
        const hasHighTax = taxTdVal.includes('כן') ||
                           taxTdVal.includes('מעל 1,000') ||
                           taxTdVal.includes('מעל 1000') ||
                           rowText.includes('משלם מעל 1,000') ||
                           rowText.includes('מעל 1000') ||
                           (rowText.includes('מס הכנסה') && (rowText.includes('כן') || rowText.includes('מעל 1,000') || rowText.includes('מעל 1000')));

        const incomeTdVal = tds[19] || tds[16] || '';
        const hasHighIncome = incomeTdVal.includes('מעלה 12') ||
                              incomeTdVal.includes('מעל 12') ||
                              incomeTdVal.includes('12,000') ||
                              incomeTdVal.includes('12000') ||
                              rowText.includes('מעלה 12,000') ||
                              rowText.includes('מעל 12,000') ||
                              rowText.includes('מעלה 12000') ||
                              rowText.includes('מעל 12000') ||
                              tds.some(td => (td.includes('מעלה 12') || td.includes('מעל 12') || td.includes('12,000') || td.includes('12000')) && (td.includes('ברוטו') || td.includes('הכנסה') || td.includes('ש"ח') || td.includes('ש״ח')));

        const isStarred = (hasHighTax || hasHighIncome) ? true : undefined;

        const newLead = {
          id: uuidv4(),
          clientName: clientName,
          phone: phone || undefined,
          source: 'LeadIM' as const,
          createdAt: createdAt,
          lastContacted: null,
          status: 'חדש',
          followUpDate: '',
          generalNotes: '',
          liveCallNotes: '',
          callCount: 0,
          urgency: 'בינונית' as const,
          campaign: campaign || undefined,
          leadimId: leadimId,
          salary: hasHighIncome ? (incomeTdVal || 'מעלה 12,000 ש"ח ברוטו') : undefined,
          isStarred: isStarred,
        };

        await saveLead(newLead as any);
        existingLeadimIds.add(leadimId);
        pageInsertedCount++;
        totalNewLeadsCount++;
      }

      // If Page 1 (or any page) had 0 new leads, we are completely caught up!
      if (pageInsertedCount === 0) {
        keepScanningPages = false;
        break;
      }

      // If new leads were found on this page, fetch next page to check if more leads accumulated!
      pageNum++;
      const pageParams = new URLSearchParams();
      pageParams.append('__EVENTTARGET', 'lm$contMain$gv');
      pageParams.append('__EVENTARGUMENT', `Page$${pageNum}`);
      pageParams.append('__VIEWSTATE', currentVs);
      pageParams.append('__VIEWSTATEGENERATOR', currentVsg);

      const pageRes = await fetch(`https://sys.lead.im/a/${accountId}/leads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Cookie': allCookies,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
        body: pageParams.toString(),
      });

      currentHtml = await pageRes.text();
      currentVs = currentHtml.match(/id="__VIEWSTATE"\s+value="([^"]+)"/)?.[1] || currentVs;
      currentVsg = currentHtml.match(/id="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/)?.[1] || currentVsg;
    }

    return totalNewLeadsCount;
  } catch (err: any) {
    console.error('syncNewLeadsFromLeadim error:', err.message);
    return 0;
  }
}
