ALTER TABLE "categories" ADD COLUMN "payment_account_id" uuid;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_payment_account_id_accounts_id_fk" FOREIGN KEY ("payment_account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_payment_account_id_unique" UNIQUE("payment_account_id");--> statement-breakpoint
-- Each existing on-budget card receives the same dedicated group and category as a new card.
INSERT INTO "category_groups" ("id", "budget_id", "name", "is_system")
SELECT "id", "budget_id", "name", true
FROM "accounts"
WHERE "type" = 'credit_card' AND "on_budget";
--> statement-breakpoint
INSERT INTO "categories" ("budget_id", "group_id", "name", "payment_account_id")
SELECT "budget_id", "id", "name", "id"
FROM "accounts"
WHERE "type" = 'credit_card' AND "on_budget";
