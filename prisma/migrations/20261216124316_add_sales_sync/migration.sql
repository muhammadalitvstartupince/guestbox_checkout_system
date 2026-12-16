-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "sales_synced_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "sales_sync_settings" (
    "id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_sync_settings_pkey" PRIMARY KEY ("id")
);
