/** Manifiesto que acompaña a cada backup (`manifest.json`). No contiene credenciales. */
import type { TableStats } from "./pg";

export interface Manifest {
  version: 1;
  createdAt: string;
  database: string;
  dump: { file: string; bytes: number; sha256: string; serverVersion: string };
  tables: TableStats;
  checksums: boolean;
  bucket: { name: string; objects: number; bytes: number; downloaded: number } | null;
  durationMs: { dump: number; bucket: number };
}
