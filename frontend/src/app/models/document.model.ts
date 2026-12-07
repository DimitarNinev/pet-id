export type DocumentCategory =
  | 'PASSPORT'
  | 'LAB_RESULTS'
  | 'PRESCRIPTION'
  | 'INSURANCE'
  | 'CERTIFICATE'
  | 'OTHER';

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  PASSPORT: 'Паспорт',
  LAB_RESULTS: 'Изследвания',
  PRESCRIPTION: 'Рецепти и лечение',
  INSURANCE: 'Застраховка',
  CERTIFICATE: 'Сертификати',
  OTHER: 'Друго',
};

// Трябва да съвпадат с backend/src/documents/documents.constants.ts
export const MAX_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENTS_PER_ANIMAL = 30;
export const ALLOWED_DOCUMENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
];

export interface AnimalDocument {
  id: string;
  category: DocumentCategory;
  title: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  documentDate: string | null;
  createdAt: string;
}

export interface DocumentMetadata {
  title: string;
  category: DocumentCategory;
  /** YYYY-MM-DD; празно – без дата */
  documentDate?: string;
}

export interface UpdateDocumentPayload {
  title?: string;
  category?: DocumentCategory;
  /** null изчиства датата */
  documentDate?: string | null;
}