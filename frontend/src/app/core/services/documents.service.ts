import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { API_BASE_URL } from '../config/api.config';
import {
  AnimalDocument,
  DocumentMetadata,
  UpdateDocumentPayload,
} from '../../models/document.model';

@Injectable({
  providedIn: 'root',
})
export class DocumentsService {
  private readonly http = inject(HttpClient);

  private url(animalId: string): string {
    return `${API_BASE_URL}/animals/${animalId}/documents`;
  }

  getAll(animalId: string): Observable<AnimalDocument[]> {
    return this.http.get<AnimalDocument[]>(this.url(animalId));
  }

  upload(
    animalId: string,
    file: File,
    metadata: DocumentMetadata,
  ): Observable<AnimalDocument> {
    const formData = new FormData();
    formData.append('file', file, file.name);
    formData.append('title', metadata.title);
    formData.append('category', metadata.category);

    if (metadata.documentDate) {
      formData.append('documentDate', metadata.documentDate);
    }

    return this.http.post<AnimalDocument>(this.url(animalId), formData);
  }

  getUrl(animalId: string, documentId: string): Observable<{ url: string }> {
    return this.http.get<{ url: string }>(`${this.url(animalId)}/${documentId}/url`);
  }

  update(
    animalId: string,
    documentId: string,
    payload: UpdateDocumentPayload,
  ): Observable<AnimalDocument> {
    return this.http.patch<AnimalDocument>(`${this.url(animalId)}/${documentId}`, payload);
  }

  remove(animalId: string, documentId: string): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.url(animalId)}/${documentId}`);
  }
}