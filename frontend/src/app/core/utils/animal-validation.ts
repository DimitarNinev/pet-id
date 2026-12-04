// Трябва да съвпадат с правилата на сървъра (backend/src/animals/dto).
export const MICROCHIP_PATTERN = /^\d{15}$/;
export const MAX_ANIMAL_AGE_YEARS = 40;

/** "981 020 001 234 567" → "981020001234567" */
export function normalizeMicrochip(value: string): string {
  return value.replace(/\s+/g, '');
}

/** Най-ранната позволена дата на раждане във формат YYYY-MM-DD. */
export function getMinBirthDate(): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() - MAX_ANIMAL_AGE_YEARS);

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

/** Връща текст на грешката или null, ако всичко е наред. */
export function validateAnimalForm(value: {
  name: string;
  breed: string;
  microchipId: string;
  notes: string;
}): string | null {
  if (!value.name.trim()) {
    return 'Името е задължително.';
  }

  if (value.name.trim().length > 100) {
    return 'Името може да е до 100 символа.';
  }

  if (value.breed.trim().length > 100) {
    return 'Породата може да е до 100 символа.';
  }

  if (value.notes.trim().length > 2000) {
    return 'Бележките може да са до 2000 символа.';
  }

  const microchip = normalizeMicrochip(value.microchipId);

  if (microchip && !MICROCHIP_PATTERN.test(microchip)) {
    return 'Номерът на микрочипа трябва да е точно 15 цифри.';
  }

  return null;
}