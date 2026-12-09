-- CreateEnum
CREATE TYPE "KnowledgeKind" AS ENUM ('LESSON', 'COURSE', 'BLOG', 'MATERIAL', 'ARTICLE', 'FILE');

-- CreateEnum
CREATE TYPE "KnowledgeVisibility" AS ENUM ('PUBLIC', 'COURSE', 'STAFF', 'ADMIN');

-- CreateEnum
CREATE TYPE "KnowledgeStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "KnowledgeSource" (
    "id" TEXT NOT NULL,
    "kind" "KnowledgeKind" NOT NULL,
    "refId" TEXT,
    "title" TEXT NOT NULL,
    "courseId" TEXT,
    "visibility" "KnowledgeVisibility" NOT NULL,
    "body" TEXT,
    "fileUrl" TEXT,
    "fileName" TEXT,
    "status" "KnowledgeStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "contentHash" TEXT,
    "embeddingModel" TEXT,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "sourceUpdatedAt" TIMESTAMP(3),
    "indexedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeChunk" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "ord" INTEGER NOT NULL,
    "heading" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "tokenCount" INTEGER NOT NULL,
    "embedding" REAL[],
    "embeddingModel" TEXT,
    "courseId" TEXT,
    "visibility" "KnowledgeVisibility" NOT NULL,

    CONSTRAINT "KnowledgeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KnowledgeSource_status_updatedAt_idx" ON "KnowledgeSource"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "KnowledgeSource_courseId_idx" ON "KnowledgeSource"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeSource_kind_refId_key" ON "KnowledgeSource"("kind", "refId");

-- CreateIndex
CREATE INDEX "KnowledgeChunk_sourceId_ord_idx" ON "KnowledgeChunk"("sourceId", "ord");

-- CreateIndex
CREATE INDEX "KnowledgeChunk_visibility_courseId_idx" ON "KnowledgeChunk"("visibility", "courseId");

-- CreateIndex
CREATE INDEX "KnowledgeChunk_embeddingModel_idx" ON "KnowledgeChunk"("embeddingModel");

-- AddForeignKey
ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "KnowledgeSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Search form of Arabic text: drop vowel marks and tatweel, one alef, ى→ي, ة→ه, Persian yeh/keheh → Arabic, and strip the
-- article prefixes (ال، وال، بال، فال، كال، لل) so "الاسترداد" matches "استرداد". translate() deletes characters that have
-- no counterpart in its third argument. Mirrors normalizeArabicForSearch().
CREATE OR REPLACE FUNCTION knowledge_normalize(t text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT regexp_replace(translate(t, 'أإآٱىةیکًٌٍَُِّْٰـ', 'اااايهيك'), '(^|[^ء-ي])(وبال|وكال|ولل|فبال|وال|فال|بال|كال|لل|ال)([ء-ي]{2,})', '\1\3', 'g')
$$;

-- Full-text search over heading + text. `simple` (no stemming) works for Arabic and English alike.
ALTER TABLE "KnowledgeChunk" ADD COLUMN "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('simple', knowledge_normalize(coalesce("heading", '') || ' ' || "text"))) STORED;
CREATE INDEX "KnowledgeChunk_tsv_idx" ON "KnowledgeChunk" USING GIN ("tsv");

-- Dot product of two REAL[] (cosine for unit vectors). IMMUTABLE + PARALLEL SAFE so the planner can use it freely.
CREATE OR REPLACE FUNCTION knowledge_dot(a real[], b real[]) RETURNS double precision
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT sum(x * y)::double precision FROM unnest(a, b) AS t(x, y)
$$;
