import { NextResponse } from 'next/server';
import { buildPublicUrl } from '@/utils/requestUrl';

export async function GET(request: Request) {
  const response = NextResponse.redirect(buildPublicUrl(request, '/lawyer'));

  // Set the sue_chef_auth cookie to 'lawyer' for 30 days
  response.cookies.set({
    name: 'sue_chef_auth',
    value: 'lawyer',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30, // 30 days
  });

  return response;
}
