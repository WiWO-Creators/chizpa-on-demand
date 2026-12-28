-- El staff pasa a ser el rol `admin` del plugin admin de Better Auth.
UPDATE "user" SET "role" = 'admin' WHERE "is_staff" = true;--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "is_staff";