import {
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { API_BASE_URL } from '../config/api.config';

// Auth endpoint-и, които работят без access token.
const PUBLIC_AUTH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
];

function withToken(req: HttpRequest<unknown>, token: string) {
  return req.clone({
    setHeaders: {
      Authorization: `Bearer ${token}`,
    },
  });
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  // Добавяме токена само към заявките към нашия backend.
  if (!req.url.startsWith(`${API_BASE_URL}/`)) {
    return next(req);
  }

  if (PUBLIC_AUTH_PATHS.some((path) => req.url.endsWith(path))) {
    return next(req);
  }

  const auth = inject(AuthService);

  if (!auth.isLoggedIn()) {
    return next(req);
  }

  // Взима нов access token и изпраща заявката с него.
  // Ако refresh е отказан, сесията е изтекла – към входа.
  const sendWithFreshToken = () =>
    auth.refreshAccessToken().pipe(
      catchError((error: unknown) => {
        // Само 401 значи, че сесията е невалидна. 502/503/504 или липса на
        // връзка (напр. докато сървърът се събужда) не са причина за изход –
        // следващата заявка ще опита refresh отново.
        if (error instanceof HttpErrorResponse && error.status === 401) {
          auth.clearSession();
        }
        return throwError(() => error);
      }),
      switchMap((freshToken) => next(withToken(req, freshToken))),
    );

  const token = auth.getToken();

  // След отваряне на приложението паметта е празна – първо refresh.
  if (!token) {
    return sendWithFreshToken();
  }

  return next(withToken(req, token)).pipe(
    catchError((error: unknown) => {
      // Access token-ът е изтекъл – обновяваме и повтаряме веднъж.
      if (error instanceof HttpErrorResponse && error.status === 401) {
        return sendWithFreshToken();
      }
      return throwError(() => error);
    }),
  );
};