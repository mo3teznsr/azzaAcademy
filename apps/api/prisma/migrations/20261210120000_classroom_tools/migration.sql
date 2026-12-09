-- CreateEnum
CREATE TYPE "ClassPollStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "SessionRecapStatus" AS ENUM ('WAITING', 'PENDING', 'PROCESSING', 'READY', 'FAILED', 'SKIPPED');

-- AlterEnum
ALTER TYPE "AiTask" ADD VALUE 'TRANSCRIPTION';

-- AlterTable
ALTER TABLE "live_session" ADD COLUMN     "audioEgressId" TEXT;

-- CreateTable
CREATE TABLE "ClassPoll" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "anonymous" BOOLEAN NOT NULL DEFAULT true,
    "status" "ClassPollStatus" NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "ClassPoll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassPollVote" (
    "pollId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "optionIndex" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassPollVote_pkey" PRIMARY KEY ("pollId","userId")
);

-- CreateTable
CREATE TABLE "SessionRecap" (
    "sessionId" TEXT NOT NULL,
    "status" "SessionRecapStatus" NOT NULL DEFAULT 'WAITING',
    "audioUrl" TEXT,
    "transcript" TEXT,
    "summary" TEXT,
    "keyPoints" JSONB,
    "announcementId" TEXT,
    "quizId" TEXT,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SessionRecap_pkey" PRIMARY KEY ("sessionId")
);

-- CreateIndex
CREATE INDEX "ClassPoll_sessionId_createdAt_idx" ON "ClassPoll"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "SessionRecap_status_updatedAt_idx" ON "SessionRecap"("status", "updatedAt");

-- AddForeignKey
ALTER TABLE "ClassPollVote" ADD CONSTRAINT "ClassPollVote_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "ClassPoll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

