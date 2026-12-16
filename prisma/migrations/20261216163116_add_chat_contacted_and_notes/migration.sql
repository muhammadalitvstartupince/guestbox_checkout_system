-- AlterEnum
ALTER TYPE "chat_conversation_status" ADD VALUE 'contacted';

-- AlterTable
ALTER TABLE "chat_conversations" ADD COLUMN     "admin_notes" TEXT,
ADD COLUMN     "contacted_at" TIMESTAMP(3);
