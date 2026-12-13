import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("stripe", () => ({ default: class {} }));
import { appRouter } from "./routers";

beforeEach(() => vi.clearAllMocks());

describe("new lodging quote tax settings", () => {
  it("returns Texas 6%, Tyler 7% and Tyler additional 2% without reading or modifying legacy taxRate", async () => {
    mocks.getDb.mockRejectedValue(new Error("Settings must not access storage"));
    const caller = appRouter.createCaller({ user: null, req: { headers: {} }, res: {} } as any);
    const result = await caller.settings.getTaxRate();
    expect(result).toMatchObject({ taxRate: 0.15, jurisdiction: "Tyler, Texas" });
    expect(result.components.map(component => [component.code, component.rate])).toEqual([
      ["tx_state_hot", 0.06], ["tyler_city_hot", 0.07], ["tyler_additional_hot", 0.02],
    ]);
    expect(result.meaning).toMatch(/net nightly rent/);
    expect(result.meaning).toMatch(/excludes security-deposit/);
    expect(result.meaning).toMatch(/Existing reservations and issued links keep recorded tax/);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});
