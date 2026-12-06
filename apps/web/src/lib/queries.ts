import type {
  AccountDto,
  AddMemberInput,
  ArchivedCategoryDto,
  AssistantApplyResultDto,
  AssistantConfigDto,
  AssistantConfigInput,
  AssistantProposal,
  AssistantStatusDto,
  BudgetAuditEntryDto,
  BudgetDto,
  BudgetMemberDto,
  BudgetMonthDto,
  BudgetReportsDto,
  BudgetRole,
  BulkAssignmentsInput,
  BulkClearedInput,
  CategoryGroupDto,
  CreateAccountInput,
  CreateBudgetInput,
  CreateInviteInput,
  CreateTransactionInput,
  InstanceStatusDto,
  InviteDto,
  MonthActivityDto,
  PayeeDto,
  ReconcileAccountInput,
  ReconcileResultDto,
  RegisterInput,
  ReorderCategoryInput,
  TransactionDto,
  TransactionListQuery,
  TransactionPageDto,
  UpdateAccountInput,
  UpdateAssignmentsInput,
  UpdateTransactionInput,
  UserDto,
} from "@envelopr/shared";
import {
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError, api } from "./api";
import { enqueue, isConnectionError, postTransaction, setServerReachable } from "./outbox";
import { newId } from "./utils";

export const queryKeys = {
  instance: ["instance"] as const,
  me: ["me"] as const,
  budgets: ["budgets"] as const,
  budget: (id: string) => ["budgets", id] as const,
  members: (id: string) => ["budgets", id, "members"] as const,
  accounts: (id: string) => ["budgets", id, "accounts"] as const,
  categories: (id: string) => ["budgets", id, "categories"] as const,
  archivedCategories: (id: string) => ["budgets", id, "archived-categories"] as const,
  payees: (id: string) => ["budgets", id, "payees"] as const,
  transactions: (id: string, filters?: TransactionFilters) =>
    filters
      ? (["budgets", id, "transactions", filters] as const)
      : (["budgets", id, "transactions"] as const),
  activity: (id: string, month?: string) =>
    month ? (["budgets", id, "activity", month] as const) : (["budgets", id, "activity"] as const),
  adminUsers: ["admin", "users"] as const,
  adminInvites: ["admin", "invites"] as const,
  adminAssistant: ["admin", "assistant"] as const,
  assistant: (id: string) => ["budgets", id, "assistant"] as const,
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

export const accountsQuery = (budgetId: string) =>
  queryOptions({
    queryKey: queryKeys.accounts(budgetId),
    queryFn: () => api<AccountDto[]>(`/api/budgets/${budgetId}/accounts`),
  });

export const categoriesQuery = (budgetId: string) =>
  queryOptions({
    queryKey: queryKeys.categories(budgetId),
    queryFn: () => api<CategoryGroupDto[]>(`/api/budgets/${budgetId}/categories`),
  });

export const payeesQuery = (budgetId: string) =>
  queryOptions({
    queryKey: queryKeys.payees(budgetId),
    queryFn: () => api<PayeeDto[]>(`/api/budgets/${budgetId}/payees`),
  });

export const activityQuery = (budgetId: string, month: string) =>
  queryOptions({
    queryKey: queryKeys.activity(budgetId, month),
    queryFn: () => api<MonthActivityDto>(`/api/budgets/${budgetId}/months/${month}/activity`),
  });

const budgetMonthsKey = (budgetId: string) => ["budgets", budgetId, "months"] as const;
const budgetMonthPath = (budgetId: string, month: string) =>
  `/api/budgets/${budgetId}/months/${month}`;

export const budgetMonthQuery = (budgetId: string, month: string) =>
  queryOptions({
    queryKey: [...budgetMonthsKey(budgetId), month],
    queryFn: () => api<BudgetMonthDto>(budgetMonthPath(budgetId, month)),
  });

export function useUpdateAssignments(budgetId: string, month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateAssignmentsInput) =>
      api<void>(budgetMonthPath(budgetId, month), { method: "PATCH", body }),
    onSuccess: () => invalidateLedger(qc, budgetId),
    onError: (error) => {
      if (error instanceof ApiError && error.code === "assignment_conflict") {
        return qc.invalidateQueries({ queryKey: budgetMonthsKey(budgetId) });
      }
    },
  });
}

/** Sets many categories at once ("Budżetuj" quick actions and undo). */
export function useBulkAssignments(budgetId: string, month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkAssignmentsInput) =>
      api<void>(`${budgetMonthPath(budgetId, month)}/assignments`, { method: "PUT", body }),
    onSuccess: () => invalidateLedger(qc, budgetId),
    onError: (error) => {
      if (error instanceof ApiError && error.code === "assignment_conflict") {
        return qc.invalidateQueries({ queryKey: budgetMonthsKey(budgetId) });
      }
    },
  });
}

const reportKey = (budgetId: string) => ["budgets", budgetId, "reports"] as const;
export const auditKey = (budgetId: string) => ["budgets", budgetId, "audit"] as const;
export const schedulesKey = (budgetId: string) => ["budgets", budgetId, "schedules"] as const;

export const budgetReportsQuery = (budgetId: string, month: string, months: number) =>
  queryOptions({
    queryKey: [...reportKey(budgetId), month, months],
    queryFn: () =>
      api<BudgetReportsDto>(`/api/budgets/${budgetId}/reports?month=${month}&months=${months}`),
  });

export const budgetAuditQuery = (budgetId: string) =>
  infiniteQueryOptions({
    queryKey: auditKey(budgetId),
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<{ entries: BudgetAuditEntryDto[]; nextCursor: string | null }>(
        `/api/budgets/${budgetId}/audit${pageParam ? `?after=${pageParam}` : ""}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

export type TransactionFilters = Omit<TransactionListQuery, "limit" | "offset">;
const PAGE_SIZE = 100;

export const transactionsQuery = (budgetId: string, filters: TransactionFilters = {}) =>
  infiniteQueryOptions({
    queryKey: queryKeys.transactions(budgetId, filters),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(pageParam) });
      for (const [key, value] of Object.entries(filters)) {
        if (value) params.set(key, String(value));
      }
      return api<TransactionPageDto>(`/api/budgets/${budgetId}/transactions?${params}`);
    },
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length * PAGE_SIZE : undefined),
  });

/** Uncleared transactions of one account (reconciliation checklist). */
export const unclearedTransactionsQuery = (budgetId: string, accountId: string) =>
  queryOptions({
    queryKey: [...queryKeys.transactions(budgetId), "uncleared", accountId] as const,
    queryFn: () =>
      api<TransactionPageDto>(
        `/api/budgets/${budgetId}/transactions?accountId=${accountId}&cleared=uncleared&limit=500`,
      ),
  });

export interface AdminUserDto extends UserDto {
  twoFactorEnabled: boolean;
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
      void qc.invalidateQueries({ queryKey: auditKey(budgetId) });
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
      void qc.invalidateQueries({ queryKey: auditKey(budgetId) });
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

export function useAdminDisableTwoFactor() {
  return useMutation({
    mutationFn: (userId: string) =>
      api<void>(`/api/admin/users/${userId}/disable-2fa`, { method: "POST" }),
  });
}

// --- Ledger ---------------------------------------------------------------

/** Anything that changes money touches balances, registers, activity and payees. */
export function invalidateLedger(qc: QueryClient, budgetId: string) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.accounts(budgetId) }),
    qc.invalidateQueries({ queryKey: queryKeys.transactions(budgetId) }),
    qc.invalidateQueries({ queryKey: queryKeys.activity(budgetId) }),
    qc.invalidateQueries({ queryKey: budgetMonthsKey(budgetId) }),
    qc.invalidateQueries({ queryKey: reportKey(budgetId) }),
    qc.invalidateQueries({ queryKey: auditKey(budgetId) }),
    qc.invalidateQueries({ queryKey: queryKeys.payees(budgetId) }),
  ]);
}

function useLedgerMutation<TVars, TResult>(
  budgetId: string,
  fn: (vars: TVars) => Promise<TResult>,
) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => invalidateLedger(qc, budgetId) });
}

function useAccountMutation<TVars, TResult>(
  budgetId: string,
  fn: (vars: TVars) => Promise<TResult>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      Promise.all([
        invalidateLedger(qc, budgetId),
        qc.invalidateQueries({ queryKey: queryKeys.categories(budgetId) }),
      ]),
  });
}

export const useCreateAccount = (budgetId: string) =>
  useAccountMutation(budgetId, (input: CreateAccountInput) =>
    api<AccountDto>(`/api/budgets/${budgetId}/accounts`, { method: "POST", body: input }),
  );

export const useUpdateAccount = (budgetId: string) =>
  useAccountMutation(budgetId, ({ id, ...input }: UpdateAccountInput & { id: string }) =>
    api<AccountDto>(`/api/budgets/${budgetId}/accounts/${id}`, { method: "PATCH", body: input }),
  );

export const useDeleteAccount = (budgetId: string) =>
  useAccountMutation(budgetId, (id: string) =>
    api<void>(`/api/budgets/${budgetId}/accounts/${id}`, { method: "DELETE" }),
  );

export const useReconcileAccount = (budgetId: string) =>
  useLedgerMutation(budgetId, ({ id, ...input }: ReconcileAccountInput & { id: string }) =>
    api<ReconcileResultDto>(`/api/budgets/${budgetId}/accounts/${id}/reconcile`, {
      method: "POST",
      body: input,
    }),
  );

export type CreateTransactionResult =
  | { queued: false; transaction: TransactionDto }
  | { queued: true };

/** Creates a transaction, or queues it on the device when the server cannot be reached. */
export function useCreateTransaction(budgetId: string) {
  const qc = useQueryClient();
  return useMutation({
    // Try even when the browser reports no network, so the fallback below always runs.
    networkMode: "always",
    mutationFn: async (input: CreateTransactionInput): Promise<CreateTransactionResult> => {
      const body = { ...input, id: input.id ?? newId() };
      try {
        return { queued: false, transaction: await postTransaction(budgetId, body) };
      } catch (error) {
        const me = qc.getQueryData(meQuery.queryKey);
        if (!me || !isConnectionError(error)) throw error;
        setServerReachable(false);
        await enqueue({ id: body.id, budgetId, userId: me.id, input: body, createdAt: Date.now() });
        return { queued: true };
      }
    },
    onSuccess: (result) => (result.queued ? undefined : invalidateLedger(qc, budgetId)),
  });
}

export const useUpdateTransaction = (budgetId: string) =>
  useLedgerMutation(budgetId, ({ id, ...input }: UpdateTransactionInput & { id: string }) =>
    api<TransactionDto>(`/api/budgets/${budgetId}/transactions/${id}`, {
      method: "PATCH",
      body: input,
    }),
  );

export const useBulkCleared = (budgetId: string) =>
  useLedgerMutation(budgetId, (body: BulkClearedInput) =>
    api<void>(`/api/budgets/${budgetId}/transactions/bulk-cleared`, { method: "POST", body }),
  );

export const useDeleteTransaction = (budgetId: string) =>
  useLedgerMutation(budgetId, (id: string) =>
    api<void>(`/api/budgets/${budgetId}/transactions/${id}`, { method: "DELETE" }),
  );

// --- Categories -----------------------------------------------------------

function useCategoriesMutation<TVars>(
  budgetId: string,
  fn: (vars: TVars) => Promise<CategoryGroupDto[]>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (groups) => {
      qc.setQueryData(queryKeys.categories(budgetId), groups);
      void qc.invalidateQueries({ queryKey: queryKeys.archivedCategories(budgetId) });
      // Deleting with reassignment moves transactions between categories.
      void qc.invalidateQueries({ queryKey: queryKeys.transactions(budgetId) });
      void qc.invalidateQueries({ queryKey: queryKeys.activity(budgetId) });
      void qc.invalidateQueries({ queryKey: budgetMonthsKey(budgetId) });
      void qc.invalidateQueries({ queryKey: reportKey(budgetId) });
      void qc.invalidateQueries({ queryKey: auditKey(budgetId) });
      void qc.invalidateQueries({ queryKey: schedulesKey(budgetId) });
    },
  });
}

export const useCategoryMutations = (budgetId: string) => {
  const base = `/api/budgets/${budgetId}`;
  return {
    reorderCategory: useCategoriesMutation(budgetId, (body: ReorderCategoryInput) =>
      api<CategoryGroupDto[]>(`${base}/categories/reorder`, { method: "POST", body }),
    ),
    createGroup: useCategoriesMutation(budgetId, (name: string) =>
      api<CategoryGroupDto[]>(`${base}/category-groups`, { method: "POST", body: { name } }),
    ),
    updateGroup: useCategoriesMutation(
      budgetId,
      ({ id, ...body }: { id: string; name?: string; hidden?: boolean; sortOrder?: number }) =>
        api<CategoryGroupDto[]>(`${base}/category-groups/${id}`, { method: "PATCH", body }),
    ),
    deleteGroup: useCategoriesMutation(budgetId, (id: string) =>
      api<CategoryGroupDto[]>(`${base}/category-groups/${id}`, { method: "DELETE" }),
    ),
    createCategory: useCategoriesMutation(budgetId, (body: { groupId: string; name: string }) =>
      api<CategoryGroupDto[]>(`${base}/categories`, { method: "POST", body }),
    ),
    updateCategory: useCategoriesMutation(
      budgetId,
      ({
        id,
        ...body
      }: {
        id: string;
        name?: string;
        hidden?: boolean;
        groupId?: string;
        monthlyGoal?: number | null;
        goalTarget?: number | null;
        goalMonth?: string | null;
        sortOrder?: number;
      }) => api<CategoryGroupDto[]>(`${base}/categories/${id}`, { method: "PATCH", body }),
    ),
    archiveCategory: useCategoriesMutation(
      budgetId,
      ({ id, ...body }: { id: string; month: string; moveTo: string | null }) =>
        api<CategoryGroupDto[]>(`${base}/categories/${id}/archive`, { method: "POST", body }),
    ),
    unarchiveCategory: useCategoriesMutation(budgetId, (id: string) =>
      api<CategoryGroupDto[]>(`${base}/categories/${id}/unarchive`, { method: "POST" }),
    ),
    deleteCategory: useCategoriesMutation(
      budgetId,
      ({ id, reassignTo }: { id: string; reassignTo: string | null }) =>
        api<CategoryGroupDto[]>(`${base}/categories/${id}`, {
          method: "DELETE",
          body: { reassignTo },
        }),
    ),
  };
};

export const archivedCategoriesQuery = (budgetId: string) =>
  queryOptions({
    queryKey: queryKeys.archivedCategories(budgetId),
    queryFn: () => api<ArchivedCategoryDto[]>(`/api/budgets/${budgetId}/categories/archived`),
  });

export const inviteLink = (token: string) =>
  `${window.location.origin}/register?invite=${encodeURIComponent(token)}`;

// --- AI assistant -----------------------------------------------------------

export const adminAssistantQuery = queryOptions({
  queryKey: queryKeys.adminAssistant,
  queryFn: () => api<AssistantConfigDto>("/api/admin/assistant"),
});

export function useSaveAssistantConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AssistantConfigInput) =>
      api<AssistantConfigDto>("/api/admin/assistant", { method: "PUT", body: input }),
    onSuccess: (config) => {
      qc.setQueryData(queryKeys.adminAssistant, config);
      // Every budget's status depends on the instance settings.
      void qc.invalidateQueries({
        predicate: (query) => query.queryKey[0] === "budgets" && query.queryKey[2] === "assistant",
      });
    },
  });
}

export function useRemoveAssistantConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/api/admin/assistant", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.adminAssistant }),
  });
}

export function useTestAssistant() {
  return useMutation({
    mutationFn: () =>
      api<{
        ok: boolean;
        reply: string;
        photos: { ok: boolean; message: string } | null;
      }>("/api/admin/assistant/test", {
        method: "POST",
        timeout: 150_000,
      }),
  });
}

export const assistantStatusQuery = (budgetId: string) =>
  queryOptions({
    queryKey: queryKeys.assistant(budgetId),
    queryFn: () => api<AssistantStatusDto>(`/api/budgets/${budgetId}/assistant`),
    staleTime: 60_000,
  });

export function useBudgetAssistantToggle(budgetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (assistantEnabled: boolean) =>
      api<BudgetDto>(`/api/budgets/${budgetId}`, { method: "PATCH", body: { assistantEnabled } }),
    onSuccess: (budget) => {
      qc.setQueryData(queryKeys.budget(budgetId), budget);
      void qc.invalidateQueries({ queryKey: queryKeys.assistant(budgetId) });
      void qc.invalidateQueries({ queryKey: auditKey(budgetId) });
    },
  });
}

/** Applies a proposal from the assistant (transactions or assignments). */
export function useApplyProposal(budgetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (proposal: AssistantProposal) =>
      api<AssistantApplyResultDto>(`/api/budgets/${budgetId}/assistant/apply`, {
        method: "POST",
        body: proposal,
      }),
    onSuccess: (_result, proposal) =>
      Promise.all([
        invalidateLedger(qc, budgetId),
        proposal.kind === "budget" &&
          qc.invalidateQueries({ queryKey: queryKeys.categories(budgetId) }),
      ]),
    onError: (error) => {
      if (error instanceof ApiError && error.code === "assignment_conflict") {
        return qc.invalidateQueries({ queryKey: budgetMonthsKey(budgetId) });
      }
    },
  });
}
