import { describe, it, expect } from "vitest";
import { projectVisibleGrid, resolveDefaultHiddenColumns, slicePageResult } from "../gridData";
import type { ColumnMeta } from "@/lib/types/query";

const cols = (...names: string[]): ColumnMeta[] => names.map((name) => ({ name, type: "VARCHAR" }));

describe("resolveDefaultHiddenColumns", () => {
  it("matches configured hidden columns present in meta", () => {
    const hidden = resolveDefaultHiddenColumns(cols("url", "title", "emails_encrypted", "doi"), [
      "emails_encrypted",
      "missing",
    ]);
    expect([...hidden]).toEqual(["emails_encrypted"]);
  });

  it("never hides every column when only configured hidden columns were selected", () => {
    const hidden = resolveDefaultHiddenColumns(cols("emails_encrypted"), ["emails_encrypted"]);
    expect(hidden.size).toBe(0);
  });

  it("returns empty set when nothing is configured", () => {
    const hidden = resolveDefaultHiddenColumns(cols("url", "title"), []);
    expect(hidden.size).toBe(0);
  });
});

describe("projectVisibleGrid", () => {
  it("drops hidden columns and aligns data positions", () => {
    const meta = cols("url", "emails_encrypted", "doi");
    const data = [
      ["https://a", "enc1", "10.1"],
      ["https://b", "enc2", "10.2"],
    ];
    const projected = projectVisibleGrid(meta, data, new Set(["emails_encrypted"]));

    expect(projected.meta.map((c) => c.name)).toEqual(["url", "doi"]);
    expect(projected.indices).toEqual([0, 2]);
    expect(projected.data).toEqual([
      ["https://a", "10.1"],
      ["https://b", "10.2"],
    ]);
  });

  it("returns input untouched when hidden set is empty or matches nothing", () => {
    const meta = cols("url", "doi");
    const data = [["https://a", "10.1"]];

    const empty = projectVisibleGrid(meta, data, new Set());
    expect(empty.meta).toBe(meta);
    expect(empty.data).toBe(data);

    const unmatched = projectVisibleGrid(meta, data, new Set(["emails_encrypted"]));
    expect(unmatched.meta).toBe(meta);
    expect(unmatched.data).toBe(data);
  });
});

describe("slicePageResult", () => {
  it("reports no more rows when result has fewer than pageSize items", () => {
    expect(slicePageResult([1, 2, 3], 100)).toEqual({ rows: [1, 2, 3], hasMore: false });
  });

  it("reports no more rows when result has exactly pageSize items without truncation", () => {
    expect(slicePageResult([1, 2], 2)).toEqual({ rows: [1, 2], hasMore: false });
  });

  it("trims the probe row and sets hasMore when pageSize + 1 items arrive", () => {
    expect(slicePageResult([1, 2, 3], 2)).toEqual({ rows: [1, 2], hasMore: true });
  });

  it("preserves hasMore when upstream execution already truncated at pageSize", () => {
    expect(slicePageResult([1, 2], 2, true)).toEqual({ rows: [1, 2], hasMore: true });
  });
});
