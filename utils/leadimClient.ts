const LEADIM_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

export interface LeadimSession {
  cookies: string;
  accountId: string;
  viewstate: string;
  viewstategen: string;
}

export interface LeadimPageResult {
  status: number;
  html: string;
  viewstate: string;
  viewstategen: string;
}

export function getLeadimConfig() {
  const username = process.env.LEADIM_USERNAME;
  const password = process.env.LEADIM_PASSWORD;
  const accountId = process.env.LEADIM_ACCOUNT_ID;

  if (!username || !password || !accountId) {
    throw new Error('Missing LEADIM_USERNAME, LEADIM_PASSWORD, or LEADIM_ACCOUNT_ID environment variables');
  }

  return { username, password, accountId };
}

export function extractViewState(
  html: string,
  fallbackVs = '',
  fallbackVsg = ''
): { viewstate: string; viewstategen: string } {
  const viewstate = html.match(/id="__VIEWSTATE"\s+value="([^"]+)"/)?.[1] || fallbackVs;
  const viewstategen =
    html.match(/id="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/)?.[1] || fallbackVsg;
  return { viewstate, viewstategen };
}

export async function loginToLeadim(): Promise<LeadimSession> {
  const { username, password, accountId } = getLeadimConfig();

  const getRes = await fetch('https://sys.lead.im/account/login', {
    headers: { 'User-Agent': LEADIM_UA },
  });
  const initCookie = getRes.headers.get('set-cookie');
  const html = await getRes.text();
  const { viewstate, viewstategen } = extractViewState(html);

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
      Cookie: initCookie || '',
      'User-Agent': LEADIM_UA,
    },
    body: loginParams.toString(),
    redirect: 'manual',
  });

  const authCookie = loginRes.headers.get('set-cookie');
  const cookies = [initCookie, authCookie]
    .filter(Boolean)
    .map((c) => c!.split(';')[0])
    .join('; ');

  return { cookies, accountId, viewstate, viewstategen };
}

export async function fetchLeadimLeadsPage(session: LeadimSession): Promise<LeadimPageResult> {
  const res = await fetch(`https://sys.lead.im/a/${session.accountId}/leads`, {
    headers: {
      Cookie: session.cookies,
      'User-Agent': LEADIM_UA,
    },
  });
  const html = await res.text();
  const { viewstate, viewstategen } = extractViewState(
    html,
    session.viewstate,
    session.viewstategen
  );
  return { status: res.status, html, viewstate, viewstategen };
}

export async function postLeadimLeads(
  session: LeadimSession,
  params: URLSearchParams,
  fallbackVs = '',
  fallbackVsg = ''
): Promise<LeadimPageResult> {
  const res = await fetch(`https://sys.lead.im/a/${session.accountId}/leads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: session.cookies,
      'User-Agent': LEADIM_UA,
    },
    body: params.toString(),
  });
  const html = await res.text();
  const { viewstate, viewstategen } = extractViewState(html, fallbackVs, fallbackVsg);
  return { status: res.status, html, viewstate, viewstategen };
}

export async function openAllLeads100PerPage(session: LeadimSession): Promise<LeadimPageResult> {
  const initial = await fetchLeadimLeadsPage(session);

  const drangeParams = new URLSearchParams();
  drangeParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
  drangeParams.append('__EVENTARGUMENT', '');
  drangeParams.append(
    '__CMD',
    'lm_sidebar_contSidebar_sideMenu_dv_ct_dvFilters_fs_lblCRange_crange_change_drange'
  );
  drangeParams.append('__ARG', 'allleads');
  drangeParams.append('__VIEWSTATE', initial.viewstate);
  drangeParams.append('__VIEWSTATEGENERATOR', initial.viewstategen);
  drangeParams.append('lm$mpi$scms_csm_txt', 'passed');

  const drange = await postLeadimLeads(
    session,
    drangeParams,
    initial.viewstate,
    initial.viewstategen
  );

  const ippParams = new URLSearchParams();
  ippParams.append('__EVENTTARGET', 'lm$mpi$scms_csm');
  ippParams.append('__EVENTARGUMENT', '');
  ippParams.append('__CMD', 'lm_toolbar_contToolbar_pgrPager_cmd');
  ippParams.append('__ARG', 'ipp100');
  ippParams.append('__VIEWSTATE', drange.viewstate);
  ippParams.append('__VIEWSTATEGENERATOR', drange.viewstategen);
  ippParams.append('lm$mpi$scms_csm_txt', 'passed');

  return postLeadimLeads(session, ippParams, drange.viewstate, drange.viewstategen);
}
