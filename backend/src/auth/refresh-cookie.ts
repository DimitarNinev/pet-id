import type { CookieOptions, Request, Response } from 'express';
import type { IssuedRefreshToken } from './refresh-tokens.service.js';

const REFRESH_COOKIE_NAME = 'pet_id_refresh';

const BASE_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true, // JavaScript не може да го прочете
  secure: true, // само през HTTPS (localhost се приема за сигурен)
  sameSite: 'strict', // друг сайт не може да го изпрати
  path: '/api/v1/auth', // праща се само към auth endpoint-ите
};

export function setRefreshCookie(
  response: Response,
  refresh: IssuedRefreshToken,
): void {
  response.cookie(REFRESH_COOKIE_NAME, refresh.token, {
    ...BASE_COOKIE_OPTIONS,
    // Без maxAge cookie-то изчезва при затваряне на браузъра.
    ...(refresh.rememberMe && {
      maxAge: refresh.expiresAt.getTime() - Date.now(),
    }),
  });
}

export function clearRefreshCookie(response: Response): void {
  response.clearCookie(REFRESH_COOKIE_NAME, BASE_COOKIE_OPTIONS);
}

export function readRefreshCookie(request: Request): string | null {
  const header = request.headers.cookie;
  if (!header) return null;

  for (const part of header.split(';')) {
    const [name, ...valueParts] = part.trim().split('=');

    if (name === REFRESH_COOKIE_NAME) {
      const value = valueParts.join('=');
      return value ? decodeURIComponent(value) : null;
    }
  }

  return null;
}