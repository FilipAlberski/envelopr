import type {
  AddMemberInput,
  BudgetDto,
  BudgetMemberDto,
  BudgetRole,
  CreateBudgetInput,
  CreateInviteInput,
  InstanceStatusDto,
  InviteDto,
  RegisterInput,
  UserDto,
} from "@envelopr/shared";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "./api";

export const queryKeys = {
  instance: ["instance"] as const,
  me: ["me"] as const,
  budgets: ["budgets"] as const,
  budget: (id: string) => ["budgets", id] as const,
  members: (id: string) => ["budgets", id, "members"] as const,
  adminUsers: ["admin", "users"] as const,
  adminInvites: ["admin", "invites"] as const,
  invite: (token: string) => ["invite", token] as const,
};

export const instanceQuery = queryOptions({
  queryKey: queryKeys.instance,
  queryFn: () => api<InstanceStatusDto>("/api/instance"),
  staleTime: 60_000,
});

/** Resolves to null when not logged in (instead of throwing). */
export const meQuery = queryOptions({
  queryKey: queryKeys.me,
  queryFn: async () => {
    try {
      return await api<UserDto>("/api/me");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  },
  staleTime: 5 * 60_000,
});

export const budgetsQuery = queryOptions({
  queryKey: queryKeys.budgets,
  queryFn: () => api<BudgetDto[]>("/api/budgets"),
});

export const budgetQuery = (id: string) =>
  queryOptions({
    queryKey: queryKeys.budget(id),
    queryFn: () => api<BudgetDto>(`/api/budgets/${id}`),
  });

export const membersQuery = (id: string) =>
  queryOptions({
    queryKey: queryKeys.members(id),
    queryFn: () => api<BudgetMemberDto[]>(`/api/budgets/${id}/members`),
  });

export interface AdminUserDto extends UserDto {
  createdAt: string;
}

export const adminUsersQuery = queryOptions({
  queryKey: queryKeys.adminUsers,
  queryFn: () => api<AdminUserDto[]>("/api/admin/users"),
});

export const adminInvitesQuery = queryOptions({
  queryKey: queryKeys.adminInvites,
  queryFn: () => api<InviteDto[]>("/api/admin/invites"),
});

export const inviteQuery = (token: string) =>
  queryOptions({
    queryKey: queryKeys.invite(token),
    queryFn: () => api<{ valid: boolean; email: string | null }>(`/api/invites/${token}`),
  });

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterInput) =>
      api<{ user: UserDto }>("/api/register", { method: "POST", body: input }),
    onSuccess: ({ user }) => {
      qc.setQueryData(queryKeys.me, user);
      void qc.invalidateQueries({ queryKey: queryKeys.instance });
    },
  });
}

export function useCreateBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBudgetInput) =>
      api<BudgetDto>("/api/budgets", { method: "POST", body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.budgets }),
  });
}

export function useRenameBudget(budgetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      api<BudgetDto>(`/api/budgets/${budgetId}`, { method: "PATCH", body: { name } }),
    onSuccess: (budget) => {
      qc.setQueryData(queryKeys.budget(budgetId), budget);
      void qc.invalidateQueries({ queryKey: queryKeys.budgets, exact: true });
    },
  });
}

export function useDeleteBudget(budgetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>(`/api/budgets/${budgetId}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: queryKeys.budget(budgetId) });
      return qc.invalidateQueries({ queryKey: queryKeys.budgets, exact: true });
    },
  });
}

function useMembersMutation<TVars>(
  budgetId: string,
  fn: (vars: TVars) => Promise<BudgetMemberDto[] | undefined>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.members(budgetId) });
      void qc.invalidateQueries({ queryKey: queryKeys.budget(budgetId), exact: true });
      void qc.invalidateQueries({ queryKey: queryKeys.budgets, exact: true });
    },
  });
}

export const useAddMember = (budgetId: string) =>
  useMembersMutation(budgetId, (input: AddMemberInput) =>
    api<BudgetMemberDto[]>(`/api/budgets/${budgetId}/members`, { method: "POST", body: input }),
  );

export const useUpdateMemberRole = (budgetId: string) =>
  useMembersMutation(budgetId, ({ userId, role }: { userId: string; role: BudgetRole }) =>
    api<BudgetMemberDto[]>(`/api/budgets/${budgetId}/members/${userId}`, {
      method: "PATCH",
      body: { role },
    }),
  );

export const useRemoveMember = (budgetId: string) =>
  useMembersMutation(budgetId, (userId: string) =>
    api<undefined>(`/api/budgets/${budgetId}/members/${userId}`, { method: "DELETE" }),
  );

export function useCreateInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<CreateInviteInput>) =>
      api<InviteDto>("/api/admin/invites", { method: "POST", body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.adminInvites }),
  });
}

export function useDeleteInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/api/admin/invites/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.adminInvites }),
  });
}

export function useAdminResetPassword() {
  return useMutation({
    mutationFn: ({ userId, newPassword }: { userId: string; newPassword: string }) =>
      api<void>(`/api/admin/users/${userId}/reset-password`, {
        method: "POST",
        body: { newPassword },
      }),
  });
}

export const inviteLink = (token: string) =>
  `${window.location.origin}/register?invite=${encodeURIComponent(token)}`;
