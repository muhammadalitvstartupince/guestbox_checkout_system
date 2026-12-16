-- AlterEnum
ALTER TYPE "chat_conversation_status" ADD VALUE 'waiting_for_agent';

-- AlterTable
ALTER TABLE "chat_conversations" ADD COLUMN     "handoff_requested_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "chatbot_settings" ADD COLUMN     "webhook_handoff_requested" TEXT;
