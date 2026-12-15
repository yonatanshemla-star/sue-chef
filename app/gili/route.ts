import { NextResponse } from 'next/server';
import { buildPublicUrl } from '@/utils/requestUrl';
import { AUTH_COOKIE_MAX_AGE, AUTH_COOKIE_NAME, signAuthRole } from '@/utils/authCookie';

export async function GET(request: Request) {
  const response = NextResponse.redirect(buildPublicUrl(request, '/lawyer'));
  const signedValue = await signAuthRole('lawyer');

  response.cookies.set({
    name: AUTH_COOKIE_NAME,
    value: signedValue,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: AUTH_COOKIE_MAX_AGE,
  });

  return response;
}
