import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { works } from "../drizzle/schema";

export type WorkSnapshot = Pick<typeof works.$inferSelect, "id" | "revision" | "updatedAt" | "status">;
export const PROCESSING_LEASE_MS = 180_000;

export function assertWorkIdle(work: WorkSnapshot) {
  if (work.status === "processing" && work.updatedAt > Date.now() - PROCESSING_LEASE_MS) {
    throw new TRPCError({ code: "CONFLICT", message: "作品正在识别或生成，请完成后再修改或重试" });
  }
}

// Compare the entire snapshot, not just the caption revision: metadata edits do not
// create a caption version. The monotonic timestamp also handles same-ms writes.
export function snapshotWhere(work: WorkSnapshot) {
  return and(eq(works.id, work.id), eq(works.revision, work.revision), eq(works.updatedAt, work.updatedAt), eq(works.status, work.status));
}
export function nextWorkTime(work: Pick<WorkSnapshot, "updatedAt">) {
  return Math.max(Date.now(), work.updatedAt + 1);
}
export function requireWorkUpdate(affectedRows: number) {
  if (affectedRows !== 1) {
    throw new TRPCError({ code: "CONFLICT", message: "作品正在处理或已更新，请刷新后再试，避免覆盖修改" });
  }
}
