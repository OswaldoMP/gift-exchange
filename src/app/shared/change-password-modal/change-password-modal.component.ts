import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LocalDbService } from '../../services/local-db.service';
import { AlertService } from '../../services/alert-service.service';

@Component({
  selector: 'app-change-password-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './change-password-modal.component.html',
  styleUrls: ['./change-password-modal.component.css'],
})
export class ChangePasswordModalComponent {
  private readonly localDbService = inject(LocalDbService);
  private readonly alertService = inject(AlertService);

  @Input() open = false;
  @Input() forced = false;

  @Output() closed = new EventEmitter<void>();
  @Output() passwordChanged = new EventEmitter<void>();
  @Output() signOutRequested = new EventEmitter<void>();

  currentPassword = '';
  newPassword = '';
  confirmPassword = '';
  showCurrentPassword = signal<boolean>(false);
  showNewPassword = signal<boolean>(false);
  showConfirmPassword = signal<boolean>(false);
  saving = signal<boolean>(false);
  errorMessage = signal<string>('');

  togglePasswordField(field: 'current' | 'new' | 'confirm'): void {
    if (field === 'current') {
      this.showCurrentPassword.update((v) => !v);
    } else if (field === 'new') {
      this.showNewPassword.update((v) => !v);
    } else {
      this.showConfirmPassword.update((v) => !v);
    }
  }

  onCancel(): void {
    if (this.forced || this.saving()) {
      return;
    }
    this.resetForm();
    this.closed.emit();
  }

  onSignOut(): void {
    if (this.saving()) {
      return;
    }
    this.resetForm();
    this.signOutRequested.emit();
  }

  async onSubmit(): Promise<void> {
    if (this.saving()) {
      return;
    }

    if (!this.currentPassword) {
      this.errorMessage.set('Ingresa tu contraseña actual o temporal.');
      return;
    }
    if (!this.newPassword || this.newPassword.length < 6) {
      this.errorMessage.set('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (this.newPassword !== this.confirmPassword) {
      this.errorMessage.set('La confirmación no coincide con la nueva contraseña.');
      return;
    }
    if (this.currentPassword === this.newPassword) {
      this.errorMessage.set('La nueva contraseña debe ser diferente a la actual.');
      return;
    }

    this.saving.set(true);
    this.errorMessage.set('');
    try {
      const res = await this.localDbService.changePassword(
        this.currentPassword,
        this.newPassword
      );
      if (res.error || !res.data?.ok) {
        const msg = res.error?.message || 'No se pudo actualizar la contraseña.';
        this.errorMessage.set(msg);
        return;
      }

      this.resetForm();
      this.alertService.success(
        'Contraseña actualizada',
        'Tu nueva contraseña quedó guardada correctamente.'
      );
      this.passwordChanged.emit();
    } finally {
      this.saving.set(false);
    }
  }

  private resetForm(): void {
    this.currentPassword = '';
    this.newPassword = '';
    this.confirmPassword = '';
    this.errorMessage.set('');
    this.showCurrentPassword.set(false);
    this.showNewPassword.set(false);
    this.showConfirmPassword.set(false);
  }
}
