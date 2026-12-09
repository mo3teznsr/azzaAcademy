-- CreateEnum
CREATE TYPE "AiProvider" AS ENUM ('VERCEL', 'OPENROUTER', 'OPENCODE', 'OPENAI', 'ANTHROPIC', 'GOOGLE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "AiTask" AS ENUM ('CHAT', 'ASSISTANT', 'CRM_REPLY', 'EMBEDDING', 'OCR', 'GRADING');

-- CreateTable
CREATE TABLE "AiProviderCredential" (
    "id" TEXT NOT NULL,
    "provider" "AiProvider" NOT NULL,
    "label" TEXT NOT NULL,
    "baseUrl" TEXT,
    "encryptedKey" TEXT NOT NULL,
    "keyLast4" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastTestedAt" TIMESTAMP(3),
    "lastTestOk" BOOLEAN,
    "lastTestError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiProviderCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiModelAssignment" (
    "task" "AiTask" NOT NULL,
    "credentialId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "fallbackCredentialId" TEXT,
    "fallbackModel" TEXT,
    "inputPriceFilsPerM" INTEGER NOT NULL DEFAULT 0,
    "outputPriceFilsPerM" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiModelAssignment_pkey" PRIMARY KEY ("task")
);

-- CreateTable
CREATE TABLE "AiSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "monthlyBudgetFils" INTEGER,
    "userDailyRequests" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsage" (
    "id" TEXT NOT NULL,
    "task" "AiTask" NOT NULL,
    "credentialId" TEXT,
    "model" TEXT NOT NULL,
    "userId" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costFils" INTEGER NOT NULL DEFAULT 0,
    "ok" BOOLEAN NOT NULL,
    "error" TEXT,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiUsage_createdAt_idx" ON "AiUsage"("createdAt");

-- CreateIndex
CREATE INDEX "AiUsage_userId_createdAt_idx" ON "AiUsage"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "AiModelAssignment" ADD CONSTRAINT "AiModelAssignment_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "AiProviderCredential"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiModelAssignment" ADD CONSTRAINT "AiModelAssignment_fallbackCredentialId_fkey" FOREIGN KEY ("fallbackCredentialId") REFERENCES "AiProviderCredential"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "AiProviderCredential"("id") ON DELETE SET NULL ON UPDATE CASCADE;

