import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

// Трябва да съвпада с backend/src/common/phone.ts
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

/** Свежда телефон до E.164. Празно → null; невалиден → въведеното. */
export function normalizePhone(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (!/^[\d\s+\-().\/]+$/.test(trimmed)) return trimmed;

  const compact = trimmed.replace(/[\s\-().\/]/g, '');
  if (compact.lastIndexOf('+') > 0) return trimmed;

  let international: string;

  if (compact.startsWith('+')) {
    international = compact.slice(1);
  } else if (compact.startsWith('00')) {
    international = compact.slice(2);
  } else if (compact.startsWith('0')) {
    international = `359${compact.slice(1)}`;
  } else if (compact.startsWith('359')) {
    international = compact;
  } else {
    return trimmed;
  }

  if (international.startsWith('359')) {
    const national = international.slice(3);
    if (!/^[1-9]\d{7,8}$/.test(national)) return trimmed;
  }

  const result = `+${international}`;
  return E164_PATTERN.test(result) ? result : trimmed;
}

/** Празното е валидно – задължителността се проверява с Validators.required. */
export function isValidPhone(value: string): boolean {
  const normalized = normalizePhone(value);
  return normalized === null || E164_PATTERN.test(normalized);
}

/** Грешката е 'pattern', за да работят съществуващите съобщения във формите. */
export const phoneValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null =>
  isValidPhone(control.value ?? '') ? null : { pattern: true };

/**
 * "+359888615426" → "0888 615 426"
 * "+35929557547"  → "02 955 7547"
 * Други български → "0" + номера; чужди – както са записани.
 */
export function formatPhone(value: string | null | undefined): string {
  if (!value) return '';

  const match = /^\+359(\d+)$/.exec(value);
  if (!match) return value;

  const national = match[1];

  // Мобилен: 9 цифри, започва с 8 или 9.
  if (/^[89]\d{8}$/.test(national)) {
    return `0${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
  }

  // София: 2 + 7 цифри.
  if (/^2\d{7}$/.test(national)) {
    return `02 ${national.slice(1, 4)} ${national.slice(4)}`;
  }

  // Други градове – кодовете са с различна дължина, не ги разделяме.
  return `0${national}`;
}