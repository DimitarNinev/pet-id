import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';

import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-pending-approval',
  standalone: true,
  imports: [],
  templateUrl: './pending-approval.component.html',
  styleUrl: '../auth-page.scss',
})
export class PendingApprovalComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly isChecking = signal(false);
  readonly statusMessage = signal('');

  ngOnInit(): void {
    // Ако админът вече е одобрил профила, не чакаме потребителя да натисне нещо.
    this.checkStatus(false);
  }

  /**
   * Пита сървъра за актуалния статус. getCurrentUser обновява и запомнените
   * данни, така че guard-овете веднага пускат одобрения ветеринар.
   */
  checkStatus(showResult = true): void {
    if (this.isChecking()) return;

    this.isChecking.set(true);
    this.statusMessage.set('');

    this.auth
      .getCurrentUser()
      .pipe(
        finalize(() => this.isChecking.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (user) => {
          if (user.role === 'VET' && user.vetApproved) {
            void this.router.navigate(['/vet/dashboard']);
            return;
          }

          if (showResult) {
            this.statusMessage.set(
              'Профилът все още очаква одобрение. Опитай отново по-късно.',
            );
          }
        },
        error: () => {
          if (showResult) {
            this.statusMessage.set('Не успяхме да проверим статуса. Опитай отново.');
          }
        },
      });
  }

  logout(): void {
    this.auth.logout();
  }
}