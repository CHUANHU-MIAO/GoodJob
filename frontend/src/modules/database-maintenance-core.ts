/**
 * 数据库维护 / MySQL 导入通用工具与类型。
 *
 * 批次3：原位于 modules/exams.ts（在线考试模块已处置删除），被保留模块复用的
 * 通用工具与类型逐字迁入本文件，语义保持不变。
 */
import { type MysqlDumpPlan } from "../mysql-dump-import";
import { qs } from "./shared";

export function rowValue(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    if (row[key] != null && String(row[key]).trim()) return row[key];
  }
  return "";
}

export interface MysqlImportSelection {
  file: File;
  plan: MysqlDumpPlan;
  sha256: string;
}

export interface DatabaseMaintenanceEvent {
  id: string;
  at: string;
  level: "info" | "success" | "warning" | "error";
  stage: string;
  table: string;
  message: string;
}

export interface DatabaseTableStat {
  status?: "pending" | "running" | "completed" | "failed";
  total?: number;
  rows?: number;
  imported?: number;
  skipped?: number;
  failed?: number;
  bytes?: number;
}

export interface DatabaseMaintenanceJob {
  id: string;
  type: "migration" | "backup";
  status: "running" | "queued" | "completed" | "failed" | "cancelled" | "expired";
  phase: string;
  currentTable: string;
  totalTables: number;
  processedTables: number;
  totalRows?: number;
  processedRows?: number;
  importedRows?: number;
  skippedRows?: number;
  failedRows?: number;
  estimatedRows?: number;
  fileName: string;
  fileSize: number;
  fileSha256: string;
  errorMessage: string;
  tableStats: Record<string, DatabaseTableStat>;
  events: DatabaseMaintenanceEvent[];
  createdAt: string;
  completedAt: string;
}

export interface DatabaseMaintenanceStatus {
  store: string;
  migration: { enabled: boolean; sourceStoredOnServer: boolean; maxFileSize: number; maxBatchRows: number };
  backup: { enabled: boolean; retentionDays: number; reason: string };
  latest: (DatabaseMaintenanceJob & { type: "migration" | "backup" }) | null;
}

export function mysqlImportHeaders() {
  return { "x-database-import-token": qs<HTMLInputElement>("#mysqlImportToken")?.value.trim() || "" };
}

export function formatFileSize(value: number) {
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${value} B`;
}

export function setMysqlImportProgress(processed: number, total: number, text: string, indeterminate = false) {
  const percent = total ? Math.min(100, Math.round(processed / total * 100)) : 0;
  const bar = qs<HTMLElement>("#mysqlImportProgressBar");
  const track = bar?.parentElement;
  if (bar) bar.style.width = `${percent}%`;
  track?.classList.toggle("is-indeterminate", indeterminate);
  const label = qs<HTMLElement>("#mysqlImportProgressText");
  const percentLabel = qs<HTMLElement>("#mysqlImportProgressPercent");
  if (label) label.textContent = text;
  if (percentLabel) percentLabel.textContent = indeterminate ? "进行中" : `${percent}%`;
}

export function databaseJobStatusLabel(status: DatabaseMaintenanceJob["status"]) {
  return ({ queued: "等待执行", running: "执行中", completed: "已完成", failed: "执行失败", cancelled: "已取消", expired: "已清理" } as Record<DatabaseMaintenanceJob["status"], string>)[status];
}

export function databaseJobTypeLabel(type: DatabaseMaintenanceJob["type"]) {
  return type === "backup" ? "本地备份" : "数据迁移";
}
