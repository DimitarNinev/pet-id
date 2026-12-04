// Трябва да съвпадат с опциите във формите на фронтенда.
export const ANIMAL_SPECIES = ['Куче', 'Котка', 'Друго'] as const;
export const ANIMAL_SEXES = ['Не е посочен', 'Мъжки', 'Женски'] as const;

// ISO 11784/11785 – задължителният стандарт в ЕС: точно 15 цифри.
export const MICROCHIP_PATTERN = /^\d{15}$/;

export const MAX_ANIMAL_AGE_YEARS = 40;