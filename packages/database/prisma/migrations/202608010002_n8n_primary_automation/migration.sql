ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'SIMULATED';

ALTER TABLE "conversations"
  ADD COLUMN "automation_generation" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "automation_state" TEXT NOT NULL DEFAULT 'main_menu',
  ADD COLUMN "selected_quantity" INTEGER,
  ADD COLUMN "selected_store" TEXT,
  ADD COLUMN "last_purchase_link" TEXT,
  ADD COLUMN "automation_metadata" JSONB;

ALTER TABLE "messages"
  ADD COLUMN "source_message_id" UUID,
  ADD COLUMN "response_id" TEXT,
  ADD COLUMN "automation_generation" INTEGER,
  ADD COLUMN "is_primary_response" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "simulated_at" TIMESTAMP(3);

ALTER TABLE "automation_events"
  ADD COLUMN "source_message_id" UUID,
  ADD COLUMN "workflow_id" TEXT,
  ADD COLUMN "execution_id" TEXT,
  ADD COLUMN "intent" TEXT,
  ADD COLUMN "decision_type" TEXT,
  ADD COLUMN "result" TEXT,
  ADD COLUMN "duration_ms" INTEGER,
  ADD COLUMN "metadata" JSONB;

CREATE UNIQUE INDEX "messages_response_id_key"
  ON "messages"("response_id");

CREATE UNIQUE INDEX "messages_one_primary_response_per_source_key"
  ON "messages"("workspace_id", "conversation_id", "source_message_id")
  WHERE "source_message_id" IS NOT NULL AND "is_primary_response" = true;

CREATE INDEX "messages_workspace_id_source_message_id_idx"
  ON "messages"("workspace_id", "source_message_id");

CREATE INDEX "automation_events_workflow_id_execution_id_idx"
  ON "automation_events"("workflow_id", "execution_id");

ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_selected_quantity_check"
  CHECK ("selected_quantity" IS NULL OR "selected_quantity" IN (1, 2, 3, 4, 5, 6, 9, 12));

ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_selected_store_check"
  CHECK ("selected_store" IS NULL OR "selected_store" IN ('SITE', 'MERCADO_LIVRE', 'SHOPEE'));

ALTER TABLE "messages"
  ADD CONSTRAINT "messages_source_message_id_fkey"
  FOREIGN KEY ("source_message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
