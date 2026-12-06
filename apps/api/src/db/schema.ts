import { ACCOUNT_TYPES, CLEARED_STATUSES, type RecurrenceInterval } from "@envelopr/shared";
import { type SQL, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  char,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ---------------------------------------------------------------------------
// Auth tables (shape required by better-auth)
// ---------------------------------------------------------------------------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  isInstanceAdmin: boolean("is_instance_admin").notNull().default(false),
  ...timestamps,
});

export const passkey = pgTable(
  "passkey",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull().unique(),
    counter: bigint("counter", { mode: "number" }).notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: timestamp("created_at", { withTimezone: true }),
    aaguid: text("aaguid"),
  },
  (t) => [index("passkey_user_id_idx").on(t.userId)],
);

export const twoFactor = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (t) => [index("two_factor_user_id_idx").on(t.userId)],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    ...timestamps,
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// ---------------------------------------------------------------------------
// Instance
// ---------------------------------------------------------------------------

export const invites = pgTable("invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  token: text("token").notNull().unique(),
  /** When set, only this email may use the invite. */
  email: text("email"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  usedBy: text("used_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Instance-wide settings edited in the admin panel, one JSON value per key. */
export const instanceSettings = pgTable("instance_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

// ---------------------------------------------------------------------------
// Budgets & permissions
// ---------------------------------------------------------------------------

/** Keep in sync with BUDGET_ROLES in @envelopr/shared (checked by a test). */
export const budgetRole = pgEnum("budget_role", ["viewer", "editor", "owner"]);

export const budgets = pgTable("budgets", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  currency: char("currency", { length: 3 }).notNull(),
  /** The owner allowed sending this budget's data to the instance's AI assistant. */
  assistantEnabled: boolean("assistant_enabled").notNull().default(false),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  ...timestamps,
});

export const budgetMembers = pgTable(
  "budget_members",
  {
    budgetId: uuid("budget_id")
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: budgetRole("role").notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.budgetId, t.userId] }),
    index("budget_members_user_id_idx").on(t.userId),
  ],
);

// ---------------------------------------------------------------------------
// Accounts, categories, payees, transactions
// ---------------------------------------------------------------------------

/** Money in minor units. JS numbers are exact up to 2^53, far beyond household amounts. */
const money = (name: string) => bigint(name, { mode: "number" });

const lower = (column: AnyPgColumn): SQL => sql`lower(${column})`;

export const accountType = pgEnum("account_type", ACCOUNT_TYPES);
export const clearedStatus = pgEnum("cleared_status", CLEARED_STATUSES);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetId: uuid("budget_id")
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: accountType("type").notNull(),
    /** Budget (on) vs tracking (off) account. Fixed at creation. */
    onBudget: boolean("on_budget").notNull(),
    closed: boolean("closed").notNull().default(false),
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
    lastReconciledAt: timestamp("last_reconciled_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("accounts_budget_id_idx").on(t.budgetId)],
);

export const categoryGroups = pgTable(
  "category_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetId: uuid("budget_id")
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hidden: boolean("hidden").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    /** The built-in "Inflow" group holding Ready to Assign. */
    isSystem: boolean("is_system").notNull().default(false),
    ...timestamps,
  },
  (t) => [index("category_groups_budget_id_idx").on(t.budgetId)],
);

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetId: uuid("budget_id")
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    groupId: uuid("group_id")
      .notNull()
      .references(() => categoryGroups.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hidden: boolean("hidden").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    note: text("note"),
    monthlyGoal: bigint("monthly_goal", { mode: "number" }),
    /** A total to reach by goalMonth (e.g. Christmas); excludes monthlyGoal. */
    goalTarget: bigint("goal_target", { mode: "number" }),
    goalMonth: text("goal_month"),
    /** Finished one-off categories (events): out of the budget and pickers, kept for reports. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    paymentAccountId: uuid("payment_account_id")
      .unique()
      .references(() => accounts.id, { onDelete: "cascade" }),
    /** "inflow" for Ready to Assign; null for user categories. */
    systemKind: text("system_kind"),
    ...timestamps,
  },
  (t) => [
    index("categories_budget_id_idx").on(t.budgetId),
    index("categories_group_id_idx").on(t.groupId),
    uniqueIndex("categories_budget_system_kind_uq")
      .on(t.budgetId, t.systemKind)
      .where(sql`${t.systemKind} is not null`),
  ],
);

export const categoryMonths = pgTable(
  "category_months",
  {
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    assigned: bigint("assigned", { mode: "number" }).notNull(),
    version: uuid("version").notNull().defaultRandom(),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.month] })],
);

export const payees = pgTable(
  "payees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetId: uuid("budget_id")
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** "starting_balance" | "reconciliation" for app-created payees. */
    systemKind: text("system_kind"),
    lastCategoryId: uuid("last_category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("payees_budget_name_uq")
      .on(t.budgetId, lower(t.name))
      .where(sql`${t.systemKind} is null`),
    uniqueIndex("payees_budget_system_kind_uq")
      .on(t.budgetId, t.systemKind)
      .where(sql`${t.systemKind} is not null`),
  ],
);

export const schedules = pgTable(
  "schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetId: uuid("budget_id")
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
    amount: money("amount").notNull(),
    payeeName: text("payee_name"),
    memo: text("memo"),
    startDate: date("start_date", { mode: "string" }).notNull(),
    nextDate: date("next_date", { mode: "string" }).notNull(),
    interval: text("interval").$type<RecurrenceInterval>().notNull(),
    enabled: boolean("enabled").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index("schedules_budget_idx").on(t.budgetId),
    index("schedules_due_idx").on(t.nextDate).where(sql`${t.enabled}`),
  ],
);

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetId: uuid("budget_id")
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    /** Negative = outflow, positive = inflow. */
    amount: money("amount").notNull(),
    payeeId: uuid("payee_id").references(() => payees.id, { onDelete: "set null" }),
    /** Null for split parents, uncategorised transactions and on-budget transfers. */
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
    memo: text("memo"),
    cleared: clearedStatus("cleared").notNull().default("uncleared"),
    /** Transfers: the other account and the mirrored transaction. */
    transferAccountId: uuid("transfer_account_id").references(() => accounts.id, {
      onDelete: "set null",
    }),
    transferTransactionId: uuid("transfer_transaction_id").references(
      (): AnyPgColumn => transactions.id,
      { onDelete: "set null" },
    ),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    /** "manual", "csv", or "scheduled". */
    source: text("source").notNull().default("manual"),
    /** Identifier from the import source, used for de-duplication. */
    importId: text("import_id"),
    ...timestamps,
  },
  (t) => [
    index("transactions_account_date_idx").on(t.accountId, t.date),
    index("transactions_budget_date_idx").on(t.budgetId, t.date),
    index("transactions_category_id_idx").on(t.categoryId),
    index("transactions_payee_id_idx").on(t.payeeId),
    uniqueIndex("transactions_account_import_id_uq")
      .on(t.accountId, t.importId)
      .where(sql`${t.importId} is not null`),
  ],
);

export const subtransactions = pgTable(
  "subtransactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
    amount: money("amount").notNull(),
    memo: text("memo"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    index("subtransactions_transaction_id_idx").on(t.transactionId),
    index("subtransactions_category_id_idx").on(t.categoryId),
  ],
);

// ---------------------------------------------------------------------------
// Audit log — who changed what (important for shared budgets)
// ---------------------------------------------------------------------------

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetId: uuid("budget_id").references(() => budgets.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_budget_created_idx").on(t.budgetId, t.createdAt)],
);
