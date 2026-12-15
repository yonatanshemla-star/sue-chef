import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { buildPublicUrl } from '@/utils/requestUrl';
import { AUTH_COOKIE_NAME, verifyAuthCookie } from '@/utils/authCookie';

function isProtectedPath(path: string) {
  const publicPaths = [
    '/login',
    '/logout',
    '/gili',
    '/yonatan',
    '/admin',
    '/api/auth/',
    // External webhooks only (no browser session)
    '/api/leadim/webhook',
    '/api/leads/webhook',
    '/api/webhook',
    '/api/voice',
    '/api/twilio/voice',
    '/api/twilio/voicemail',
    '/api/twilio/call/bridge',
    '/api/backup/auto',
    '/api/backup/oauth-setup',
    '/api/backup/oauth-callback',
    '/ringback.mp3',
    '/qr.png'
  ];
  
  if (path.startsWith('/_next/') || path.includes('favicon.ico') || path.endsWith('.mp3') || path.endsWith('.png') || path.endsWith('.svg')) {
    return false;
  }

  if (publicPaths.some(p => path.startsWith(p))) {
    return false;
  }

  return true;
}

export async function middleware(request: NextRequest) {
  const authCookie = request.cookies.get(AUTH_COOKIE_NAME);
  const path = request.nextUrl.pathname;
  const role = await verifyAuthCookie(authCookie?.value);

  // If the path is protected and user is NOT authenticated
  if (isProtectedPath(path) && !role) {
    if (path.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const loginUrl = buildPublicUrl(request, '/login');
    return NextResponse.redirect(loginUrl);
  }

  // If user is already authenticated and visits the login page
  if (path === '/login' && role) {
    const keyParam = request.nextUrl.searchParams.get('key') || request.nextUrl.searchParams.get('pass');
    // Only redirect if no override key is specified in query string
    if (!keyParam) {
      if (role === 'lawyer') {
        return NextResponse.redirect(buildPublicUrl(request, '/lawyer'));
      }
      return NextResponse.redirect(buildPublicUrl(request, '/'));
    }
  }

  // Lawyer trying to access admin pages — redirect to /lawyer
  const isLawyerAllowed = 
    path.startsWith('/lawyer') ||
    path.startsWith('/api/lawyer') ||
    path.startsWith('/api/auth') ||
    path.startsWith('/api/twilio/token') ||
    path.startsWith('/api/twilio/balance') ||
    path.startsWith('/api/twilio/live-call') ||
    path.startsWith('/api/twilio/call/') ||
    path.startsWith('/api/leadim/sync-status') ||
    path.startsWith('/api/voice') ||
    path === '/login' ||
    path === '/logout' ||
    path === '/yonatan' ||
    path === '/admin' ||
    path === '/gili';

  if (role === 'lawyer' && !isLawyerAllowed) {
    if (path.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }
    return NextResponse.redirect(buildPublicUrl(request, '/lawyer'));
  }

  // Admin trying to access /lawyer page — allow (admin can see everything)
  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
