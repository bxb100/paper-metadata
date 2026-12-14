import type { QueryResult } from "@/store/types";
import type { ColumnMeta } from "@/lib/types/query";
import type { DataRow } from "./types";

export interface GridData {
  meta: ColumnMeta[];
  data: unknown[][];
}

/** Positional rows for the grid, in the result's column order. */
export function resultToGrid(result: QueryResult): GridData {
  const meta = result.columns.map((name, i) => ({ name, type: result.columnTypes[i] ?? "" }));
  const data = result.data.map((row) => result.columns.map((name) => row[name]));
  return { meta, data };
}

/** Grid data for plain row objects that carry no type information. */
export function rowsToGrid(rows: DataRow[], columns?: string[]): GridData {
  const names = columns ?? (rows[0] ? Object.keys(rows[0]) : []);
  return {
    meta: names.map((name) => ({ name, type: inferType(rows, name) })),
    data: rows.map((row) => names.map((name) => row[name])),
  };
}

/** Back from positional rows to row objects, for the exporters. */
export function gridToRows(meta: ColumnMeta[], data: unknown[][]): DataRow[] {
  return data.map((row) => {
    const out: DataRow = {};
    meta.forEach((column, i) => {
      out[column.name] = row[i];
    });
    return out;
  });
}

export interface ProjectedGrid extends GridData {
  indices: number[];
}

/**
 * Picks which columns start hidden from the manifest config. Never hides every
 * column — an explicit query for only a hidden column still displays it.
 */
export function resolveDefaultHiddenColumns(
  meta: ColumnMeta[],
  configuredHidden: readonly string[]
): Set<string> {
  if (configuredHidden.length === 0 || meta.length <= 1) return new Set();
  const configured = new Set(configuredHidden);
  const matched = meta.filter((col) => configured.has(col.name)).map((col) => col.name);
  if (matched.length === 0 || matched.length >= meta.length) return new Set();
  return new Set(matched);
}

/** Projects positional grid rows onto the columns not present in `hidden`. */
export function projectVisibleGrid(
  meta: ColumnMeta[],
  data: unknown[][],
  hidden: ReadonlySet<string>
): ProjectedGrid {
  const indices: number[] = [];
  for (let i = 0; i < meta.length; i++) {
    if (!hidden.has(meta[i].name)) indices.push(i);
  }
  if (indices.length === meta.length || indices.length === 0) {
    return {
      meta,
      data,
      indices: meta.map((_, i) => i),
    };
  }
  return {
    meta: indices.map((i) => meta[i]),
    data: data.map((row) => indices.map((i) => row[i])),
    indices,
  };
}

/**
 * Normalizes a `LIMIT pageSize + 1` probe query result into at most `pageSize`
 * display rows and whether another page exists.
 */
export function slicePageResult<T>(
  rows: T[],
  pageSize: number,
  truncated = false
): { rows: T[]; hasMore: boolean } {
  if (rows.length > pageSize) {
    return { rows: rows.slice(0, pageSize), hasMore: true };
  }
  return { rows, hasMore: Boolean(truncated) };
}

function inferType(rows: DataRow[], name: string): string {
  for (const row of rows) {
    const value = row[name];
    if (value === null || value === undefined) continue;
    if (typeof value === "number" || typeof value === "bigint") return "DOUBLE";
    if (typeof value === "boolean") return "BOOLEAN";
    if (value instanceof Date) return "TIMESTAMP";
    if (typeof value === "object") return "JSON";
    return "VARCHAR";
  }
  return "VARCHAR";
}
