import { NextResponse } from 'next/server';
import { AUTH_COOKIE_MAX_AGE, AUTH_COOKIE_NAME, AuthRole, signAuthRole } from '@/utils/authCookie';

export async function POST(request: Request) {
  try {
    const { password } = await request.json();
    const adminPassword = (process.env.ADMIN_PASSWORD || '').trim().toUpperCase();
    const lawyerPassword = (process.env.LAWYER_PASSWORD || '').trim().toUpperCase();
    const inputPassword = (password || '').toString().trim().toUpperCase();

    if (!adminPassword) {
      return NextResponse.json(
        { success: false, error: 'הגדרות אימות חסרות בשרת' },
        { status: 500 }
      );
    }

    let role: AuthRole | null = null;

    if (inputPassword === adminPassword) {
      role = 'admin';
    } else if (lawyerPassword && inputPassword === lawyerPassword) {
      role = 'lawyer';
    }

    if (!role) {
      return NextResponse.json(
        { success: false, error: 'סיסמה שגויה' },
        { status: 401 }
      );
    }

    const signedValue = await signAuthRole(role);
    const response = NextResponse.json({ success: true, role });

    // Set HMAC-signed auth cookie (expires in 180 days)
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
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json(
      { success: false, error: 'שגיאה בהתחברות' },
      { status: 500 }
    );
  }
}
