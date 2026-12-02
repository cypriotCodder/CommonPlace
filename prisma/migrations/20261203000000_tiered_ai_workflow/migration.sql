ALTER TABLE "AiRun" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'single';
ALTER TABLE "AiRun" ADD COLUMN "stage" TEXT NOT NULL DEFAULT 'single';
ALTER TABLE "AiRun" ADD COLUMN "generated" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AiRun" ADD COLUMN "targetCount" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "AiDiscovery" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "unitId" TEXT NOT NULL,
  "start" INTEGER NOT NULL,
  "end" INTEGER NOT NULL,
  "quote" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "priority" TEXT NOT NULL DEFAULT 'useful',
  "rank" INTEGER NOT NULL DEFAULT 0,
  "selected" BOOLEAN NOT NULL DEFAULT true,
  "status" TEXT NOT NULL DEFAULT 'discovered',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiDiscovery_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AiRun"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AiDiscovery_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "TextUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AiDiscovery_runId_unitId_start_end_key" ON "AiDiscovery"("runId", "unitId", "start", "end");
CREATE INDEX "AiDiscovery_runId_priority_rank_idx" ON "AiDiscovery"("runId", "priority", "rank");

ALTER TABLE "AiSuggestion" ADD COLUMN "discoveryId" TEXT REFERENCES "AiDiscovery"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "AiSuggestion_discoveryId_key" ON "AiSuggestion"("discoveryId");
