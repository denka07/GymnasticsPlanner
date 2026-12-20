CREATE TABLE "organization_seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"first_week" date NOT NULL,
	"last_week" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_seasons_week_order_check" CHECK ("organization_seasons"."last_week" >= "organization_seasons"."first_week")
);
--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "organization_season_id" uuid;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "inherits_weeks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_seasons" ADD CONSTRAINT "organization_seasons_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "organization_seasons_organization_id_idx" ON "organization_seasons" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_organization_season_id_organization_seasons_id_fk" FOREIGN KEY ("organization_season_id") REFERENCES "public"."organization_seasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seasons_organization_season_id_idx" ON "seasons" USING btree ("organization_season_id");--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_group_id_organization_season_id_unique" UNIQUE("group_id","organization_season_id");--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_inherits_weeks_check" CHECK (not "seasons"."inherits_weeks" or "seasons"."organization_season_id" is not null);