-- AlterTable
ALTER TABLE "CrmConversation" ADD COLUMN     "aiDraft" TEXT,
ADD COLUMN     "aiPaused" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "handoffReason" TEXT;

-- CreateTable
CREATE TABLE "CrmAgentSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "modes" JSONB NOT NULL DEFAULT '{}',
    "instructions" TEXT NOT NULL DEFAULT '',
    "allowedCoupons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "handoffKeywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "maxRepliesPerHour" INTEGER NOT NULL DEFAULT 8,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmAgentSettings_pkey" PRIMARY KEY ("id")
);

