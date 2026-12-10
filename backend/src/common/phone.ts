/** E.164: "+" и 8–15 цифри, без водеща нула. Напр. +359888123456 */
export const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

export const PHONE_ERROR_MESSAGE =
  'Невалиден телефонен номер. Пример: 0888 123 456 или +359 888 123 456.';

/**
 * Свежда телефон до E.164 ("+359888123456").
 * - празен текст → null
 * - "0888 123 456", "+359 88 812 3456", "00359888123456" → "+359888123456"
 * - невалиден → връща въведеното непроменено, за да го отхвърли валидаторът
 */
export function normalizePhone(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Позволени са само цифри и обичайните разделители.
  if (!/^[\d\s+\-().\/]+$/.test(trimmed)) return trimmed;

  const compact = trimmed.replace(/[\s\-().\/]/g, '');

  // "+" може да е само веднъж и само в началото.
  if (compact.lastIndexOf('+') > 0) return trimmed;

  let international: string;

  if (compact.startsWith('+')) {
    international = compact.slice(1);
  } else if (compact.startsWith('00')) {
    international = compact.slice(2);
  } else if (compact.startsWith('0')) {
    // Местен български номер.
    international = `359${compact.slice(1)}`;
  } else if (compact.startsWith('359')) {
    international = compact;
  } else {
    return trimmed;
  }

  // Български номер: след 359 следват 8 или 9 цифри
  // (напр. 2 955 7547 за София, 88 812 3456 за мобилен).
  if (international.startsWith('359')) {
    const national = international.slice(3);
    if (!/^[1-9]\d{7,8}$/.test(national)) return trimmed;
  }

  const result = `+${international}`;
  return E164_PATTERN.test(result) ? result : trimmed;
}