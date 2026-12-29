-- CreateTable
CREATE TABLE "community_restrictions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "lifted_at" TIMESTAMP(3),
    "lifted_by" TEXT,
    "lift_reason" TEXT,

    CONSTRAINT "community_restrictions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "community_restrictions_user_id_lifted_at_idx" ON "community_restrictions"("user_id", "lifted_at");

-- CreateIndex
CREATE INDEX "community_restrictions_lifted_at_expires_at_idx" ON "community_restrictions"("lifted_at", "expires_at");

-- CreateIndex
CREATE INDEX "community_restrictions_created_at_idx" ON "community_restrictions"("created_at");
