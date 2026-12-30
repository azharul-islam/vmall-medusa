import {
  resolveShopOrigin,
  toFiniteNumber,
  validCoords,
} from "../origins"

function makeLogger() {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}

function mallRow(overrides: any = {}) {
  return {
    id: "ms1",
    shop_id: "s1",
    mall_id: "m1",
    floor: " 2 ",
    unit_number: " 2-10 ",
    is_anchor: false,
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    mall: {
      id: "m1",
      name: " Mall One ",
      address: " 123 Street ",
      latitude: 25.28,
      longitude: 51.53,
      status: "active",
    },
    ...overrides,
  }
}

function stockRow(overrides: any = {}) {
  return {
    id: "ssl1",
    shop_id: "s1",
    stock_location_id: "sl1",
    is_default: false,
    display_name: " Warehouse A ",
    created_at: "2026-01-01T00:00:00Z",
    stock_location: {
      id: "sl1",
      name: "Main Warehouse",
      metadata: {},
      address: {
        address_1: " 10 Road ",
        address_2: " ",
        city: "Doha",
        province: "Doha",
        postal_code: "00000",
        country_code: "QA",
        metadata: {},
      },
    },
    ...overrides,
  }
}

function makeQuery(mallLinks: any[], stockLinks: any[]) {
  const calls: Array<{ entity: string; filters: any; fields: string[] }> = []
  const graph = jest.fn(async ({ entity, filters, fields }: any) => {
    calls.push({ entity, filters, fields })
    if (entity === "mall_shop") return { data: mallLinks }
    if (entity === "shop_stock_location") return { data: stockLinks }
    return { data: [] }
  })
  return { graph, calls }
}

describe("toFiniteNumber / validCoords", () => {
  it("accepts finite numbers and non-empty numeric strings", () => {
    expect(toFiniteNumber(12.5)).toBe(12.5)
    expect(toFiniteNumber(" 12.5 ")).toBe(12.5)
    expect(toFiniteNumber("-3")).toBe(-3)
    expect(toFiniteNumber(0)).toBe(0)
  })

  it("rejects NaN, Infinity, booleans, empty and non-numeric values", () => {
    expect(toFiniteNumber(NaN)).toBeNull()
    expect(toFiniteNumber(Infinity)).toBeNull()
    expect(toFiniteNumber("Infinity")).toBeNull()
    expect(toFiniteNumber("NaN")).toBeNull()
    expect(toFiniteNumber(true)).toBeNull()
    expect(toFiniteNumber(false)).toBeNull()
    expect(toFiniteNumber("")).toBeNull()
    expect(toFiniteNumber("   ")).toBeNull()
    expect(toFiniteNumber("abc")).toBeNull()
    expect(toFiniteNumber(null)).toBeNull()
    expect(toFiniteNumber(undefined)).toBeNull()
    expect(toFiniteNumber({})).toBeNull()
  })

  it("validates coordinate pairs and ranges without emitting half pairs", () => {
    expect(validCoords(25, 51)).toEqual({ lat: 25, lng: 51 })
    expect(validCoords("25.28", "51.53")).toEqual({ lat: 25.28, lng: 51.53 })
    expect(validCoords(-90, -180)).toEqual({ lat: -90, lng: -180 })
    expect(validCoords(90, 180)).toEqual({ lat: 90, lng: 180 })
    expect(validCoords(90.1, 0)).toBeNull()
    expect(validCoords(-90.1, 0)).toBeNull()
    expect(validCoords(0, 180.1)).toBeNull()
    expect(validCoords(0, -180.1)).toBeNull()
    expect(validCoords(25, null)).toBeNull()
    expect(validCoords(null, 51)).toBeNull()
    expect(validCoords("", 51)).toBeNull()
  })
})

describe("resolveShopOrigin", () => {
  it("prefers an active mall placement and emits mall fields", async () => {
    const query = makeQuery([mallRow()], [])
    const origin = await resolveShopOrigin(query, "s1")

    expect(origin).toEqual({
      source: "mall_shop",
      mall_id: "m1",
      mall_name: "Mall One",
      floor: "2",
      unit_number: "2-10",
      address: "123 Street",
      lat: 25.28,
      lng: 51.53,
    })
    expect(query.graph).toHaveBeenCalledTimes(1)
  })

  it("ignores inactive links/malls and sorts anchor, created_at asc, id asc", async () => {
    const rows = [
      mallRow({ id: "ms-inactive-link", status: "inactive", is_anchor: true }),
      mallRow({
        id: "ms-inactive-mall",
        is_anchor: true,
        mall: { ...mallRow().mall, id: "m0", status: "inactive" },
      }),
      mallRow({
        id: "ms-b",
        is_anchor: true,
        created_at: "2026-01-01T00:00:00Z",
        mall: { ...mallRow().mall, id: "m-b" },
      }),
      mallRow({
        id: "ms-a",
        is_anchor: true,
        created_at: "2026-01-01T00:00:00Z",
        mall: { ...mallRow().mall, id: "m-a" },
      }),
      mallRow({
        id: "ms-older-nonanchor",
        is_anchor: false,
        created_at: "2025-01-01T00:00:00Z",
        mall: { ...mallRow().mall, id: "m-older" },
      }),
    ]
    const origin = await resolveShopOrigin(makeQuery(rows, []), "s1")
    expect(origin.mall_id).toBe("m-a")
  })

  it("skips rows with invalid coords and falls through to stock location when none qualify", async () => {
    const rows = [
      mallRow({
        is_anchor: true,
        mall: { ...mallRow().mall, id: "m-bad", latitude: 999, longitude: 51 },
      }),
    ]
    const query = makeQuery(rows, [stockRow()])
    const origin = await resolveShopOrigin(query, "s1")
    expect(origin.source).toBe("stock_location")
    expect(origin.mall_id).toBeNull()
  })

  it("fallback stock location prefers default then created_at asc then id asc", async () => {
    const makeRow = (
      id: string,
      stockLocationId: string,
      isDefault: boolean,
      createdAt: string,
      road: string,
      lat: number
    ) =>
      stockRow({
        id,
        is_default: isDefault,
        created_at: createdAt,
        stock_location: {
          ...stockRow().stock_location,
          id: stockLocationId,
          address: {
            ...stockRow().stock_location.address,
            address_1: road,
            metadata: { latitude: lat, longitude: 51.5 },
          },
        },
      })
    const rows = [
      makeRow("ssl-b", "sl-b", true, "2026-01-01T00:00:00Z", "Road B", 25.2),
      makeRow("ssl-a", "sl-a", true, "2026-01-01T00:00:00Z", "Road A", 25.1),
      makeRow("ssl-0", "sl-0", false, "2023-01-01T00:00:00Z", "Road NonDefault", 24.8),
      makeRow("ssl-older", "sl-older", false, "2024-01-01T00:00:00Z", "Road Older", 24.9),
    ]
    const query = makeQuery([], rows)
    const origin = await resolveShopOrigin(query, "s1")
    expect(origin.source).toBe("stock_location")
    // default flag beats earlier non-default rows; within default rows
    // created_at ties and link id ascending picks ssl-a (stock_location sl-a).
    expect(origin.address).toBe("Road A, Doha, Doha, 00000, QA")
    expect(origin.lat).toBe(25.1)
    expect(origin.lng).toBe(51.5)
    expect(origin.mall_id).toBeNull()
    expect(origin.floor).toBeNull()
    expect(origin.unit_number).toBeNull()
  })

  it("queries the critical origin fields for mall and stock location lookups", async () => {
    const mallQuery = makeQuery([mallRow()], [])
    await resolveShopOrigin(mallQuery, "s1")
    expect(mallQuery.calls).toHaveLength(1)
    expect(mallQuery.calls[0]).toEqual({
      entity: "mall_shop",
      filters: { shop_id: "s1" },
      fields: expect.arrayContaining([
        "shop_id",
        "mall.latitude",
        "mall.longitude",
        "is_anchor",
        "status",
      ]),
    })

    const stockQuery = makeQuery([], [stockRow()])
    await resolveShopOrigin(stockQuery, "s1")
    const stockCall = stockQuery.calls.find(
      (c) => c.entity === "shop_stock_location"
    )
    expect(stockCall).toBeDefined()
    expect(stockCall).toEqual({
      entity: "shop_stock_location",
      filters: { shop_id: "s1" },
      fields: expect.arrayContaining([
        "shop_id",
        "is_default",
        "stock_location.*",
        "stock_location.address.*",
      ]),
    })
  })

  it("uses display_name then stock_location name as address fallback", async () => {
    const row1 = stockRow({
      display_name: "  ",
      stock_location: {
        ...stockRow().stock_location,
        name: " Fallback Name ",
        address: { address_1: " ", address_2: "" },
      },
    })
    const origin1 = await resolveShopOrigin(makeQuery([], [row1]), "s1")
    expect(origin1.address).toBe("Fallback Name")

    const row2 = stockRow({
      display_name: "",
      stock_location: {
        ...stockRow().stock_location,
        name: "",
        address: {},
      },
    })
    const origin2 = await resolveShopOrigin(makeQuery([], [row2]), "s1")
    expect(origin2.address).toBeNull()
  })

  it("reads stock coords from address metadata first then stock location metadata", async () => {
    const addressCoords = stockRow({
      stock_location: {
        ...stockRow().stock_location,
        metadata: { latitude: 1, longitude: 2 },
        address: {
          ...stockRow().stock_location.address,
          metadata: { latitude: "25.3", longitude: "51.6" },
        },
      },
    })
    const origin1 = await resolveShopOrigin(makeQuery([], [addressCoords]), "s1")
    expect(origin1.lat).toBe(25.3)
    expect(origin1.lng).toBe(51.6)

    const stockCoords = stockRow({
      stock_location: {
        ...stockRow().stock_location,
        metadata: { latitude: "25.4", longitude: "51.7" },
        address: { ...stockRow().stock_location.address, metadata: {} },
      },
    })
    const origin2 = await resolveShopOrigin(makeQuery([], [stockCoords]), "s1")
    expect(origin2.lat).toBe(25.4)
    expect(origin2.lng).toBe(51.7)
  })

  it("never emits half coordinate pairs when only one side is valid", async () => {
    const row = stockRow({
      stock_location: {
        ...stockRow().stock_location,
        metadata: { latitude: 25 },
        address: { ...stockRow().stock_location.address, metadata: { latitude: 25, longitude: null } },
      },
    })
    const origin = await resolveShopOrigin(makeQuery([], [row]), "s1")
    expect(origin.lat).toBeNull()
    expect(origin.lng).toBeNull()
  })

  it("returns none and warns when neither mall nor stock location exists", async () => {
    const logger = makeLogger()
    const origin = await resolveShopOrigin(makeQuery([], []), "s1", logger)
    expect(origin).toEqual({
      source: "none",
      mall_id: null,
      mall_name: null,
      floor: null,
      unit_number: null,
      address: null,
      lat: null,
      lng: null,
    })
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0][0]).toContain("fleet_origin_missing")
    expect(logger.warn.mock.calls[0][0]).toContain("s1")
  })

  it("propagates query errors", async () => {
    const query = {
      graph: jest.fn(async () => {
        throw new Error("db unavailable")
      }),
    }
    await expect(resolveShopOrigin(query, "s1")).rejects.toThrow("db unavailable")
  })
})
