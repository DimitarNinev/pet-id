import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, finalize, map, shareReplay, tap } from 'rxjs';

import {
  AuthResponse,
  LoginRequest,
  RegisterRequest,
  AuthUser,
  UpdateProfileRequest,
  ChangePasswordRequest,
} from '../../models/auth.model';
import { API_BASE_URL } from '../config/api.config';

type StorageKind = 'local' | 'session';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly apiUrl = `${API_BASE_URL}/auth`;

  /**
   * Само роля и одобрение – за guard-овете при стартиране. Не е тайна.
   * С "Запомни ме" е в localStorage, без – в sessionStorage.
   */
  private readonly userKey = 'pet-id-user';
  /** Ключове от предишни версии – чистим ги. */
  private readonly legacyKeys = ['pet-id-access-token', 'user-role'];

  /** Access token-ът живее само в паметта, никога в storage. */
  private accessToken: string | null = null;
  /** Текущата refresh заявка – едновременните 401 я споделят. */
  private refreshInFlight: Observable<string> | null = null;

  readonly currentUser = signal<AuthUser | null>(this.readStoredUser());
  readonly currentRole = computed(() => this.currentUser()?.role ?? null);

  constructor() {
    for (const key of this.legacyKeys) {
      this.removeStorage('local', key);
    }
  }

  /**
   * Вход в съществуващ профил.
   */
  login(data: LoginRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.apiUrl}/login`, data)
      .pipe(tap((response) => this.saveSession(response, data.rememberMe ?? true)));
  }

  /**
   * Регистрация на нов потребител.
   */
  register(data: RegisterRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.apiUrl}/register`, data)
      .pipe(tap((response) => this.saveSession(response, true)));
  }

  /**
   * Връща access token-а от паметта. След отваряне на приложението е null,
   * докато interceptor-ът не извика refresh.
   */
  getToken(): string | null {
    return this.accessToken;
  }

  /**
   * Има ли потребител според последния вход.
   * Самата валидност на сесията се проверява от сървъра при refresh.
   */
  isLoggedIn(): boolean {
    return this.currentUser() !== null;
  }

  hasRole(role: AuthUser['role']): boolean {
    return this.currentRole() === role;
  }

  isVetApproved(): boolean {
    const user = this.currentUser();
    return user?.role === 'VET' && user.vetApproved;
  }

  /**
   * Взима нов access token чрез refresh cookie-то.
   * Ако вече има заявка в ход, връща нея, вместо да прави втора.
   */
  refreshAccessToken(): Observable<string> {
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.http
        .post<AuthResponse>(`${this.apiUrl}/refresh`, {})
        .pipe(
          tap((response) => this.saveSession(response)),
          map((response) => response.accessToken),
          finalize(() => {
            this.refreshInFlight = null;
          }),
          shareReplay({ bufferSize: 1, refCount: false }),
        );
    }

    return this.refreshInFlight;
  }

  /**
   * Изход: сървърът отменя refresh токена и чисти cookie-то.
   */
  logout(): void {
    // Не чакаме отговора – локално излизаме веднага.
    this.http.post(`${this.apiUrl}/logout`, {}).subscribe({ error: () => undefined });
    this.clearSession();
  }

  /**
   * Само локално изчистване – когато сървърът вече е отказал сесията.
   */
  clearSession(): void {
    this.accessToken = null;
    this.removeStorage('local', this.userKey);
    this.removeStorage('session', this.userKey);
    this.currentUser.set(null);
    void this.router.navigate(['/login']);
  }

  /**
   * rememberMe се подава само при вход и регистрация.
   * При refresh запазваме мястото, където вече е записан потребителят.
   */
  private saveSession(response: AuthResponse, rememberMe?: boolean): void {
    this.accessToken = response.accessToken;
    this.saveUser(response.user, rememberMe);
  }

  private saveUser(user: AuthUser, rememberMe?: boolean): void {
    const persistent =
      rememberMe ?? this.readStorage('session', this.userKey) === null;
    const target: StorageKind = persistent ? 'local' : 'session';
    const other: StorageKind = persistent ? 'session' : 'local';

    this.writeStorage(
      target,
      this.userKey,
      JSON.stringify({ role: user.role, vetApproved: user.vetApproved }),
    );
    this.removeStorage(other, this.userKey);
    this.currentUser.set(user);
  }

  private readStoredUser(): AuthUser | null {
    const raw =
      this.readStorage('session', this.userKey) ??
      this.readStorage('local', this.userKey);

    if (!raw) return null;

    try {
      const user: unknown = JSON.parse(raw);
      if (
        typeof user === 'object' && user !== null &&
        'role' in user && (user.role === 'OWNER' || user.role === 'VET' || user.role === 'ADMIN') &&
        'vetApproved' in user && typeof user.vetApproved === 'boolean'
      ) {
        return {
          id: '',
          email: '',
          firstName: '',
          lastName: '',
          phone: null,
          role: user.role,
          vetApproved: user.vetApproved,
          clinicName: null,
          clinicAddress: null,
          city: null,
        };
      }
    } catch {
      // Повреден запис – чистим го по-долу.
    }

    this.removeStorage('local', this.userKey);
    this.removeStorage('session', this.userKey);
    return null;
  }

  private getStorage(kind: StorageKind): Storage | null {
    try {
      if (typeof window === 'undefined') return null;
      return kind === 'local' ? window.localStorage : window.sessionStorage;
    } catch {
      return null;
    }
  }

  private readStorage(kind: StorageKind, key: string): string | null {
    try {
      return this.getStorage(kind)?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  private writeStorage(kind: StorageKind, key: string, value: string): void {
    try {
      this.getStorage(kind)?.setItem(key, value);
    } catch {
      // Сесията остава в паметта, ако storage не е достъпен.
    }
  }

  private removeStorage(kind: StorageKind, key: string): void {
    try {
      this.getStorage(kind)?.removeItem(key);
    } catch {
      // Игнорираме недостъпен storage.
    }
  }

  getCurrentUser(): Observable<AuthUser> {
    return this.http.get<AuthUser>(`${this.apiUrl}/me`).pipe(tap((user) => this.saveUser(user)));
  }

  updateProfile(data: UpdateProfileRequest): Observable<AuthUser> {
    return this.http
      .patch<AuthUser>(`${this.apiUrl}/profile`, data)
      .pipe(tap((user) => this.saveUser(user)));
  }

  changePassword(data: ChangePasswordRequest): Observable<AuthResponse> {
    return this.http
      .patch<AuthResponse>(`${this.apiUrl}/change-password`, data)
      .pipe(tap((response) => this.saveSession(response)));
  }

  forgotPassword(email: string): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(
      `${this.apiUrl}/forgot-password`,
      { email },
    );
  }

  resetPassword(data: {
    token: string;
    password: string;
  }): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(
      `${this.apiUrl}/reset-password`,
      data,
    );
  }
}