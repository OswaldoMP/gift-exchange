import { Gift } from './Gift';

export type UserRole = 'admin' | 'participant';

export interface Participant {
  id?: string;
  name?: string;
  email?: string;
  avatarUrl?: string;
  gifts: Gift[];
  oauth_id?: string;
  is_ready?: boolean;
  friend_id?: string;
  is_admin?: boolean;
  wheel_played?: boolean;
  role?: UserRole;
  must_change_password?: boolean;
  deleted_at?: string | null;
  is_deleted?: boolean;
}

export interface UpdateParticipantAdminPayload {
  name?: string;
  email?: string;
  role?: UserRole;
  avatarUrl?: string;
  is_ready?: boolean;
  wheel_played?: boolean;
}

export interface SoftDeleteParticipantResponse {
  ok: boolean;
  participant: Participant;
  affectedGiverIds: string[];
  requiresRedraw: boolean;
}

export interface ResetParticipantPasswordResponse {
  ok: boolean;
  participantId: string;
  email: string;
  temporaryPassword: string;
  must_change_password: boolean;
}

export interface ParticipantEntity {
  id?: number;
  name?: string;
  friend_id?: number;
  oauth_id?: string;
  is_ready?: boolean;
  is_admin?: boolean;
}
