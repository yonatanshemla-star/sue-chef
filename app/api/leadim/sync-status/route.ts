import { NextResponse } from 'next/server';
import { getLeads, updateLead } from '@/utils/storage';
import { loginToLeadim, fetchLeadimLeadsPage, postLeadimLeads } from '@/utils/leadimClient';
import fs from 'fs';

const logFile = 'webhook.log';
function logSync(msg: string) {
  const timestamp = new Date().toISOString();
  const logLine = `[${timestamp}] [SYNC_STATUS] ${msg}`;
  console.log(logLine);
  try {
    fs.appendFileSync(logFile, `${logLine}\n`, 'utf8');
  } catch (e) {
    // Silently ignore filesystem write errors on read-only environments like Vercel
  }
}

// Map internal dashboard status strings to Lead.IM numeric status IDs
const STATUS_MAP: Record<string, string | null> = {
  'חדש': '1',
  'לא ענה': '223854',
  'לחזור אליו': '335898', // Assigned to lawyer
  'גילי צריך לדבר איתו': '335898',
  'בבדיקה עם גילי': '335898',
  'מחכה לחתימה': '335898',
  'אחר': '335898',
  'חתם': '223856',
  'רלוונטי - לעקוב': '245310',
  'במעקב': '245310',
  'ממתין לעדכון': null, // Do not change Lead.IM status when waiting for update
};

const DEFAULT_DISQUALIFIED_STATUS = '223857';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { leadId, phone, clientName, leadimId, status, disqualificationReason } = body;

    logSync(`Received sync-status request: leadId=${leadId}, phone=${phone}, name=${clientName}, leadimId=${leadimId}, status=${status}, reason=${disqualificationReason}`);

    // If status is 'ממתין לעדכון', skip sync
    if (status === 'ממתין לעדכון') {
      logSync(`Skipping Lead.IM status update for status '${status}'`);
      return NextResponse.json({ success: true, skipped: true, reason: 'Status is ממתין לעדכון' });
    }

    // Determine target Lead.IM numeric status ID
    let targetStatusId: string | null = null;
    if (status === 'נגמר' || status === 'לא רלוונטי' || status === 'מספר שגוי') {
      targetStatusId = DEFAULT_DISQUALIFIED_STATUS;
    } else {
      targetStatusId = STATUS_MAP[status] !== undefined ? STATUS_MAP[status] : null;
    }

    if (!targetStatusId) {
      logSync(`No matching Lead.IM status ID for status '${status}'. Skipping.`);
      return NextResponse.json({ success: true, skipped: true, reason: `No mapping for status: ${status}` });
    }

    // Lookup lead in PostgreSQL DB if leadId provided
    let targetDbLead: any = null;
    if (leadId) {
      const allLeads = await getLeads();
      targetDbLead = allLeads.find(l => l.id === leadId);
    }

    const effectiveLeadimId = leadimId || (targetDbLead ? targetDbLead.leadimId : undefined);
    const effectivePhone = phone || (targetDbLead ? targetDbLead.phone : undefined);
    const effectiveName = clientName || (targetDbLead ? targetDbLead.clientName : undefined);

    const session = await loginToLeadim();
    const { accountId } = session;
    const initialLeads = await fetchLeadimLeadsPage(session);
    const leadsVs = initialLeads.viewstate;
    const leadsVsg = initialLeads.viewstategen;

    let targetLeadimId = effectiveLeadimId;

    // Step 4: If leadimId is missing, perform 2-step search (clear date filter, then search by phone)
    if (!targetLeadimId) {
      logSync(`leadimId missing, executing 2-step search for phone="${effectivePhone}", name="${effectiveName}"`);

      // 4a. Clear date range filter to 01/01/2015 00:00
      const drangeParams = new URLSearchParams();
      drangeParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
      drangeParams.append('__EVENTARGUMENT', '');
      drangeParams.append('__CMD', 'lm_sidebar_contSidebar_sideMenu_dv_ct_dvFilters_fs_lblCRange_crange_change_drange');
      drangeParams.append('__ARG', '');
      drangeParams.append('__VIEWSTATE', leadsVs);
      drangeParams.append('__VIEWSTATEGENERATOR', leadsVsg);
      drangeParams.append('lm$mpi$scms_csm_txt', 'passed');
      drangeParams.append('lm$sidebar$contSidebar$sideMenu$dv$ct$dvFilters$fs$lblCRange$crange$dvWrap$dvMenu$clndrFrom$txtDate', '01/01/2015 00:00');
      drangeParams.append('lm$sidebar$contSidebar$sideMenu$dv$ct$dvFilters$fs$ddlFilterStatuses', '');

      const drangeRes = await postLeadimLeads(session, drangeParams, leadsVs, leadsVsg);

      // 4b. Perform phone search using drangeVs
      const searchParams = new URLSearchParams();
      searchParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
      searchParams.append('__EVENTARGUMENT', '');
      searchParams.append('__CMD', 'lm_sidebar_contSidebar_sideMenu_dv_ct_dvFilters_fs_sbox_lm_srch');
      searchParams.append('__ARG', 'vgsrch');
      searchParams.append('__VIEWSTATE', drangeRes.viewstate);
      searchParams.append('__VIEWSTATEGENERATOR', drangeRes.viewstategen);
      searchParams.append('lm$mpi$scms_csm_txt', 'passed');
      if (effectivePhone) {
        searchParams.append('lm$sidebar$contSidebar$sideMenu$dv$ct$dvFilters$fs$sbox$dvBox$txtSearchFor', effectivePhone.replace(/\D/g, '').slice(-9));
        searchParams.append('lm$sidebar$contSidebar$sideMenu$dv$ct$dvFilters$fs$sbox$dvBox$dvMenu$ddlSearchIn', '223860');
      }

      const searchRes = await postLeadimLeads(session, searchParams, drangeRes.viewstate, drangeRes.viewstategen);
      const searchHtml = searchRes.html;
      const trRegex = /<tr[^>]*data-arg="(\d+)"[^>]*>([\s\S]*?)<\/tr>/gi;
      let trMatch;
      while ((trMatch = trRegex.exec(searchHtml)) !== null) {
        const rowLeadId = trMatch[1];
        const rowContent = trMatch[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

        let isMatch = false;
        if (effectivePhone) {
          const cleanPhone = effectivePhone.replace(/\D/g, '').slice(-7);
          if (cleanPhone.length >= 7 && rowContent.includes(cleanPhone)) {
            isMatch = true;
          }
        }

        if (!isMatch && effectiveName && effectiveName.trim().length >= 2) {
          const nameParts = effectiveName.trim().split(/\s+/).filter((p: string) => p.length >= 2);
          if (rowContent.includes(effectiveName.trim()) || (nameParts.length > 0 && nameParts.every((p: string) => rowContent.includes(p)))) {
            isMatch = true;
          }
        }

        if (isMatch) {
          targetLeadimId = rowLeadId;
          logSync(`Successfully resolved targetLeadimId ${targetLeadimId} via 2-step search for phone="${effectivePhone}"`);
          break;
        }
      }
    }

    if (!targetLeadimId) {
      logSync(`STRICT SAFETY CHECK: Could not match exact lead in Lead.IM for phone="${effectivePhone}", clientName="${effectiveName}". Aborting sync.`);
      return NextResponse.json({ success: false, error: 'לא נמצאה התאמה מדויקת לליד ב-Lead.IM' }, { status: 404 });
    }

    // Auto-save resolved leadimId to PostgreSQL if missing
    if (leadId && targetDbLead && (!targetDbLead.leadimId || targetDbLead.leadimId !== targetLeadimId)) {
      const updatedLead = { ...targetDbLead, leadimId: targetLeadimId };
      await updateLead(updatedLead);
      logSync(`Auto-saved resolved leadimId ${targetLeadimId} to PostgreSQL for leadId ${leadId}`);
    }

    // Step 5: Post status change command to Lead.IM
    logSync(`Executing Lead.IM status change for leadimId ${targetLeadimId} to statusId ${targetStatusId}`);
    const changeStatusParams = new URLSearchParams();
    changeStatusParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
    changeStatusParams.append('__EVENTARGUMENT', '');
    changeStatusParams.append('__CMD', 'leads_chngstt');
    changeStatusParams.append('__ARG', `1#${accountId}#${targetLeadimId}#${targetStatusId}`);

    const changeRes = await postLeadimLeads(session, changeStatusParams);
    logSync(`Status change HTTP result: ${changeRes.status}`);
    return NextResponse.json({ success: true, leadimId: targetLeadimId, statusId: targetStatusId });
  } catch (error: any) {
    logSync(`Sync status error: ${error.message}`);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
