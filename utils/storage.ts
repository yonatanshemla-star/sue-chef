import { sql } from '@/utils/db';

export interface AITask {
  id: string;
  text: string;
  dueDate: string | null;
  type: 'call' | 'document' | 'followup' | 'general';
  completed: boolean;
  createdAt: string;
}

export interface Lead {
  id: string;
  clientName: string;
  phone?: string;
  email?: string;
  source: 'Twilio' | 'LeadIM' | 'Manual' | 'CSV Campaign';
  createdAt: string;
  lastContacted: string | null;
  status: string;
  followUpDate: string;
  generalNotes: string;
  liveCallNotes: string;
  recordingUrl?: string;
  transcription?: string;
  aiSummary?: string;
  sentiment?: 'חיובי' | 'ניטרלי' | 'שלילי';
  fullTranscription?: string;
  urgency: 'נמוכה' | 'בינונית' | 'גבוהה';
  isSigned?: boolean;
  signedAt?: string;
  wasRelevant?: boolean;
  disqualificationReason?: string;
  callCount?: number;
  statusHistory?: { from: string; to: string; timestamp: string }[];
  lawyerNotes?: string;
  caseStatus?: string;
  profit?: number;
  isPaid?: boolean;
  paidAt?: string;
  whatsappSentAt?: string;
  salary?: string;
  employmentStatus?: string;
  medicalStatus?: string;
  isStarred?: boolean;
  whatsappReplyAnalyzed?: boolean;
  campaign?: string;
  campaignTag?: string;
  campaignWhatsAppStatus?: 'pending' | 'queued' | 'sent' | 'failed';
  campaignWhatsAppQueue?: { messageTemplate: string; queuedAt: string };
  campaignEmailStatus?: 'pending' | 'sent' | 'failed' | 'no_email';
  campaignReplied?: boolean;
  campaignReplyChannel?: 'whatsapp' | 'email';
  campaignReplyText?: string;
  campaignRepliedAt?: string;
  leadimId?: string;
  aiTasks?: AITask[];
  lawyerStatus?: string;
  lawyerGeneralNotes?: string;
  lawyerLiveCallNotes?: string;
  lawyerFollowUpDate?: string;
  lawyerCallCount?: number;
  lawyerLastContacted?: string | null;
  lawyerDisqualificationReason?: string;
  assignedToLawyer?: boolean;
  createdRole?: 'admin' | 'lawyer';
  lawyerOnly?: boolean;
  adminOnly?: boolean;
  deletedByAdmin?: boolean;
  deletedByLawyer?: boolean;
}

let dbInitPromise: Promise<void> | null = null;

export async function initDB() {
  if (dbInitPromise) {
    return dbInitPromise;
  }
  dbInitPromise = (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS leads (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS debug_voice_logs (
        id SERIAL PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS deleted_leads (
        id TEXT PRIMARY KEY,
        leadim_id TEXT,
        phone TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS excluded_leadim_leads (
        leadim_id TEXT PRIMARY KEY,
        campaign TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_leads_created_at
      ON leads (created_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_leads_leadim_id
      ON leads ((data->>'leadimId'))
      WHERE data->>'leadimId' IS NOT NULL
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_debug_voice_logs_created_at
      ON debug_voice_logs (created_at DESC)
    `;
  })().catch((err) => {
    dbInitPromise = null;
    throw err;
  });
  return dbInitPromise;
}

export interface CampaignSettings {
  excludedCampaigns: string[];
  customCampaigns: string[];
  campaignAllowedFrom?: Record<string, string>;
}

export function parseLeadTimestamp(createdAt: string | undefined | null): number {
  if (!createdAt) return 0;
  const ddmmyyyy = createdAt.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{1,2}))?/);
  if (ddmmyyyy) {
    const day = parseInt(ddmmyyyy[1], 10);
    const month = parseInt(ddmmyyyy[2], 10) - 1;
    const year = parseInt(ddmmyyyy[3], 10);
    const hours = ddmmyyyy[4] ? parseInt(ddmmyyyy[4], 10) : 0;
    const minutes = ddmmyyyy[5] ? parseInt(ddmmyyyy[5], 10) : 0;
    return new Date(Date.UTC(year, month, day, hours, minutes)).getTime();
  }
  const t = new Date(createdAt).getTime();
  return isNaN(t) ? 0 : t;
}

export function getCampaignAllowedCutoff(campaignName: string | undefined | null, allowedFromMap?: Record<string, string>): number | null {
  if (!campaignName || !allowedFromMap || Object.keys(allowedFromMap).length === 0) return null;
  const target = campaignName.trim().toLowerCase();
  if (!target) return null;

  for (const [key, cutoffIso] of Object.entries(allowedFromMap)) {
    const k = key.trim().toLowerCase();
    if (k && (target === k || target.includes(k) || k.includes(target))) {
      const t = new Date(cutoffIso).getTime();
      if (!isNaN(t)) return t;
    }
  }
  return null;
}

export async function getCampaignSettings(): Promise<CampaignSettings> {
  try {
    await initDB();
    const { rows } = await sql`SELECT value FROM system_settings WHERE key = 'campaign_settings'`;
    if (rows && rows.length > 0 && rows[0].value) {
      const val = rows[0].value as any;
      return {
        excludedCampaigns: Array.isArray(val.excludedCampaigns) ? val.excludedCampaigns : [],
        customCampaigns: Array.isArray(val.customCampaigns) ? val.customCampaigns : [],
        campaignAllowedFrom: val.campaignAllowedFrom && typeof val.campaignAllowedFrom === 'object' ? val.campaignAllowedFrom : {},
      };
    }
  } catch (e) {
    console.error('getCampaignSettings error:', e);
  }
  return { excludedCampaigns: [], customCampaigns: [], campaignAllowedFrom: {} };
}

export async function getLawyerCampaignSettings(): Promise<CampaignSettings> {
  try {
    await initDB();
    const { rows } = await sql`SELECT value FROM system_settings WHERE key = 'campaign_settings_lawyer'`;
    if (rows && rows.length > 0 && rows[0].value) {
      const val = rows[0].value as any;
      return {
        excludedCampaigns: Array.isArray(val.excludedCampaigns) ? val.excludedCampaigns : [],
        customCampaigns: Array.isArray(val.customCampaigns) ? val.customCampaigns : [],
        campaignAllowedFrom: val.campaignAllowedFrom && typeof val.campaignAllowedFrom === 'object' ? val.campaignAllowedFrom : {},
      };
    }
  } catch (e) {
    console.error('getLawyerCampaignSettings error:', e);
  }
  return { excludedCampaigns: [], customCampaigns: [], campaignAllowedFrom: {} };
}

export async function saveLawyerCampaignSettings(settings: Partial<CampaignSettings>): Promise<CampaignSettings> {
  await initDB();
  const current = await getLawyerCampaignSettings();
  const newExcluded = settings.excludedCampaigns !== undefined ? settings.excludedCampaigns : current.excludedCampaigns;
  const newCustom = settings.customCampaigns !== undefined ? settings.customCampaigns : current.customCampaigns;

  const currentExcludedLower = new Set((current.excludedCampaigns || []).map(c => c.trim().toLowerCase()));
  const newExcludedLower = new Set(newExcluded.map(c => c.trim().toLowerCase()));
  const updatedAllowedFrom: Record<string, string> = { ...(current.campaignAllowedFrom || {}) };

  // If a campaign was previously excluded and is now NOT excluded (unblocked):
  for (const prev of current.excludedCampaigns || []) {
    const prevKey = prev.trim().toLowerCase();
    if (!newExcludedLower.has(prevKey)) {
      updatedAllowedFrom[prevKey] = new Date().toISOString();
    }
  }

  // If a campaign is newly added to excluded (re-blocked):
  for (const curr of newExcluded) {
    const currKey = curr.trim().toLowerCase();
    if (!currentExcludedLower.has(currKey)) {
      delete updatedAllowedFrom[currKey];
    }
  }

  if (settings.campaignAllowedFrom) {
    Object.assign(updatedAllowedFrom, settings.campaignAllowedFrom);
  }

  const updated: CampaignSettings = {
    excludedCampaigns: newExcluded,
    customCampaigns: newCustom,
    campaignAllowedFrom: updatedAllowedFrom,
  };
  await sql`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES ('campaign_settings_lawyer', ${JSON.stringify(updated)}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(updated)}, updated_at = NOW()
  `;
  return updated;
}

export async function saveCampaignSettings(settings: Partial<CampaignSettings>): Promise<CampaignSettings> {
  await initDB();
  const current = await getCampaignSettings();
  const newExcluded = settings.excludedCampaigns !== undefined ? settings.excludedCampaigns : current.excludedCampaigns;
  const newCustom = settings.customCampaigns !== undefined ? settings.customCampaigns : current.customCampaigns;

  const currentExcludedLower = new Set((current.excludedCampaigns || []).map(c => c.trim().toLowerCase()));
  const newExcludedLower = new Set(newExcluded.map(c => c.trim().toLowerCase()));
  const updatedAllowedFrom: Record<string, string> = { ...(current.campaignAllowedFrom || {}) };

  // If a campaign was previously excluded and is now NOT excluded (unblocked):
  for (const prev of current.excludedCampaigns || []) {
    const prevKey = prev.trim().toLowerCase();
    if (!newExcludedLower.has(prevKey)) {
      updatedAllowedFrom[prevKey] = new Date().toISOString();
    }
  }

  // If a campaign is newly added to excluded (re-blocked):
  for (const curr of newExcluded) {
    const currKey = curr.trim().toLowerCase();
    if (!currentExcludedLower.has(currKey)) {
      delete updatedAllowedFrom[currKey];
    }
  }

  if (settings.campaignAllowedFrom) {
    Object.assign(updatedAllowedFrom, settings.campaignAllowedFrom);
  }

  const updated: CampaignSettings = {
    excludedCampaigns: newExcluded,
    customCampaigns: newCustom,
    campaignAllowedFrom: updatedAllowedFrom,
  };
  await sql`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES ('campaign_settings', ${JSON.stringify(updated)}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(updated)}, updated_at = NOW()
  `;
  return updated;
}

export function isCampaignExcluded(campaignName: string | undefined | null, excludedList: string[]): boolean {
  if (!campaignName || !excludedList || excludedList.length === 0) return false;
  const target = campaignName.trim().toLowerCase();
  if (!target) return false;
  return excludedList.some(item => {
    const ex = item.trim().toLowerCase();
    if (!ex) return false;
    return target === ex || target.includes(ex);
  });
}

export async function recordExcludedLeadimId(leadimId: string, campaign?: string): Promise<void> {
  try {
    await initDB();
    await sql`
      INSERT INTO excluded_leadim_leads (leadim_id, campaign)
      VALUES (${leadimId}, ${campaign || null})
      ON CONFLICT (leadim_id) DO NOTHING
    `;
  } catch (e) {
    console.error('recordExcludedLeadimId error:', e);
  }
}

export async function getExcludedLeadimIds(): Promise<Set<string>> {
  try {
    await initDB();
    const { rows } = await sql`SELECT leadim_id FROM excluded_leadim_leads`;
    return new Set(rows.map(r => r.leadim_id).filter(Boolean));
  } catch (e) {
    console.error('getExcludedLeadimIds error:', e);
    return new Set();
  }
}

export async function getAllUniqueCampaigns(): Promise<{ campaign: string; count: number }[]> {
  try {
    await initDB();
    const { rows } = await sql`
      SELECT data->>'campaign' as campaign, count(*) as count
      FROM leads
      WHERE data->>'campaign' IS NOT NULL AND data->>'campaign' != ''
      GROUP BY 1
      ORDER BY 2 DESC
    `;
    return rows.map(r => ({ campaign: r.campaign, count: parseInt(r.count, 10) || 0 }));
  } catch (e) {
    console.error('getAllUniqueCampaigns error:', e);
    return [];
  }
}

export async function getActiveCrmLeads(role: 'admin' | 'lawyer'): Promise<Lead[]> {
  try {
    await initDB();
    if (role === 'admin') {
      const { rows } = await sql`
        SELECT data FROM leads l
        WHERE l.id NOT LIKE 'cmp_%'
          AND l.id NOT LIKE 'manual_%'
          AND COALESCE(l.data->>'source', '') != 'CSV Campaign'
          AND COALESCE(l.data->>'campaignTag', '') != 'קמפיין פולואפ 2026'
          AND COALESCE(l.data->>'createdRole', '') != 'lawyer'
          AND COALESCE((l.data->>'lawyerOnly')::boolean, false) = false
          AND COALESCE((l.data->>'deletedByAdmin')::boolean, false) = false
          AND NOT EXISTS (
            SELECT 1 FROM deleted_leads dl
            WHERE dl.leadim_id IS NOT NULL
              AND dl.leadim_id = l.data->>'leadimId'
          )
        ORDER BY l.created_at DESC
      `;
      return rows.map(r => r.data as Lead);
    }

    const { rows } = await sql`
      SELECT data FROM leads l
      WHERE l.id NOT LIKE 'cmp_%'
        AND COALESCE(l.data->>'source', '') != 'CSV Campaign'
        AND COALESCE((l.data->>'deletedByLawyer')::boolean, false) = false
        AND COALESCE((l.data->>'adminOnly')::boolean, false) = false
        AND COALESCE(l.data->>'createdRole', '') != 'admin'
        AND NOT EXISTS (
          SELECT 1 FROM deleted_leads dl
          WHERE dl.leadim_id IS NOT NULL
            AND dl.leadim_id = l.data->>'leadimId'
        )
      ORDER BY l.created_at DESC
    `;
    return rows.map(r => r.data as Lead);
  } catch (error) {
    console.error(`DB getActiveCrmLeads(${role}) error:`, error);
    throw error;
  }
}

export async function getLeads(): Promise<Lead[]> {
  try {
    await initDB();
    const { rows: deletedRows } = await sql`SELECT leadim_id FROM deleted_leads`;
    const deletedLeadimIds = new Set(deletedRows.map(r => r.leadim_id).filter(Boolean));

    const { rows } = await sql`SELECT id, data FROM leads ORDER BY created_at DESC`;
    const activeLeads: Lead[] = [];

    for (const r of rows) {
      const l = r.data as Lead;
      const isTombstoned = l.leadimId ? deletedLeadimIds.has(l.leadimId) : false;

      if (isTombstoned) {
        // Automatically purge from PostgreSQL leads table
        await sql`DELETE FROM leads WHERE id = ${l.id}`;
      } else {
        activeLeads.push(l);
      }
    }

    return activeLeads;
  } catch (error) {
    console.error('DB getLeads error:', error);
    throw error;
  }
}

export async function saveLead(lead: Lead): Promise<void> {
  await initDB();
  // Don't save if specific leadimId is tombstoned as deleted
  const deleted = await getDeletedLeadimIdentifiers();
  if (lead.leadimId && deleted.leadimIds.has(lead.leadimId)) {
    return;
  }

  // Prevent duplicate inserts for the same leadimId across concurrent requests
  if (lead.leadimId) {
    const { rows: existing } = await sql`
      SELECT id FROM leads WHERE data->>'leadimId' = ${lead.leadimId} LIMIT 1
    `;
    if (existing && existing.length > 0 && existing[0].id !== lead.id) {
      return;
    }
  }

  await sql`
    INSERT INTO leads (id, data, created_at) 
    VALUES (${lead.id}, ${JSON.stringify(lead)}, ${lead.createdAt})
    ON CONFLICT (id) DO UPDATE SET data = ${JSON.stringify(lead)}
  `;
}

export async function updateLead(updatedLead: Lead): Promise<void> {
  await initDB();
  await sql`
    UPDATE leads SET data = ${JSON.stringify(updatedLead)} WHERE id = ${updatedLead.id}
  `;
}

export async function deleteLead(id: string, role: 'admin' | 'lawyer' = 'admin'): Promise<boolean> {
  await initDB();
  const { rows } = await sql`SELECT data FROM leads WHERE id = ${id}`;
  if (!rows || rows.length === 0) {
    return false;
  }

  const lead = rows[0].data as Lead;

  // CSV campaign leads or isolated manual leads can be safely deleted physically
  const isIsolatedAdminLead = id.startsWith('cmp_') || (lead.source === 'Manual' && !lead.assignedToLawyer && !lead.lawyerOnly);
  const isIsolatedLawyerLead = lead.lawyerOnly || (id.startsWith('manual_') && !lead.adminOnly);

  if (role === 'admin') {
    if (isIsolatedAdminLead) {
      const result = await sql`DELETE FROM leads WHERE id = ${id}`;
      return (result.rowCount ?? 0) > 0;
    }
    // Soft-delete only for admin so Gili's dashboard is NEVER affected
    lead.deletedByAdmin = true;
    await sql`UPDATE leads SET data = ${JSON.stringify(lead)} WHERE id = ${id}`;
    return true;
  } else {
    if (isIsolatedLawyerLead) {
      const result = await sql`DELETE FROM leads WHERE id = ${id}`;
      return (result.rowCount ?? 0) > 0;
    }
    // Soft-delete only for lawyer so admin's dashboard is NEVER affected
    lead.deletedByLawyer = true;
    await sql`UPDATE leads SET data = ${JSON.stringify(lead)} WHERE id = ${id}`;
    return true;
  }
}

export async function getDeletedLeadimIdentifiers(): Promise<{ leadimIds: Set<string>; phones: Set<string> }> {
  try {
    await initDB();
    const { rows } = await sql`SELECT leadim_id, phone FROM deleted_leads`;
    const leadimIds = new Set<string>();
    const phones = new Set<string>();
    for (const r of rows) {
      if (r.leadim_id) leadimIds.add(r.leadim_id);
      if (r.phone) phones.add(r.phone);
    }
    return { leadimIds, phones };
  } catch (e) {
    console.error('getDeletedLeadimIdentifiers error:', e);
    return { leadimIds: new Set(), phones: new Set() };
  }
}

export interface CachedIncomingCall {
  from: string;
  timestamp: string;
  receivedAt: number;
}

const globalForVoice = globalThis as typeof globalThis & {
  __sueChefLastIncomingCall?: CachedIncomingCall | null;
};

export function getMemoryIncomingCall(): CachedIncomingCall | null {
  const cached = globalForVoice.__sueChefLastIncomingCall;
  if (!cached) return null;
  if (Date.now() - cached.receivedAt > 35000) {
    globalForVoice.__sueChefLastIncomingCall = null;
    return null;
  }
  return cached;
}

let lastVoiceLogPruneAt = 0;
const VOICE_LOG_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export async function logVoiceRequest(data: any): Promise<void> {
  try {
    const rawFrom = (data?.From || data?.from || '').toString();
    if (rawFrom && !rawFrom.startsWith('client:') && !rawFrom.startsWith('sip:')) {
      let displayPhone = rawFrom;
      if (displayPhone.startsWith('+972')) displayPhone = '0' + displayPhone.slice(4);
      else if (displayPhone.startsWith('972')) displayPhone = '0' + displayPhone.slice(3);
      globalForVoice.__sueChefLastIncomingCall = {
        from: displayPhone,
        timestamp: new Date().toISOString(),
        receivedAt: Date.now(),
      };
    }

    await initDB();
    await sql`INSERT INTO debug_voice_logs (data) VALUES (${JSON.stringify(data)})`;

    // Prune debug voice logs older than 30 days at most once per day
    if (Date.now() - lastVoiceLogPruneAt > VOICE_LOG_PRUNE_INTERVAL_MS) {
      lastVoiceLogPruneAt = Date.now();
      sql`DELETE FROM debug_voice_logs WHERE created_at < NOW() - INTERVAL '30 days'`.catch(
        (err) => console.error('Prune voice logs error:', err)
      );
    }
  } catch (e) {
    console.error('Log voice error:', e);
  }
}

export async function getVoiceLogs(): Promise<any[]> {
  try {
    await initDB();
    const { rows } = await sql`SELECT * FROM debug_voice_logs ORDER BY created_at DESC LIMIT 100`;
    return rows;
  } catch (e) {
    console.error('Get voice logs error:', e);
    return [];
  }
}
