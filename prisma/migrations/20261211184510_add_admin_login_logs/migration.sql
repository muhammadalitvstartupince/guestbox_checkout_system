-- CreateTable
CREATE TABLE "admin_login_logs" (
    "id" UUID NOT NULL,
    "admin_user_id" UUID,
    "email" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "nonce" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_login_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_login_logs_nonce_event_idx" ON "admin_login_logs"("nonce", "event");

-- CreateIndex
CREATE INDEX "admin_login_logs_email_event_created_at_idx" ON "admin_login_logs"("email", "event", "created_at");

-- AddForeignKey
ALTER TABLE "admin_login_logs" ADD CONSTRAINT "admin_login_logs_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
