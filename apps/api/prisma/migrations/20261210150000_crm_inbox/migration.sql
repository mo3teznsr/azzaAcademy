-- CreateEnum
CREATE TYPE "CrmChannel" AS ENUM ('WEBSITE', 'WHATSAPP', 'MESSENGER', 'INSTAGRAM');

-- CreateEnum
CREATE TYPE "CrmStage" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'DEMO', 'ENROLLED', 'LOST');

-- CreateEnum
CREATE TYPE "CrmConversationStatus" AS ENUM ('OPEN', 'PENDING', 'CLOSED');

-- CreateEnum
CREATE TYPE "CrmDirection" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "CrmAuthor" AS ENUM ('CONTACT', 'AGENT', 'AI', 'SYSTEM');

-- CreateEnum
CREATE TYPE "CrmMessageStatus" AS ENUM ('RECEIVED', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED');

-- CreateTable
CREATE TABLE "CrmContact" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "email" TEXT,
    "phone" TEXT,
    "userId" TEXT,
    "stage" "CrmStage" NOT NULL DEFAULT 'NEW',
    "source" TEXT NOT NULL DEFAULT '',
    "score" INTEGER NOT NULL DEFAULT 0,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "locale" TEXT,
    "lastMessageAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmIdentity" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "channel" "CrmChannel" NOT NULL,
    "externalId" TEXT NOT NULL,
    "displayName" TEXT,

    CONSTRAINT "CrmIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmConversation" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "identityId" TEXT NOT NULL,
    "channel" "CrmChannel" NOT NULL,
    "status" "CrmConversationStatus" NOT NULL DEFAULT 'OPEN',
    "assigneeId" TEXT,
    "unread" INTEGER NOT NULL DEFAULT 0,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastInboundAt" TIMESTAMP(3),
    "visitorTokenHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "direction" "CrmDirection" NOT NULL,
    "author" "CrmAuthor" NOT NULL,
    "authorId" TEXT,
    "body" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "externalId" TEXT,
    "status" "CrmMessageStatus" NOT NULL DEFAULT 'RECEIVED',
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmNote" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmCannedReply" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmCannedReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrmContact_stage_idx" ON "CrmContact"("stage");

-- CreateIndex
CREATE INDEX "CrmContact_lastMessageAt_idx" ON "CrmContact"("lastMessageAt");

-- CreateIndex
CREATE INDEX "CrmContact_userId_idx" ON "CrmContact"("userId");

-- CreateIndex
CREATE INDEX "CrmContact_email_idx" ON "CrmContact"("email");

-- CreateIndex
CREATE INDEX "CrmIdentity_contactId_idx" ON "CrmIdentity"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "CrmIdentity_channel_externalId_key" ON "CrmIdentity"("channel", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "CrmConversation_visitorTokenHash_key" ON "CrmConversation"("visitorTokenHash");

-- CreateIndex
CREATE INDEX "CrmConversation_status_lastMessageAt_idx" ON "CrmConversation"("status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "CrmConversation_contactId_idx" ON "CrmConversation"("contactId");

-- CreateIndex
CREATE INDEX "CrmConversation_assigneeId_idx" ON "CrmConversation"("assigneeId");

-- CreateIndex
CREATE UNIQUE INDEX "CrmMessage_externalId_key" ON "CrmMessage"("externalId");

-- CreateIndex
CREATE INDEX "CrmMessage_conversationId_createdAt_idx" ON "CrmMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "CrmNote_contactId_createdAt_idx" ON "CrmNote"("contactId", "createdAt");

-- AddForeignKey
ALTER TABLE "CrmIdentity" ADD CONSTRAINT "CrmIdentity_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CrmContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmConversation" ADD CONSTRAINT "CrmConversation_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CrmContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmMessage" ADD CONSTRAINT "CrmMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "CrmConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmNote" ADD CONSTRAINT "CrmNote_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CrmContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

