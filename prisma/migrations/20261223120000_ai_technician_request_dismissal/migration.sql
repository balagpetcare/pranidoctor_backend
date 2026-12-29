-- Per-technician dismissal of an open AI service request.
-- Additive only: new table, no existing column or enum value touched.
CREATE TABLE "AiServiceRequestDismissal" (
    "id" TEXT NOT NULL,
    "aiServiceRequestId" TEXT NOT NULL,
    "aiTechnicianId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiServiceRequestDismissal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiServiceRequestDismissal_aiServiceRequestId_aiTechnicianId_key"
    ON "AiServiceRequestDismissal"("aiServiceRequestId", "aiTechnicianId");

CREATE INDEX "AiServiceRequestDismissal_aiTechnicianId_idx"
    ON "AiServiceRequestDismissal"("aiTechnicianId");

ALTER TABLE "AiServiceRequestDismissal"
    ADD CONSTRAINT "AiServiceRequestDismissal_aiServiceRequestId_fkey"
    FOREIGN KEY ("aiServiceRequestId") REFERENCES "AiServiceRequest"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AiServiceRequestDismissal"
    ADD CONSTRAINT "AiServiceRequestDismissal_aiTechnicianId_fkey"
    FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
