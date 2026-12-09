/**
 * Shared helpers for the S1a measurement scripts: sizes, compression and a small
 * reproducible benchmark harness. Pure local computation; no network, no database.
 */
import { brotliCompressSync, gzipSync, constants } from "node:zlib";
import { cpus, totalmem, type as osType, release } from "node:os";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export type Sizes = {
  /** UTF-16 code units of the serialized JSON: what Zod `.max()` counts. */
  chars: number;
  /** UTF-8 bytes: what the database and `checkPayload` count. */
  bytes: number;
  bytesPerChar: number;
  /** Transport-only. Never a database storage figure. */
  gzipBytes: number;
  brotliBytes: number;
};

export function measure(value: unknown): Sizes {
  const json = JSON.stringify(value) ?? "";
  const buffer = Buffer.from(json, "utf8");
  return {
    chars: json.length,
    bytes: buffer.byteLength,
    bytesPerChar: Number(
      (buffer.byteLength / Math.max(1, json.length)).toFixed(4),
    ),
    gzipBytes: gzipSync(buffer, { level: 9 }).byteLength,
    brotliBytes: brotliCompressSync(buffer, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).byteLength,
  };
}

export function utf8Bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
}

export function percentOf(bytes: number, limit: number): number {
  return Number(((bytes / limit) * 100).toFixed(2));
}

/* ---------------------------------------------------------------- benchmark */

export type BenchmarkResult = {
  name: string;
  group: string;
  /** Operations performed per timed sample. */
  batch: number;
  samples: number;
  warmupBatches: number;
  /** Nanoseconds per single operation. */
  p50Ns: number;
  p95Ns: number;
  p99Ns: number;
  minNs: number;
  meanNs: number;
  opsPerSecond: number;
  /** Result of one call, kept so a mistaken no-op benchmark is visible. */
  checksum: string;
};

function percentile(sorted: number[], fraction: number): number {
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(fraction * sorted.length) - 1),
  );
  return sorted[index];
}

export type BenchmarkOptions = {
  /** Operations per timed sample; raise it for very fast functions. */
  batch?: number;
  samples?: number;
  warmupBatches?: number;
};

/**
 * Run `operation` with warm-up, repeated samples and percentile reporting.
 * Timings are local CPU timings on one machine and are not Production latency.
 */
export function benchmark(
  group: string,
  name: string,
  operation: () => unknown,
  options: BenchmarkOptions = {},
): BenchmarkResult {
  const batch = options.batch ?? 1;
  const samples = options.samples ?? 50;
  const warmupBatches = options.warmupBatches ?? 10;
  let sink: unknown;
  for (let w = 0; w < warmupBatches; w++)
    for (let i = 0; i < batch; i++) sink = operation();
  const checksum = summarize(sink);
  const perOperation: number[] = [];
  for (let s = 0; s < samples; s++) {
    const started = process.hrtime.bigint();
    for (let i = 0; i < batch; i++) sink = operation();
    const elapsed = Number(process.hrtime.bigint() - started);
    perOperation.push(elapsed / batch);
  }
  void sink;
  const sorted = [...perOperation].sort((a, b) => a - b);
  const mean = perOperation.reduce((a, b) => a + b, 0) / perOperation.length;
  const round = (value: number) => Number(value.toFixed(1));
  return {
    name,
    group,
    batch,
    samples,
    warmupBatches,
    p50Ns: round(percentile(sorted, 0.5)),
    p95Ns: round(percentile(sorted, 0.95)),
    p99Ns: round(percentile(sorted, 0.99)),
    minNs: round(sorted[0]),
    meanNs: round(mean),
    opsPerSecond: Math.round(1e9 / percentile(sorted, 0.5)),
    checksum,
  };
}

function summarize(value: unknown): string {
  if (value === undefined) return "undefined";
  const json = JSON.stringify(value) ?? String(value);
  return `${json.length} chars`;
}

/* -------------------------------------------------------------- environment */

export function environment() {
  const cores = cpus();
  return {
    recordedAt: new Date().toISOString(),
    node: process.version,
    v8: process.versions.v8,
    platform: process.platform,
    arch: process.arch,
    os: `${osType()} ${release()}`,
    cpuModel: cores[0]?.model ?? "unknown",
    cpuCount: cores.length,
    totalMemoryBytes: totalmem(),
    note: "Local developer machine. These are CPU timings of pure functions, not Production request latency.",
  };
}

export function writeResult(relativePath: string, value: unknown): string {
  const path = join(repoRoot, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return relativePath;
}

export function table(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return "(no rows)";
  const columns = Object.keys(rows[0]);
  const width = Object.fromEntries(
    columns.map((column) => [
      column,
      Math.max(
        column.length,
        ...rows.map((row) => String(row[column] ?? "").length),
      ),
    ]),
  );
  const line = (cells: string[]) =>
    cells.map((cell, index) => cell.padEnd(width[columns[index]])).join("  ");
  return [
    line(columns),
    line(columns.map((column) => "-".repeat(width[column]))),
    ...rows.map((row) =>
      line(columns.map((column) => String(row[column] ?? ""))),
    ),
  ].join("\n");
}
