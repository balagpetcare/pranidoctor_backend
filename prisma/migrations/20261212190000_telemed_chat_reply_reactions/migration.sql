-- Chat replies, forwarded flag and emoji reactions for telemedicine chat.
-- Additive only: two new columns with defaults on TelemedMessage and one new table. No existing data is changed.
ALTER TABLE "TelemedMessage" ADD COLUMN "replyToId" TEXT;
ALTER TABLE "TelemedMessage" ADD COLUMN "forwarded" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "TelemedMessageReaction" (
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedMessageReaction_pkey" PRIMARY KEY ("messageId","userId")
);

ALTER TABLE "TelemedMessageReaction"
  ADD CONSTRAINT "TelemedMessageReaction_messageId_fkey"
  FOREIGN KEY ("messageId") REFERENCES "TelemedMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
