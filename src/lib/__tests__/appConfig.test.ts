import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("appConfig", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves kiosk flags and defaultTable from manifest.json", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ui: {
            kiosk: true,
            hiddenColumns: [" emails_encrypted ", ""],
            hiddenDatabases: [" memory ", ""],
          },
          defaultTable: {
            database: "data",
            table: "viewer",
            initialRows: 100,
          },
          databases: [{ name: "data", file: "data.duckdb" }],
        }),
      })
    );

    const mod = await import("../appConfig");
    await mod.loadAppConfig();

    expect(mod.getUiConfig()).toEqual({
      kiosk: true,
      hideConnections: true,
      hideSettings: true,
      hideImport: true,
      hideBrain: true,
      readOnly: true,
      hiddenColumns: ["emails_encrypted"],
      hiddenDatabases: ["memory"],
    });
    expect(mod.getDefaultTable()).toEqual({
      database: "data",
      schema: "main",
      table: "viewer",
      initialRows: 100,
    });
    expect(mod.isDefaultTableRef({ database: "data", schema: "main", table: "viewer" })).toBe(true);
    expect(mod.isDefaultTableRef({ database: "data", table: "viewer" })).toBe(true);
    expect(mod.isDefaultTableRef({ database: "data", schema: "other", table: "viewer" })).toBe(
      false
    );
    expect(mod.getEmbeddedDatabases()).toHaveLength(1);
  });

  it("ignores invalid initialRows values while keeping valid defaultTable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          defaultTable: { database: "data", table: "viewer", initialRows: 0 },
        }),
      })
    );

    const mod = await import("../appConfig");
    await mod.loadAppConfig();

    expect(mod.getDefaultTable()).toEqual({
      database: "data",
      schema: "main",
      table: "viewer",
    });
  });

  it("ignores incomplete defaultTable entries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          defaultTable: { database: "data", table: "   " },
        }),
      })
    );

    const mod = await import("../appConfig");
    await mod.loadAppConfig();

    expect(mod.getDefaultTable()).toBeNull();
    expect(mod.isDefaultTableRef({ database: "data", schema: "main", table: "viewer" })).toBe(
      false
    );
  });

  it("allows kiosk overrides for hideSettings and hideBrain while keeping other locks", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ui: { kiosk: true, hideSettings: false, hideBrain: false },
        }),
      })
    );

    const mod = await import("../appConfig");
    await mod.loadAppConfig();

    expect(mod.getUiConfig()).toEqual({
      kiosk: true,
      hideConnections: true,
      hideSettings: false,
      hideImport: true,
      hideBrain: false,
      readOnly: true,
      hiddenColumns: [],
      hiddenDatabases: [],
    });
  });

  it("falls back to defaults when manifest fetch fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));

    const mod = await import("../appConfig");
    await mod.loadAppConfig();

    expect(mod.getUiConfig().kiosk).toBe(false);
    expect(mod.getUiConfig().hiddenColumns).toEqual([]);
    expect(mod.getUiConfig().hiddenDatabases).toEqual([]);
    expect(mod.getDefaultTable()).toBeNull();
    expect(mod.getEmbeddedDatabases()).toEqual([]);
  });
});
