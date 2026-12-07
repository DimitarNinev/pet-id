/**
 * Възраст и етап от живота на любимеца – изчислени от датата на раждане.
 * Границите и текстовете са тук, на едно място.
 */

export type LifeStageKey = 'YOUNG' | 'ADULT' | 'SENIOR';

export interface LifeStage {
  key: LifeStageKey;
  /** Напр. "Кученце", "Зряла", "Сеньор" */
  label: string;
  /** Напр. "до 1 г.", "1–6 г.", "7+ г." */
  range: string;
  hint: string;
}

interface SpeciesStages {
  /** От коя навършена година животното е "Сеньор". */
  seniorFrom: number;
  young: string;
  adult: string;
}

const STAGES_BY_SPECIES: Record<string, SpeciesStages> = {
  'Куче': { seniorFrom: 7, young: 'Кученце', adult: 'Зряло' },
  'Котка': { seniorFrom: 10, young: 'Коте', adult: 'Зряла' },
};

const STAGE_HINTS: Record<LifeStageKey, string> = {
  YOUNG:
    'През първата година се поставят основните ваксини. Следи напомнянията си.',
  ADULT:
    'Профилактичен преглед веднъж годишно и ваксини по график поддържат любимеца в добра форма.',
  SENIOR:
    'При по-възрастните животни се препоръчват по-чести профилактични прегледи. Попитай ветеринаря си колко често.',
};

interface AgeParts {
  totalMonths: number;
  totalDays: number;
}

const plural = (value: number, one: string, many: string): string =>
  `${value} ${value === 1 ? one : many}`;

/**
 * "2017-03-15T00:00:00.000Z" → местна дата 15.03.2017.
 * Вземаме само датата, за да не зависим от часовата зона.
 */
function parseBirthDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;

  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function getAgeParts(
  dateOfBirth: string | null | undefined,
  today: Date = new Date(),
): AgeParts | null {
  if (!dateOfBirth) return null;

  const birth = parseBirthDate(dateOfBirth);
  if (!birth) return null;

  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (birth > now) return null;

  // Навършени месеци: месецът се брои чак когато денят е дошъл.
  const totalMonths =
    (now.getFullYear() - birth.getFullYear()) * 12 +
    (now.getMonth() - birth.getMonth()) -
    (now.getDate() < birth.getDate() ? 1 : 0);

  const totalDays = Math.round(
    (now.getTime() - birth.getTime()) / (24 * 60 * 60 * 1000),
  );

  return { totalMonths, totalDays };
}

export function formatPetAge(
  dateOfBirth: string | null | undefined,
  detailed = false,
): string | null {
  const parts = getAgeParts(dateOfBirth);
  if (!parts) return null;

  const { totalMonths, totalDays } = parts;

  if (totalMonths < 1) {
    const weeks = Math.floor(totalDays / 7);

    return weeks < 1
      ? plural(totalDays, 'ден', 'дни')
      : plural(weeks, 'седмица', 'седмици');
  }

  if (totalMonths < 12) {
    return plural(totalMonths, 'месец', 'месеца');
  }

  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;

  // Между 1 и 2 години месеците винаги имат значение.
  if (years === 1) {
    return months > 0 ? `1 г. и ${months} м.` : '1 година';
  }

  if (detailed && months > 0) {
    return `${years} г. и ${months} м.`;
  }

  return `${years} години`;
}

/**
 * Етап от живота според вида и възрастта.
 * За "Друго" и без дата на раждане връща null.
 */
export function getLifeStage(
  species: string | null | undefined,
  dateOfBirth: string | null | undefined,
): LifeStage | null {
  const config = species ? STAGES_BY_SPECIES[species] : undefined;
  const parts = getAgeParts(dateOfBirth);

  if (!config || !parts) return null;

  const years = Math.floor(parts.totalMonths / 12);

  if (years < 1) {
    return {
      key: 'YOUNG',
      label: config.young,
      range: 'до 1 г.',
      hint: STAGE_HINTS.YOUNG,
    };
  }

  if (years >= config.seniorFrom) {
    return {
      key: 'SENIOR',
      label: 'Сеньор',
      range: `${config.seniorFrom}+ г.`,
      hint: STAGE_HINTS.SENIOR,
    };
  }

  return {
    key: 'ADULT',
    label: config.adult,
    range: `1–${config.seniorFrom - 1} г.`,
    hint: STAGE_HINTS.ADULT,
  };
}