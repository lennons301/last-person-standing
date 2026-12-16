ALTER TYPE "public"."payment_status" ADD VALUE 'waived';--> statement-breakpoint
ALTER TABLE "game" ADD COLUMN "rolled_over_from_game_id" uuid;--> statement-breakpoint
ALTER TABLE "game" ADD CONSTRAINT "game_rolled_over_from_game_id_game_id_fk" FOREIGN KEY ("rolled_over_from_game_id") REFERENCES "public"."game"("id") ON DELETE no action ON UPDATE no action;