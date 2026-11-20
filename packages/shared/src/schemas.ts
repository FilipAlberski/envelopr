import { z } from "zod";
import { isValidCurrency } from "./money.ts";
import { BUDGET_ROLES } from "./roles.ts";

export const passwordSchema = z
  .string()
  .min(10, "Hasło musi mieć co najmniej 10 znaków")
  .max(256, "Hasło jest za długie");

export const emailSchema = z.email("Nieprawidłowy adres email").max(254).toLowerCase();

export const nameSchema = z.string().trim().min(1, "Podaj imię").max(80);

export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  /** Required unless this is the very first user of the instance or open registration is on. */
  inviteToken: z.string().min(1).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Podaj hasło"),
  rememberMe: z.boolean().optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isValidCurrency, "Nieznana waluta (użyj kodu ISO 4217, np. PLN)");

export const budgetRoleSchema = z.enum(BUDGET_ROLES);

export const createBudgetSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę budżetu").max(100),
  currency: currencySchema.default("PLN"),
});
export type CreateBudgetInput = z.infer<typeof createBudgetSchema>;

export const updateBudgetSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
});
export type UpdateBudgetInput = z.infer<typeof updateBudgetSchema>;

export const addMemberSchema = z.object({
  email: emailSchema,
  role: budgetRoleSchema,
});
export type AddMemberInput = z.infer<typeof addMemberSchema>;

export const updateMemberSchema = z.object({
  role: budgetRoleSchema,
});
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const createInviteSchema = z.object({
  /** Optional: lock the invite to a specific email address. */
  email: emailSchema.optional(),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const adminResetPasswordSchema = z.object({
  newPassword: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});
