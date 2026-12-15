import { NextResponse } from 'next/server';
import { getLeads, updateLead, deleteLead, Lead } from '@/utils/storage';
import { loginToLeadim, openAllLeads100PerPage } from '@/utils/leadimClient';

type LeadimAction =
  | { type: 'delete'; reason: string; sameStatusList: string[] }
  | { type: 'update'; targetStatus: string; allowedExisting?: string[] }
  | { type: 'ignore' };

const FOLLOW_UP_GROUP = [
  'לחזור אליו',
  'גילי צריך לדבר איתו',
  'בבדיקה עם גילי',
  'מחכה לחתימה',
  'אחר',
];

const SIGNED_STATUSES = ['חתם'];
const DISQUALIFIED_STATUSES = ['לא רלוונטי', 'נגמר', 'מספר שגוי'];
const FOLLOWUP_DELETE_STATUSES = ['במעקב', 'רלוונטי - לעקוב'];

function extractSelectedStatus(rowHtml: string, fallbackText?: string): { statusId: string; statusText: string } {
  const optionRegex = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
  let match: RegExpExecArray | null;
  while ((match = optionRegex.exec(rowHtml)) !== null) {
    const attrs = match[1];
    if (/\bselected\b/i.test(attrs)) {
      const valueMatch = attrs.match(/\bvalue=["']([^"']*)["']/i);
      const statusId = valueMatch ? valueMatch[1].trim() : '';
      const statusText = match[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      return { statusId, statusText };
    }
  }
  return { statusId: '', statusText: (fallbackText || '').trim() };
}

function classifyLeadimStatus(statusId: string, statusText: string): LeadimAction {
  const text = statusText.trim();

  // Explicit "רלוונטי" (without "לא" and without "במעקב") must NEVER be deleted
  if (text === 'רלוונטי') {
    return { type: 'ignore' };
  }

  // 1. Signed / Closed deal -> delete for admin ONLY if admin status is NOT already 'חתם'
  if (statusId === '223856' || text.includes('חתם') || text.includes('נסגרה עסקה')) {
    return {
      type: 'delete',
      reason: text || 'נסגרה עסקה',
      sameStatusList: SIGNED_STATUSES,
    };
  }

  // 2. Disqualified / Not relevant -> delete for admin ONLY if admin status is NOT already disqualified
  if (
    text.includes('לא רלוונטי') ||
    text.includes('נפסל') ||
    text.includes('נגמר') ||
    text.includes('בוטל') ||
    statusId === '223857'
  ) {
    return {
      type: 'delete',
      reason: text || 'נפסל - לא רלוונטי',
      sameStatusList: DISQUALIFIED_STATUSES,
    };
  }

  // 3. In follow-up ("במעקב") -> delete for admin ONLY if admin status is NOT already 'במעקב' / 'רלוונטי - לעקוב'
  if (text.includes('במעקב') || text.includes('לעקוב')) {
    return {
      type: 'delete',
      reason: text || 'במעקב',
      sameStatusList: FOLLOWUP_DELETE_STATUSES,
    };
  }

  // 4. Sync non-deleted statuses
  if (statusId === '223854' || text.includes('לא ענה')) {
    return { type: 'update', targetStatus: 'לא ענה' };
  }
  if (statusId === '335898' || text.includes('עו"ד') || text.includes('עורך דין') || text.includes('לחזור')) {
    return {
      type: 'update',
      targetStatus: 'לחזור אליו',
      allowedExisting: FOLLOW_UP_GROUP,
    };
  }

  return { type: 'ignore' };
}

export async function POST() {
  try {
    const session = await loginToLeadim();
    const { html: pageHtml } = await openAllLeads100PerPage(session);

    // Load DB leads currently visible in Admin CRM and index by leadimId and normalized 9-digit phone
    const dbLeads = await getLeads();
    const mainCrmLeads = dbLeads.filter(
      (l) =>
        l.source !== 'CSV Campaign' &&
        !l.id?.startsWith('cmp_') &&
        !l.id?.startsWith('manual_') &&
        l.createdRole !== 'lawyer' &&
        !l.lawyerOnly &&
        !l.deletedByAdmin
    );

    const byLeadimId = new Map<string, Lead>();
    const byPhone = new Map<string, Lead>();
    for (const lead of mainCrmLeads) {
      if (lead.leadimId) {
        byLeadimId.set(lead.leadimId, lead);
      }
      if (lead.phone) {
        const norm = lead.phone.replace(/\D/g, '').slice(-9);
        if (norm.length >= 7 && !byPhone.has(norm)) {
          byPhone.set(norm, lead);
        }
      }
    }

    const trRegex = /<tr[^>]*data-arg="(\d+)"[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch: RegExpExecArray | null;

    let scannedCount = 0;
    let deletedCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    const deletedNames: string[] = [];
    const updatedNames: string[] = [];

    while ((trMatch = trRegex.exec(pageHtml)) !== null) {
      scannedCount++;
      const leadimId = trMatch[1];
      const rowHtml = trMatch[2];

      const tds = Array.from(rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map((m) =>
        m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      );
      const rowText = rowHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

      const rawPhone = tds[7] || '';
      const phoneClean =
        rawPhone && rawPhone !== '&nbsp;' ? rawPhone.trim() : rowText.match(/0\d{8,9}/)?.[0] || '';
      const normPhone = phoneClean.replace(/\D/g, '').slice(-9);

      const dbLead = byLeadimId.get(leadimId) || (normPhone.length >= 7 ? byPhone.get(normPhone) : undefined);
      if (!dbLead) continue;

      const { statusId, statusText } = extractSelectedStatus(rowHtml, tds[3]);
      const action = classifyLeadimStatus(statusId, statusText);

      if (action.type === 'delete') {
        // Only delete if admin's local status is DIFFERENT from Lead.IM status
        if (action.sameStatusList.includes(dbLead.status)) {
          unchangedCount++;
          continue;
        }

        if (!dbLead.leadimId) {
          await updateLead({ ...dbLead, leadimId });
        }
        const ok = await deleteLead(dbLead.id, 'admin');
        if (ok) {
          deletedCount++;
          deletedNames.push(`${dbLead.clientName} (${action.reason})`);
          byLeadimId.delete(leadimId);
          if (normPhone) byPhone.delete(normPhone);
        }
      } else if (action.type === 'update') {
        const alreadyInGroup =
          dbLead.status === action.targetStatus ||
          (action.allowedExisting ? action.allowedExisting.includes(dbLead.status) : false);

        if (alreadyInGroup) {
          unchangedCount++;
          continue;
        }

        await updateLead({
          ...dbLead,
          leadimId: dbLead.leadimId || leadimId,
          status: action.targetStatus,
        });
        updatedCount++;
        updatedNames.push(`${dbLead.clientName} (${dbLead.status} -> ${action.targetStatus})`);
      } else {
        unchangedCount++;
      }
    }

    return NextResponse.json({
      success: true,
      scannedCount,
      deletedCount,
      updatedCount,
      unchangedCount,
      deletedNames,
      updatedNames,
    });
  } catch (error: any) {
    console.error('pull-statuses error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'שגיאה בסנכרון סטטוסים מ-Lead.IM' },
      { status: 500 }
    );
  }
}
