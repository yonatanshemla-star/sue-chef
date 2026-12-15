import { NextRequest, NextResponse } from 'next/server';
import { getLeads } from '@/utils/storage';
import { loginToLeadim } from '@/utils/leadimClient';

export async function GET(req: NextRequest) {
  try {
    const leads = await getLeads();

    const session = await loginToLeadim();
    const { accountId, cookies: allCookies, viewstate, viewstategen } = session;

    // Filter untouched leads (0 calls, no status history)
    const untouchedLeads = leads.filter(l => {
      const hasCalls = Boolean(l.callCount && l.callCount > 0);
      const hasHistory = l.statusHistory && l.statusHistory.length > 0;
      return !hasCalls && !hasHistory;
    });

    console.log(`[RESTORE] Found ${untouchedLeads.length} untouched leads out of ${leads.length} total leads.`);

    let restoredCount = 0;
    const restoredNames: string[] = [];

    for (const lead of untouchedLeads) {
      let targetLeadimId = lead.leadimId;
      let searchQuery = '';
      if (!targetLeadimId) {
        if (lead.phone) searchQuery = lead.phone.replace(/\D/g, '').slice(-9);
        else if (lead.clientName) searchQuery = lead.clientName;
      }

      const searchUrl = searchQuery 
        ? `https://sys.lead.im/a/${accountId}/leads?s=${encodeURIComponent(searchQuery)}`
        : `https://sys.lead.im/a/${accountId}/leads`;

      const searchPageRes = await fetch(searchUrl, {
        headers: {
          'Cookie': allCookies,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
      });

      const searchHtml = await searchPageRes.text();
      const searchViewstate = searchHtml.match(/id="__VIEWSTATE"\s+value="([^"]+)"/)?.[1] || '';
      const searchViewstategen = searchHtml.match(/id="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/)?.[1] || '';

      if (!targetLeadimId) {
        const trRegex = /<tr[^>]*data-arg="(\d+)"[^>]*>([\s\S]*?)<\/tr>/gi;
        let trMatch;
        while ((trMatch = trRegex.exec(searchHtml)) !== null) {
          const rowLeadId = trMatch[1];
          const rowContent = trMatch[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

          let isMatch = false;
          if (lead.phone) {
            const cleanPhone = lead.phone.replace(/\D/g, '').slice(-7);
            if (cleanPhone.length >= 7 && rowContent.includes(cleanPhone)) {
              isMatch = true;
            }
          }

          if (isMatch) {
            targetLeadimId = rowLeadId;
            break;
          }
        }
      }

      if (!targetLeadimId) continue;

      console.log(`[RESTORE] Restoring lead in Lead.IM: "${lead.clientName}" (${targetLeadimId}) -> ID 1 ("חדש")...`);

      const updateParams = new URLSearchParams();
      updateParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
      updateParams.append('__EVENTARGUMENT', '');
      updateParams.append('__CMD', 'leads_chngstt');
      updateParams.append('__ARG', `1#${accountId}#${targetLeadimId}#1`); // 1 = חדש
      updateParams.append('__VIEWSTATE', searchViewstate);
      updateParams.append('__VIEWSTATEGENERATOR', searchViewstategen);
      updateParams.append('lm$mpi$scms_csm_txt', 'passed');

      const updateRes = await fetch(`https://sys.lead.im/a/${accountId}/leads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Cookie': allCookies,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
        body: updateParams.toString(),
      });

      if (updateRes.status === 200) {
        restoredCount++;
        restoredNames.push(lead.clientName || lead.phone || 'ללא שם');
      }
    }

    return NextResponse.json({
      success: true,
      totalUntouchedLeads: untouchedLeads.length,
      restoredCount,
      restoredNames,
      message: `שוחזרו בהצלחה ${restoredCount} לידים שלא חויגו/טופלו חזרה לסטטוס "חדש" ב-Lead.IM`,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
