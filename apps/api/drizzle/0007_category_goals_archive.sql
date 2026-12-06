ALTER TABLE "categories" ADD COLUMN "goal_target" bigint;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "goal_month" text;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "archived_at" timestamp with time zone;