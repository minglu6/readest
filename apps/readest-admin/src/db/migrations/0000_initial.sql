CREATE TABLE IF NOT EXISTS "books" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "hash" text NOT NULL UNIQUE,
  "format" text NOT NULL,
  "title" text NOT NULL,
  "author" text,
  "file_key" text NOT NULL,
  "file_size" integer NOT NULL,
  "cover_key" text,
  "uploaded_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "book_metadata" (
  "book_id" uuid PRIMARY KEY NOT NULL,
  "category" text,
  "departments" text[],
  "secrecy_level" integer DEFAULT 0 NOT NULL,
  "required_roles" text[],
  "description" text,
  "published_at" timestamp
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_code" text NOT NULL,
  "book_id" uuid,
  "action" text NOT NULL,
  "details" jsonb,
  "ts" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "conversion_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "book_id" uuid NOT NULL,
  "target_format" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "worker_log" text,
  "started_at" timestamp,
  "finished_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_book_id_books_id_fk"
  FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_book_id_books_id_fk"
  FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "conversion_jobs" ADD CONSTRAINT "conversion_jobs_book_id_books_id_fk"
  FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;
