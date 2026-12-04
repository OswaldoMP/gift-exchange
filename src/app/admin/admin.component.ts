import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  Participant,
  UpdateParticipantAdminPayload,
  UserRole,
} from '../models/participant-entity';
import { Exchanges, mergeExchangeConfig } from '../models/exchanges.entity';
import { LocalDbService } from '../services/local-db.service';
import { AlertService } from '../services/alert-service.service';
import { GiftEntity } from '../models/Gift';
import {
  ManualPairInput,
  buildAssignmentsWithManualOverrides,
  validateManualPairs,
} from '../utils/secret-santa-assigner';
import {
  SearchableSelectComponent,
  SelectOption,
} from '../shared/searchable-select/searchable-select.component';
import { ChangePasswordModalComponent } from '../shared/change-password-modal/change-password-modal.component';

type AdminTab = 'participants' | 'config';
type ParticipantStatusFilter = 'active' | 'deleted' | 'all';

export interface ParticipantFormState {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatarUrl: string;
  is_ready: boolean;
  wheel_played: boolean;
}

export interface TemporaryCredentialsModalState {
  title: string;
  subtitle: string;
  participantName: string;
  email: string;
  temporaryPassword: string;
  mustChangePassword: boolean;
}

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, SearchableSelectComponent, ChangePasswordModalComponent],
  templateUrl: './admin.component.html',
  styleUrls: ['./admin.component.css']
})
export class AdminComponent implements OnInit {
  private localDbService = inject(LocalDbService);
  private alertService = inject(AlertService);
  private router = inject(Router);

  activeTab = signal<AdminTab>('participants');
  participants = signal<Participant[]>([]);
  deletedParticipants = signal<Participant[]>([]);
  participantFilter = signal<ParticipantStatusFilter>('active');
  participantSearch = signal<string>('');
  loading = signal<boolean>(false);
  drawLoading = signal<boolean>(false);
  savingConfig = signal<boolean>(false);
  notifyingEmail = signal<boolean>(false);
  updatingRoleId = signal<string | null>(null);
  updatingWheelId = signal<string | null>(null);
  restoringId = signal<string | null>(null);
  expandedParticipantId = signal<string | null>(null);
  hasAssignments = signal<boolean>(false);
  showConfirm = signal<boolean>(false);
  isAdminSession = signal<boolean>(false);
  currentAdminParticipantId = signal<string | null>(null);
  gifts = signal<GiftEntity[]>([]);
  removedGifts = signal<GiftEntity[]>([]);

  // Participant edit modal state
  showParticipantModal = signal<boolean>(false);
  participantSaving = signal<boolean>(false);
  participantFormError = signal<string>('');
  participantForm: ParticipantFormState = this.createEmptyParticipantForm();

  // Delete confirmation modal state
  deleteTarget = signal<Participant | null>(null);
  deletingParticipant = signal<boolean>(false);

  // Reset password modal state
  resetPasswordTarget = signal<Participant | null>(null);
  resetPasswordInput = signal<string>('');
  resetPasswordSaving = signal<boolean>(false);
  resetPasswordError = signal<string>('');

  // Temporary credentials modal state
  tempCredentials = signal<TemporaryCredentialsModalState | null>(null);
  copiedField = signal<'password' | 'message' | null>(null);

  // Admin own change password modal state
  showChangePasswordModal = signal<boolean>(false);
  mustChangePassword = signal<boolean>(false);

  // Manual secret santa reassignment modal state
  showManualModal = signal<boolean>(false);
  manualSaving = signal<boolean>(false);
  manualPairs = signal<ManualPairInput[]>([{ giverId: '', receiverId: '' }]);
  manualSubmitAttempted = signal<boolean>(false);

  eventForm: Required<Exchanges> = mergeExchangeConfig();

  readyCount = computed(() => this.participants().filter(p => !!p.is_ready).length);
  assignedCount = computed(() => this.participants().filter(p => !!p.friend_id).length);
  adminCount = computed(() => this.participants().filter(p => this.isParticipantAdmin(p)).length);
  deletedCount = computed(() => this.deletedParticipants().length);
  totalParticipantsCount = computed(
    () => this.participants().length + this.deletedParticipants().length
  );

  filteredParticipants = computed<Participant[]>(() => {
    const filter = this.participantFilter();
    const base =
      filter === 'active'
        ? this.participants()
        : filter === 'deleted'
          ? this.deletedParticipants()
          : [...this.participants(), ...this.deletedParticipants()];

    const query = this.participantSearch().trim().toLowerCase();
    if (!query) {
      return base;
    }

    return base.filter((p) => {
      const haystack = `${p.name || ''} ${p.email || ''} ${p.id || ''}`.toLowerCase();
      return haystack.includes(query);
    });
  });

  giverSelectOptions = computed<SelectOption[]>(() =>
    this.participants()
      .filter((p): p is Participant & { id: string } => Boolean(p.id))
      .map((p) => ({
        value: p.id,
        label: p.name || `Participante ${p.id}`,
        sublabel: `Actual: ${this.getFriendName(p)}${p.email ? ' · ' + p.email : ''}`,
        searchText: `${p.name || ''} ${p.email || ''}`,
      }))
  );

  receiverSelectOptions = computed<SelectOption[]>(() =>
    this.participants()
      .filter((p): p is Participant & { id: string } => Boolean(p.id))
      .map((p) => ({
        value: p.id,
        label: p.name || `Participante ${p.id}`,
        sublabel: p.email || `ID: ${p.id}`,
        searchText: `${p.name || ''} ${p.email || ''}`,
      }))
  );

  selectedManualGiverIds = computed<string[]>(() =>
    Array.from(
      new Set(
        this.manualPairs()
          .map((pair) => pair.giverId)
          .filter((id): id is string => Boolean(id?.trim()))
      )
    )
  );

  manualPreview = computed(() =>
    buildAssignmentsWithManualOverrides(this.participants(), this.manualPairs(), {
      preserveExisting: true,
    })
  );

  manualValidation = computed(() =>
    validateManualPairs(this.participants(), this.manualPairs())
  );

  activeManualPairCount = computed(
    () =>
      this.manualPairs().filter(
        (pair) => Boolean(pair.giverId?.trim()) && Boolean(pair.receiverId?.trim())
      ).length
  );

  preservedManualCount = computed(() =>
    this.manualPreview().valid ? this.manualPreview().preservedCount : 0
  );

  remainingAutoCount = computed(() =>
    this.manualPreview().valid ? this.manualPreview().autoAssignedCount : 0
  );

  async ngOnInit(): Promise<void> {
    const userId = localStorage.getItem('uuid');
    if (userId) {
      const participant = await this.localDbService.getParticipant(userId);
      const isAdmin = this.isParticipantAdmin(participant);
      this.isAdminSession.set(isAdmin);
      this.currentAdminParticipantId.set(participant.id || null);
      if (participant.must_change_password) {
        this.mustChangePassword.set(true);
        this.showChangePasswordModal.set(true);
      }
      if (!isAdmin) {
        this.router.navigate(['/intercambio']);
        return;
      }
    }
    await Promise.all([
      this.loadParticipants(),
      this.loadGifts(),
      this.loadEventConfig(),
    ]);
  }

  setTab(tab: AdminTab): void {
    this.activeTab.set(tab);
  }

  setParticipantFilter(filter: ParticipantStatusFilter): void {
    this.participantFilter.set(filter);
    this.expandedParticipantId.set(null);
  }

  onParticipantSearchChange(value: string): void {
    this.participantSearch.set(value);
  }

  isParticipantAdmin(participant: Participant): boolean {
    return !!participant.is_admin || participant.role === 'admin';
  }

  isParticipantDeleted(participant: Participant): boolean {
    return Boolean(participant.is_deleted || participant.deleted_at);
  }

  isCurrentAdmin(participant: Participant): boolean {
    return !!participant.id && participant.id === this.currentAdminParticipantId();
  }

  canDeleteParticipant(participant: Participant): boolean {
    if (this.isParticipantDeleted(participant) || this.isCurrentAdmin(participant)) {
      return false;
    }
    if (this.isParticipantAdmin(participant) && this.adminCount() <= 1) {
      return false;
    }
    return true;
  }

  private createEmptyParticipantForm(): ParticipantFormState {
    return {
      id: '',
      name: '',
      email: '',
      role: 'participant',
      avatarUrl: '',
      is_ready: false,
      wheel_played: false,
    };
  }

  private extractApiError(error: any, fallback: string): string {
    return (
      error?.error?.error?.message ||
      error?.error?.message ||
      error?.message ||
      fallback
    );
  }

  async loadParticipants(): Promise<void> {
    this.loading.set(true);
    try {
      const data = await this.localDbService.getAllParticipants(true);
      const active = data.filter(p => !this.isParticipantDeleted(p));
      const deleted = data.filter(p => this.isParticipantDeleted(p));
      this.participants.set(active);
      this.deletedParticipants.set(deleted);
      this.hasAssignments.set(active.some(p => !!p.friend_id));
    } catch (error) {
      console.error(error);
      this.alertService.error('No pudimos cargar la información', 'Intenta nuevamente en unos segundos.');
    } finally {
      this.loading.set(false);
    }
  }

  openEditParticipantModal(participant: Participant, event?: Event): void {
    event?.stopPropagation();
    if (!participant.id || this.isParticipantDeleted(participant)) {
      return;
    }
    this.participantFormError.set('');
    this.participantForm = {
      id: participant.id,
      name: participant.name || '',
      email: participant.email || '',
      role: this.isParticipantAdmin(participant) ? 'admin' : 'participant',
      avatarUrl: participant.avatarUrl || '',
      is_ready: Boolean(participant.is_ready),
      wheel_played: Boolean(participant.wheel_played),
    };
    this.showParticipantModal.set(true);
  }

  closeParticipantModal(): void {
    if (this.participantSaving()) return;
    this.showParticipantModal.set(false);
    this.participantFormError.set('');
  }

  isEditingCurrentAdmin(): boolean {
    return (
      Boolean(this.participantForm.id) &&
      this.participantForm.id === this.currentAdminParticipantId()
    );
  }

  async saveParticipantForm(): Promise<void> {
    if (this.participantSaving()) return;

    const participantId = this.participantForm.id;
    if (!participantId) return;

    const name = this.participantForm.name.trim();
    const email = this.participantForm.email.trim();
    if (!name) {
      this.participantFormError.set('El nombre del participante es obligatorio.');
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      this.participantFormError.set('Ingresa un correo electrónico válido.');
      return;
    }

    const payload: UpdateParticipantAdminPayload = {
      name,
      email,
      avatarUrl: this.participantForm.avatarUrl.trim(),
      is_ready: this.participantForm.is_ready,
      wheel_played: this.participantForm.wheel_played,
    };
    if (!this.isEditingCurrentAdmin()) {
      payload.role = this.participantForm.role;
    }

    this.participantSaving.set(true);
    this.participantFormError.set('');
    try {
      const updated = await this.localDbService.updateParticipantByAdmin(participantId, payload);
      this.participants.update(list =>
        list.map(item => (item.id === updated.id ? updated : item))
      );
      this.showParticipantModal.set(false);
      this.alertService.success(
        'Participante actualizado',
        `Se guardaron los cambios de ${updated.name || name}.`
      );
    } catch (error) {
      console.error(error);
      const msg = this.extractApiError(error, 'No se pudo actualizar el participante.');
      this.participantFormError.set(msg);
      this.alertService.error('Error al actualizar participante', msg);
    } finally {
      this.participantSaving.set(false);
    }
  }

  openResetPasswordModal(participant: Participant, event?: Event): void {
    event?.stopPropagation();
    if (!participant.id || this.isParticipantDeleted(participant)) return;
    if (this.isCurrentAdmin(participant)) {
      this.alertService.info(
        'Usa tu opción de cambio de contraseña',
        'Para actualizar tu propia cuenta usa el botón "Cambiar mi contraseña".'
      );
      return;
    }
    this.resetPasswordTarget.set(participant);
    this.resetPasswordInput.set('');
    this.resetPasswordError.set('');
  }

  closeResetPasswordModal(): void {
    if (this.resetPasswordSaving()) return;
    this.resetPasswordTarget.set(null);
    this.resetPasswordInput.set('');
    this.resetPasswordError.set('');
  }

  async confirmResetParticipantPassword(): Promise<void> {
    const target = this.resetPasswordTarget();
    if (!target?.id || this.resetPasswordSaving()) return;

    const customPassword = this.resetPasswordInput().trim();
    if (customPassword && customPassword.length < 6) {
      this.resetPasswordError.set('La contraseña temporal debe tener al menos 6 caracteres.');
      return;
    }

    this.resetPasswordSaving.set(true);
    this.resetPasswordError.set('');
    try {
      const res = await this.localDbService.resetParticipantPassword(
        target.id,
        customPassword || undefined
      );
      this.participants.update(list =>
        list.map(item =>
          item.id === target.id ? { ...item, must_change_password: true } : item
        )
      );
      this.resetPasswordTarget.set(null);
      this.resetPasswordInput.set('');
      this.tempCredentials.set({
        title: 'Contraseña temporal generada',
        subtitle:
          'Todas las sesiones activas del participante fueron cerradas. Comparte esta clave temporal; el sistema le pedirá cambiarla al iniciar sesión.',
        participantName: target.name || `Participante ${target.id}`,
        email: res.email || target.email || '',
        temporaryPassword: res.temporaryPassword,
        mustChangePassword: res.must_change_password,
      });
      this.copiedField.set(null);
      this.alertService.success(
        'Contraseña reiniciada',
        `Se generó una nueva contraseña temporal para ${target.name}.`
      );
    } catch (error) {
      console.error(error);
      const msg = this.extractApiError(error, 'No se pudo reiniciar la contraseña.');
      this.resetPasswordError.set(msg);
      this.alertService.error('Error al reiniciar contraseña', msg);
    } finally {
      this.resetPasswordSaving.set(false);
    }
  }

  closeTempCredentialsModal(): void {
    this.tempCredentials.set(null);
    this.copiedField.set(null);
  }

  async copyTemporaryCredentials(mode: 'password' | 'message'): Promise<void> {
    const creds = this.tempCredentials();
    if (!creds) return;
    const text =
      mode === 'password'
        ? creds.temporaryPassword
        : `Hola ${creds.participantName}, tus credenciales de acceso para ${this.eventForm.event_title} son:\nCorreo: ${creds.email}\nContraseña temporal: ${creds.temporaryPassword}${creds.mustChangePassword ? '\nAl iniciar sesión se te pedirá elegir una nueva contraseña.' : ''}`;

    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.copiedField.set(mode);
        this.alertService.success(
          'Copiado al portapapeles',
          mode === 'password'
            ? 'Contraseña temporal copiada.'
            : 'Mensaje de acceso copiado para compartir.'
        );
      }
    } catch {
      this.alertService.info('Copiado manual', 'Selecciona y copia el texto mostrado en pantalla.');
    }
  }

  openDeleteConfirmModal(participant: Participant, event?: Event): void {
    event?.stopPropagation();
    if (!participant.id || !this.canDeleteParticipant(participant)) {
      this.alertService.warning(
        'Acción no permitida',
        this.isCurrentAdmin(participant)
          ? 'No puedes eliminar tu propia cuenta de administrador.'
          : 'Debe existir al menos un administrador activo en el sistema.'
      );
      return;
    }
    this.deleteTarget.set(participant);
  }

  closeDeleteConfirmModal(): void {
    if (this.deletingParticipant()) return;
    this.deleteTarget.set(null);
  }

  async confirmDeleteParticipant(): Promise<void> {
    const target = this.deleteTarget();
    if (!target?.id || this.deletingParticipant()) return;

    this.deletingParticipant.set(true);
    try {
      const res = await this.localDbService.deleteParticipant(target.id);
      this.deleteTarget.set(null);
      if (this.expandedParticipantId() === target.id) {
        this.expandedParticipantId.set(null);
      }

      if (res.requiresRedraw) {
        this.alertService.warning(
          'Participante eliminado · Requiere reajuste del sorteo',
          `${target.name} fue desactivado y se limpió la asignación de ${res.affectedGiverIds.length} participante(s) afectado(s). Genera un nuevo sorteo o reasigna manualmente.`,
          7000
        );
      } else {
        this.alertService.success(
          'Participante eliminado',
          `${target.name} fue desactivado. Puedes restaurarlo desde el filtro Eliminados.`
        );
      }

      await this.loadParticipants();
    } catch (error) {
      console.error(error);
      const msg = this.extractApiError(error, 'No se pudo eliminar al participante.');
      this.alertService.error('Error al eliminar participante', msg);
    } finally {
      this.deletingParticipant.set(false);
    }
  }

  async restoreParticipant(participant: Participant, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (!participant.id || this.restoringId()) return;

    this.restoringId.set(participant.id);
    try {
      const restored = await this.localDbService.restoreParticipant(participant.id);
      this.alertService.success(
        'Participante restaurado',
        `${restored.name || participant.name} vuelve a estar activo y puede iniciar sesión.`
      );
      await this.loadParticipants();
    } catch (error) {
      console.error(error);
      const msg = this.extractApiError(error, 'No se pudo restaurar al participante.');
      this.alertService.error('Error al restaurar', msg);
    } finally {
      this.restoringId.set(null);
    }
  }

  formatDeletedAt(value?: string | null): string {
    if (!value) return '';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleString('es-MX', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  async loadGifts(): Promise<void> {
    try {
      const data = await this.localDbService.getAllGift();
      this.gifts.set(data);
    } catch (error) {
      console.error(error);
    }
  }

  async loadEventConfig(): Promise<void> {
    try {
      const config = await this.localDbService.getInfoEvent();
      this.eventForm = { ...config };
    } catch (error) {
      console.error(error);
      this.eventForm = { ...this.localDbService.getCachedInfoEvent() };
    }
  }

  async saveEventConfig(): Promise<void> {
    if (this.savingConfig()) return;
    this.savingConfig.set(true);
    try {
      const updated = await this.localDbService.updateInfoEvent(this.eventForm);
      this.eventForm = { ...updated };
      this.alertService.success(
        'Configuración actualizada',
        'Los textos, fechas, reglas y placeholders ya se reflejan en la aplicación.'
      );
    } catch (error) {
      console.error(error);
      this.alertService.error(
        'Error al guardar configuración',
        'No se pudieron guardar los cambios. Intenta nuevamente.'
      );
    } finally {
      this.savingConfig.set(false);
    }
  }

  async toggleParticipantRole(participant: Participant, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (!participant.id || this.updatingRoleId()) return;

    const currentlyAdmin = this.isParticipantAdmin(participant);
    if (currentlyAdmin && this.isCurrentAdmin(participant)) {
      this.alertService.warning(
        'Acción no permitida',
        'No puedes quitarte el rol de administrador a ti mismo.'
      );
      return;
    }

    const nextRole: UserRole = currentlyAdmin ? 'participant' : 'admin';
    this.updatingRoleId.set(participant.id);
    try {
      const updated = await this.localDbService.updateParticipantRole(participant.id, nextRole);
      this.participants.update(list =>
        list.map(item => (item.id === updated.id ? updated : item))
      );
      this.alertService.success(
        'Rol actualizado',
        nextRole === 'admin'
          ? `${participant.name} ahora tiene rol de Admin.`
          : `${participant.name} ahora tiene rol de Participante.`
      );
    } catch (error: any) {
      console.error(error);
      const message =
        error?.error?.error?.message || 'No se pudo actualizar el rol del participante.';
      this.alertService.error('Error al cambiar rol', message);
    } finally {
      this.updatingRoleId.set(null);
    }
  }

  async toggleParticipantWheel(participant: Participant, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (!participant.id || this.updatingWheelId()) return;

    const nextWheelPlayed = !participant.wheel_played;
    this.updatingWheelId.set(participant.id);
    try {
      const updated = await this.localDbService.adminUpdateParticipantWheelStatus(
        participant.id,
        nextWheelPlayed
      );
      this.participants.update(list =>
        list.map(item => (item.id === updated.id ? updated : item))
      );
      this.alertService.success(
        'Estado de ruleta actualizado',
        nextWheelPlayed
          ? `Se marcó la ruleta de ${participant.name} como girada.`
          : `Se reinició la ruleta de ${participant.name}; podrá girarla de nuevo.`
      );
    } catch (error) {
      console.error(error);
      this.alertService.error(
        'Error al actualizar ruleta',
        'No se pudo modificar el estado de la ruleta.'
      );
    } finally {
      this.updatingWheelId.set(null);
    }
  }

  openManualModal(preselectedGiverId?: string, event?: Event): void {
    event?.stopPropagation();
    if (this.participants().length < 2) {
      this.alertService.info(
        'Participantes insuficientes',
        'Se necesitan al menos 2 participantes para reasignar amigos secretos.'
      );
      return;
    }
    this.manualSubmitAttempted.set(false);
    this.manualPairs.set(
      preselectedGiverId
        ? [{ giverId: preselectedGiverId, receiverId: '' }]
        : [{ giverId: '', receiverId: '' }]
    );
    this.showManualModal.set(true);
  }

  closeManualModal(): void {
    if (this.manualSaving()) return;
    this.showManualModal.set(false);
    this.manualSubmitAttempted.set(false);
  }

  onMultiGiversChange(selectedIds: string[]): void {
    if (!selectedIds.length) {
      this.manualPairs.set([{ giverId: '', receiverId: '' }]);
      return;
    }

    const existingByGiver = new Map<string, string>();
    for (const pair of this.manualPairs()) {
      if (pair.giverId) {
        existingByGiver.set(pair.giverId, pair.receiverId);
      }
    }

    const nextRows: ManualPairInput[] = selectedIds.map((giverId) => ({
      giverId,
      receiverId: existingByGiver.get(giverId) || '',
    }));
    this.manualPairs.set(nextRows);
  }

  addManualPairRow(): void {
    if (this.manualPairs().length >= this.participants().length) {
      return;
    }
    this.manualPairs.update((rows) => [...rows, { giverId: '', receiverId: '' }]);
  }

  removeManualPairRow(index: number): void {
    this.manualPairs.update((rows) => {
      if (rows.length <= 1) {
        return [{ giverId: '', receiverId: '' }];
      }
      return rows.filter((_, idx) => idx !== index);
    });
  }

  updateManualPair(
    index: number,
    field: 'giverId' | 'receiverId',
    value: string
  ): void {
    this.manualPairs.update((rows) =>
      rows.map((row, idx) => (idx === index ? { ...row, [field]: value } : row))
    );
  }

  async applyManualAssignments(): Promise<void> {
    if (this.manualSaving()) return;
    this.manualSubmitAttempted.set(true);

    if (this.activeManualPairCount() === 0) {
      this.alertService.warning(
        'Sin asignaciones manuales',
        'Selecciona al menos un participante y su amigo secreto antes de aplicar.'
      );
      return;
    }

    const result = buildAssignmentsWithManualOverrides(
      this.participants(),
      this.manualPairs(),
      { preserveExisting: true }
    );

    if (!result.valid) {
      return;
    }

    this.manualSaving.set(true);
    try {
      const assignRes = await this.localDbService.assignSecretSanta(result.assignments, true);
      const pinnedCount = this.activeManualPairCount();
      this.showManualModal.set(false);
      this.manualSubmitAttempted.set(false);
      const preservedNote =
        result.preservedCount > 0
          ? ` se conservaron ${result.preservedCount} asignación(es) previa(s) sin conflicto y`
          : '';
      const mailNote = assignRes?.notifiedCount
        ? ` Se enviaron ${assignRes.notifiedCount} notificación(es) por correo.`
        : '';
      this.alertService.success(
        'Reasignación aplicada',
        `Se fijaron ${pinnedCount} asignación(es) manual(es),${preservedNote} se reajustó a ${result.autoAssignedCount} participante(s).${mailNote}`
      );
      await this.loadParticipants();
    } catch (error: any) {
      console.error(error);
      const message =
        error?.error?.error?.message || 'No se pudieron guardar las asignaciones manuales.';
      this.alertService.error('Error al reasignar', message);
    } finally {
      this.manualSaving.set(false);
    }
  }

  goToExchange(): void {
    this.router.navigate(['/intercambio']);
  }

  openChangePasswordModal(): void {
    this.showChangePasswordModal.set(true);
  }

  closeChangePasswordModal(): void {
    if (this.mustChangePassword()) return;
    this.showChangePasswordModal.set(false);
  }

  onAdminPasswordChanged(): void {
    this.mustChangePassword.set(false);
    this.showChangePasswordModal.set(false);
  }

  async signOutFromAdmin(): Promise<void> {
    await this.localDbService.signOut();
    localStorage.removeItem('uuid');
    localStorage.removeItem('username');
    localStorage.removeItem('auth_token');
    this.router.navigate(['/login']);
  }

  async performDraw(): Promise<void> {
    if (this.drawLoading()) return;
    if (this.hasAssignments() && !this.showConfirm()) {
      this.showConfirm.set(true);
      return;
    }
    this.showConfirm.set(false);
    const list = this.participants();
    if (list.length < 2) {
      this.alertService.info('Participantes insuficientes', 'Se necesitan al menos 2 participantes para realizar el sorteo.');
      return;
    }
    const notReady = list.filter(p => !p.is_ready);
    if (notReady.length) {
      this.alertService.warning('Participantes pendientes', 'Todos deben marcarse como listos antes de sortear.');
      return;
    }
    this.drawLoading.set(true);
    try {
      const result = buildAssignmentsWithManualOverrides(list, []);
      if (!result.valid) {
        this.alertService.error('No pudimos completar el sorteo', result.errors[0] || 'Intenta nuevamente.');
        return;
      }
      const assignRes = await this.localDbService.assignSecretSanta(result.assignments, false);
      const mailNote = assignRes?.notifiedCount
        ? ` Se enviaron ${assignRes.notifiedCount} correos de notificación.`
        : '';
      this.alertService.success(
        'Sorteo completado',
        `Se asignaron nuevos amigos secretos.${mailNote}`
      );
      await this.loadParticipants();
    } catch (error) {
      console.error(error);
      this.alertService.error('No pudimos completar el sorteo', 'Intenta nuevamente.');
    } finally {
      this.drawLoading.set(false);
    }
  }

  async notifyAssignedParticipants(participant?: Participant, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.notifyingEmail()) return;
    this.notifyingEmail.set(true);
    try {
      const res = await this.localDbService.notifySecretSanta(participant?.id);
      if (res.emailMode === 'disabled') {
        this.alertService.info(
          'Envío de correos desactivado',
          'Activa la feature flag de envío de correos en Configuración para enviar notificaciones.'
        );
        return;
      }
      const modeText =
        res.emailMode === 'smtp'
          ? 'enviado(s) por SMTP'
          : 'generado(s) en modo local (server/data/outbox)';
      this.alertService.success(
        'Notificación enviada',
        `${res.notifiedCount} correo(s) de amigo secreto ${modeText}.`
      );
    } catch (error) {
      console.error(error);
      this.alertService.error(
        'Error al notificar',
        'No se pudieron enviar las notificaciones por correo.'
      );
    } finally {
      this.notifyingEmail.set(false);
    }
  }

  getFriendName(participant: Participant): string {
    if (!participant.friend_id) {
      return 'Sin asignar';
    }
    const friend = this.participants().find(p => p.id === participant.friend_id);
    return friend?.name || 'Asignado';
  }

  toggleDetails(participant: Participant): void {
    const current = this.expandedParticipantId();
    const participantId = participant.id || null;
    this.expandedParticipantId.set(current === participantId ? null : participantId);

    const giftFilter = this.gifts()
      .filter(v => v.participant_id === participantId)
      .filter(v => v.removed === 1);
    this.removedGifts.set(giftFilter);
  }

  isExpanded(participant: Participant): boolean {
    return this.expandedParticipantId() === participant.id;
  }
}
