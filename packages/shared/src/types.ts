import type { BudgetRole } from "./roles.ts";

export interface UserDto {
  id: string;
  name: string;
  email: string;
  isInstanceAdmin: boolean;
}

export interface BudgetDto {
  id: string;
  name: string;
  currency: string;
  role: BudgetRole;
  memberCount: number;
  createdAt: string;
}

export interface BudgetMemberDto {
  userId: string;
  name: string;
  email: string;
  role: BudgetRole;
  joinedAt: string;
}

export interface InviteDto {
  id: string;
  token: string;
  email: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface InstanceStatusDto {
  /** True when no user exists yet — the UI shows the first-run setup screen. */
  needsSetup: boolean;
  allowRegistration: boolean;
  version: string;
}

export interface ApiErrorDto {
  error: string;
  message: string;
  issues?: { path: string; message: string }[];
}
