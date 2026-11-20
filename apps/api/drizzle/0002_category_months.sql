CREATE TABLE "category_months" (
	"category_id" uuid NOT NULL,
	"month" text NOT NULL,
	"assigned" bigint NOT NULL,
	"version" uuid DEFAULT gen_random_uuid() NOT NULL,
	CONSTRAINT "category_months_category_id_month_pk" PRIMARY KEY("category_id","month")
);
--> statement-breakpoint
ALTER TABLE "category_months" ADD CONSTRAINT "category_months_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;