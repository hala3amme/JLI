/** Response shapes shared by the API and the frontend. */
export type SessionStage = 'password_ok' | 'enroll_2fa' | 'active';

export interface MeResponse {
  id: string;
  username: string;
  fullNameAr: string;
  stage: SessionStage;
  mustChangePassword: boolean;
  isSecretariat: boolean;
  memberships: { committeeCode: string; role: string }[];
  permissions: number[];
  viewAs: null | { id: string; mode: 'role' | 'user'; targetLabel: string; startedAt: string };
}
