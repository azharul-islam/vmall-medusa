import { FleetSyncError } from "../../fleet/client"
import {
  chunkOrderIds,
  handleListVendorOrders,
  isMissingShopOrderTableError,
  resetVendorProductOwnerCache,
  VENDOR_ORDER_FIELDS,
} from "../orders"

beforeEach(() => {
  resetVendorProductOwnerCache()
})

function makeLogger() {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}

function allLogs(logger: ReturnType<typeof makeLogger>): string {
  return [
    ...logger.info.mock.calls,
    ...logger.warn.mock.calls,
    ...logger.error.mock.calls,
  ]
    .map((call: any[]) => call.join(" "))
    .join("\n")
}

function makeRow(overrides: Record<string, any> = {}) {
  const { order: orderOverrides, ...rest } = overrides
  return {
    id: "link_1",
    shop_id: "shop_1",
    order_id: "order_1",
    payout_status: "pending",
    payout_amount: 90,
    commission_amount: 10,
    order: {
      id: "order_1",
      display_id: 1001,
      total: 100,
      currency_code: "qar",
      status: "pending",
      created_at: "2026-01-02T00:00:00Z",
      email: "buyer@example.com",
      metadata: { internal: true },
      billing_address: { address_1: "Billing Street" },
      shipping_address: {
        city: " West Bay ",
        province: " Doha ",
        address_1: "1 Main St",
        first_name: "Ada",
        last_name: "Lovelace",
        phone: "+97455551234",
        metadata: { latitude: 25.28, longitude: 51.53 },
      },
      items: [
        {
          id: "item_1",
          title: "Tee",
          product_title: "Cotton Tee",
          variant_title: "Large",
          variant_sku: "SKU-1",
          quantity: 2,
          thumbnail: "thumb",
          unit_price: 50,
          product_id: "prod_1",
          variant_id: "var_1",
          metadata: { internal: true },
        },
      ],
      ...(orderOverrides ?? {}),
    },
    ...rest,
  }
}

function makePackage(overrides: Record<string, any> = {}) {
  return {
    order_id: "order_1",
    shop_id: "shop_1",
    code: "VM-1001-A",
    status: "to_pick",
    ready_at: null,
    eta_at: "2026-01-03T00:00:00Z",
    ...overrides,
  }
}

const DEFAULT_OWNERS: Record<string, string | null> = {
  prod_1: "shop_1",
}

function makeQuery(
  rows: any[],
  options: {
    owners?: Record<string, string | null>
    failProducts?: string[]
  } = {}
) {
  const owners = options.owners ?? DEFAULT_OWNERS
  const failProducts = new Set(options.failProducts ?? [])
  const graph = jest.fn(async ({ entity, filters }: any) => {
    if (entity === "shop_product") {
      const productId = filters?.product_id
      if (failProducts.has(productId)) {
        throw new Error(
          "ownership query failed for buyer@example.com Ada Lovelace +97455551234"
        )
      }
      if (!Object.prototype.hasOwnProperty.call(owners, productId)) {
        return { data: [] }
      }
      const owner = owners[productId]
      if (owner === null) return { data: [] }
      return { data: [{ product_id: productId, shop_id: owner }] }
    }
    return { data: rows }
  })
  return { graph }
}

describe("VENDOR_ORDER_FIELDS", () => {
  it("does not use order.* or wildcard fields and includes only safe columns", () => {
    expect(VENDOR_ORDER_FIELDS).not.toContain("*")
    expect(VENDOR_ORDER_FIELDS).not.toContain("order.*")
    expect(VENDOR_ORDER_FIELDS).toEqual(
      expect.arrayContaining([
        "shop_id",
        "order_id",
        "payout_status",
        "payout_amount",
        "commission_amount",
        "order.id",
        "order.display_id",
        "order.total",
        "order.currency_code",
        "order.status",
        "order.created_at",
        "order.items.id",
        "order.items.product_id",
        "order.items.title",
        "order.items.product_title",
        "order.items.variant_title",
        "order.items.variant_sku",
        "order.items.quantity",
        "order.items.thumbnail",
        "order.items.unit_price",
        "order.shipping_address.city",
        "order.shipping_address.province",
      ])
    )
    for (const field of VENDOR_ORDER_FIELDS) {
      expect(field).not.toMatch(/email|phone|metadata|first_name|last_name|billing|address_1/)
    }
  })
})

describe("chunkOrderIds", () => {
  it("handles boundaries 0, 1, 100 and 101", () => {
    expect(chunkOrderIds([])).toEqual([])

    expect(chunkOrderIds(["a"])).toEqual([["a"]])

    const hundred = Array.from({ length: 100 }, (_, i) => `o${i}`)
    expect(chunkOrderIds(hundred)).toHaveLength(1)
    expect(chunkOrderIds(hundred)[0]).toHaveLength(100)

    const hundredOne = Array.from({ length: 101 }, (_, i) => `o${i}`)
    const chunks = chunkOrderIds(hundredOne)
    expect(chunks).toHaveLength(2)
    expect(chunks[0]).toHaveLength(100)
    expect(chunks[1]).toEqual(["o100"])
  })
})

describe("handleListVendorOrders", () => {
  it("maps and allowlists order, item and area fields, stripping private fields", async () => {
    const query = makeQuery([makeRow()])
    const fetchPackages = jest.fn(async () => ({
      packages: [makePackage()],
    }))
    const logger = makeLogger()

    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any, logger },
      { fetchPackages: fetchPackages as any }
    )

    expect(query.graph).toHaveBeenCalledWith({
      entity: "shop_order",
      fields: VENDOR_ORDER_FIELDS,
      filters: { shop_id: "shop_1" },
    })
    expect(fetchPackages).toHaveBeenCalledWith({
      shopId: "shop_1",
      orderIds: ["order_1"],
    })
    expect(result.status).toBe(200)
    const body = result.body as any
    expect(body.fleet_unavailable).toBe(false)
    expect(body.orders).toHaveLength(1)

    const order = body.orders[0]
    expect(order).toEqual({
      shop_id: "shop_1",
      order_id: "order_1",
      payout_status: "pending",
      payout_amount: 90,
      commission_amount: 10,
      order: {
        id: "order_1",
        display_id: 1001,
        total: 100,
        currency_code: "qar",
        status: "pending",
        created_at: "2026-01-02T00:00:00Z",
        items: [
          {
            id: "item_1",
            title: "Tee",
            product_title: "Cotton Tee",
            variant_title: "Large",
            variant_sku: "SKU-1",
            quantity: 2,
            thumbnail: "thumb",
            unit_price: 50,
          },
        ],
        customer_area: { city: "West Bay", province: "Doha" },
      },
      fleet: {
        code: "VM-1001-A",
        status: "to_pick",
        ready_at: null,
        eta_at: "2026-01-03T00:00:00Z",
      },
    })
    expect(order).not.toHaveProperty("id")
    const serialized = JSON.stringify(body)
    for (const forbidden of [
      "buyer@example.com",
      "Ada",
      "Lovelace",
      "55551234",
      "1 Main St",
      "Billing Street",
      "product_id",
      "variant_id",
      "metadata",
      "latitude",
      "longitude",
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
  })

  it("returns null customer_area when city and province are blank or missing", async () => {
    const rows = [
      makeRow({
        order_id: "order_blank",
        order: {
          id: "order_blank",
          shipping_address: { city: "  ", province: "", address_1: "Street" },
        },
      }),
      makeRow({
        order_id: "order_city_only",
        order: {
          id: "order_city_only",
          shipping_address: { city: " Doha ", province: "  " },
        },
      }),
      makeRow({
        order_id: "order_no_address",
        order: { id: "order_no_address", shipping_address: null },
      }),
    ]
    const query = makeQuery(rows)
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      { fetchPackages: jest.fn(async () => ({ packages: [] })) }
    )
    const orders = (result.body as any).orders
    const byId = new Map(orders.map((o: any) => [o.order_id, o]))
    expect((byId.get("order_blank") as any).order.customer_area).toBeNull()
    expect((byId.get("order_no_address") as any).order.customer_area).toBeNull()
    expect((byId.get("order_city_only") as any).order.customer_area).toEqual({
      city: "Doha",
      province: null,
    })
  })

  it("sorts newest first by created_at, missing/invalid last, tie-break order_id asc", async () => {
    const rows = [
      makeRow({ order_id: "order_1", order: { id: "order_1", created_at: "2026-01-01T00:00:00Z" } }),
      makeRow({ order_id: "order_2", order: { id: "order_2", created_at: "2026-03-01T00:00:00Z" } }),
      makeRow({ order_id: "order_3", order: { id: "order_3", created_at: "2026-02-01T00:00:00Z" } }),
      makeRow({ order_id: "order_4", order: { id: "order_4", created_at: null } }),
      makeRow({ order_id: "order_5", order: { id: "order_5", created_at: "not-a-date" } }),
      makeRow({ order_id: "order_6", order: { id: "order_6", created_at: "2026-02-01T00:00:00Z" } }),
    ]
    const query = makeQuery(rows)
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      { fetchPackages: jest.fn(async () => ({ packages: [] })) }
    )
    expect(
      (result.body as any).orders.map((o: any) => o.order_id)
    ).toEqual([
      "order_2",
      "order_3",
      "order_6",
      "order_1",
      "order_4",
      "order_5",
    ])
  })

  it("merges packages by order_id and ignores packages from other shops", async () => {
    const rows = [
      makeRow({ order_id: "order_1", order: { id: "order_1" } }),
      makeRow({ order_id: "order_2", order: { id: "order_2" } }),
    ]
    const query = makeQuery(rows)
    const fetchPackages = jest.fn(async () => ({
      packages: [
        makePackage({ order_id: "order_1", shop_id: "shop_2", code: "WRONG" }),
        makePackage({ order_id: "order_1", shop_id: "shop_1", code: "RIGHT" }),
        makePackage({ order_id: "order_2", shop_id: "shop_2", code: "OTHER" }),
      ],
    }))
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      { fetchPackages: fetchPackages as any }
    )
    const orders = (result.body as any).orders
    expect(orders).toHaveLength(2)
    expect(orders[0].order_id).toBe("order_1")
    expect(orders[0].fleet.code).toBe("RIGHT")
    expect(orders[1].order_id).toBe("order_2")
    expect(orders[1].fleet).toBeNull()
  })

  it("skips the bridge for empty orders", async () => {
    const query = makeQuery([])
    const fetchPackages = jest.fn()
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      { fetchPackages: fetchPackages as any }
    )
    expect(result).toEqual({
      status: 200,
      body: { orders: [], fleet_unavailable: false },
    })
    expect(fetchPackages).not.toHaveBeenCalled()
  })

  it("chunks more than 100 order ids into multiple bridge calls", async () => {
    const rows = Array.from({ length: 150 }, (_, index) =>
      makeRow({
        order_id: `order_${String(index).padStart(3, "0")}`,
        order: {
          id: `order_${String(index).padStart(3, "0")}`,
          created_at: "2026-01-01T00:00:00Z",
        },
      })
    )
    const query = makeQuery(rows)
    const fetchPackages = jest.fn(async ({ orderIds }: any) => ({
      packages: orderIds.map((orderId: string) => makePackage({ order_id: orderId })),
    }))
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      { fetchPackages: fetchPackages as any }
    )

    expect(fetchPackages).toHaveBeenCalledTimes(2)
    expect(fetchPackages.mock.calls[0][0].shopId).toBe("shop_1")
    expect(fetchPackages.mock.calls[0][0].orderIds).toHaveLength(100)
    expect(fetchPackages.mock.calls[1][0].orderIds).toHaveLength(50)
    expect((result.body as any).orders).toHaveLength(150)
    expect(
      (result.body as any).orders.every((order: any) => order.fleet !== null)
    ).toBe(true)
  })

  it("keeps successful batch packages and flags fleet_unavailable on partial failure", async () => {
    const rows = Array.from({ length: 101 }, (_, index) =>
      makeRow({
        order_id: `order_${String(index).padStart(3, "0")}`,
        order: {
          id: `order_${String(index).padStart(3, "0")}`,
          created_at: "2026-01-01T00:00:00Z",
        },
      })
    )
    const query = makeQuery(rows)
    const logger = makeLogger()
    const fetchPackages = jest.fn(async ({ orderIds }: any) => {
      if (orderIds.length === 100) {
        return {
          packages: [
            makePackage({ order_id: "order_000", code: "VM-0" }),
            makePackage({ order_id: "order_001", code: "VM-1" }),
          ],
        }
      }
      throw new FleetSyncError("upstream 502 for buyer@example.com", {
        status: 502,
        code: "http_502",
        retryable: true,
        detail: "Ada Lovelace +97455551234",
      })
    })

    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any, logger },
      { fetchPackages: fetchPackages as any }
    )

    expect(result.status).toBe(200)
    const body = result.body as any
    expect(body.fleet_unavailable).toBe(true)
    expect(body.orders).toHaveLength(101)
    const byId = new Map(body.orders.map((o: any) => [o.order_id, o]))
    expect((byId.get("order_000") as any).fleet).toEqual({
      code: "VM-0",
      status: "to_pick",
      ready_at: null,
      eta_at: "2026-01-03T00:00:00Z",
    })
    expect((byId.get("order_100") as any).fleet).toBeNull()

    const logged = allLogs(logger)
    expect(logged).toContain("vendor_fleet_status_failed")
    expect(logged).toContain("batch=2/2")
    expect(logged).toContain("status=502")
    expect(logged).toContain("code=http_502")
    expect(logged).not.toContain("buyer@example.com")
    expect(logged).not.toContain("Ada Lovelace")
    expect(logged).not.toContain("55551234")
  })

  it("flags fleet_unavailable and leaves all fleet null when every batch fails", async () => {
    const rows = Array.from({ length: 101 }, (_, index) =>
      makeRow({
        order_id: `order_${String(index).padStart(3, "0")}`,
        order: { id: `order_${String(index).padStart(3, "0")}` },
      })
    )
    const query = makeQuery(rows)
    const logger = makeLogger()
    const fetchPackages = jest.fn(async () => {
      throw new FleetSyncError("down", {
        status: 503,
        code: "http_503",
        retryable: true,
      })
    })
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any, logger },
      { fetchPackages: fetchPackages as any }
    )
    const body = result.body as any
    expect(result.status).toBe(200)
    expect(body.fleet_unavailable).toBe(true)
    expect(body.orders.every((o: any) => o.fleet === null)).toBe(true)
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it("returns 503 when the shop_order link table is missing (message or 42P01)", async () => {
    for (const error of [
      new Error('relation "marketplace_shop_order_order" does not exist'),
      Object.assign(
        new Error('relation "marketplace_shop_order_order" does not exist'),
        { code: "42P01" }
      ),
      Object.assign(
        new Error('relation "marketplace_shop_order_order" is undefined'),
        { code: "42P01" }
      ),
    ]) {
      const query = { graph: jest.fn(async () => { throw error }) }
      const result = await handleListVendorOrders({
        shopId: "shop_1",
        query: query as any,
      })
      expect(result).toEqual({
        status: 503,
        body: { error: "shop_orders_unavailable" },
      })
    }
  })

  it("returns 500 for an unrelated 42P01 relation error", async () => {
    const query = {
      graph: jest.fn(async () => {
        throw Object.assign(
          new Error('relation "some_other_table" does not exist'),
          { code: "42P01" }
        )
      }),
    }
    const result = await handleListVendorOrders({
      shopId: "shop_1",
      query: query as any,
    })
    expect(result).toEqual({
      status: 500,
      body: { error: "vendor_orders_failed" },
    })
  })

  it("returns 500 for other query errors without logging private error text", async () => {
    const query = {
      graph: jest.fn(async () => {
        throw Object.assign(new Error("connection failed for buyer@example.com"), {
          code: "ECONNRESET",
        })
      }),
    }
    const logger = makeLogger()
    const result = await handleListVendorOrders({
      shopId: "shop_1",
      query: query as any,
      logger,
    })
    expect(result).toEqual({
      status: 500,
      body: { error: "vendor_orders_failed" },
    })
    const logged = allLogs(logger)
    expect(logged).toContain("ECONNRESET")
    expect(logged).not.toContain("buyer@example.com")
  })

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["blank", "   "],
    ["too long", "s".repeat(129)],
    ["non-string", 42],
  ])("rejects an invalid shop id (%s) without querying", async (_label, shopId) => {
    const query = makeQuery([makeRow()])
    const fetchPackages = jest.fn()
    const result = await handleListVendorOrders(
      { shopId: shopId as any, query: query as any },
      { fetchPackages: fetchPackages as any }
    )
    expect(result).toEqual({
      status: 403,
      body: { error: "shop_not_found" },
    })
    expect(query.graph).not.toHaveBeenCalled()
    expect(fetchPackages).not.toHaveBeenCalled()
  })

  it("trims the shop id and post-filters rows belonging to other shops", async () => {
    const rows = [
      makeRow({ order_id: "order_1", shop_id: "shop_1", order: { id: "order_1" } }),
      makeRow({ order_id: "order_2", shop_id: "shop_2", order: { id: "order_2" } }),
      makeRow({ order_id: "order_3", shop_id: null, order: { id: "order_3" } }),
    ]
    const query = makeQuery(rows)
    const result = await handleListVendorOrders(
      { shopId: "  shop_1  ", query: query as any },
      { fetchPackages: jest.fn(async () => ({ packages: [] })) }
    )
    expect(result.status).toBe(200)
    expect(query.graph).toHaveBeenCalledWith({
      entity: "shop_order",
      fields: VENDOR_ORDER_FIELDS,
      filters: { shop_id: "shop_1" },
    })
    const body = result.body as any
    expect(body.orders.map((o: any) => o.order_id)).toEqual(["order_1"])
  })

  it("returns no orders when the query row post-filter drops everything", async () => {
    const query = makeQuery([
      makeRow({ order_id: "order_2", shop_id: "shop_2", order: { id: "order_2" } }),
    ])
    const fetchPackages = jest.fn()
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      { fetchPackages: fetchPackages as any }
    )
    expect(result).toEqual({
      status: 200,
      body: { orders: [], fleet_unavailable: false },
    })
    expect(fetchPackages).not.toHaveBeenCalled()
  })

  it("scopes items and recomputes total to the vendor's shop on multi-shop orders", async () => {
    const rows = [
      makeRow({
        order_id: "order_mixed",
        order: {
          id: "order_mixed",
          total: 999,
          items: [
            {
              id: "item_a",
              title: "Shop A item",
              quantity: 2,
              unit_price: 25,
              product_id: "prod_a",
            },
            {
              id: "item_b",
              title: "Shop B item",
              quantity: 3,
              unit_price: 100,
              product_id: "prod_b",
            },
          ],
        },
      }),
      makeRow({
        order_id: "order_other_only",
        order: {
          id: "order_other_only",
          total: 300,
          items: [
            {
              id: "item_b2",
              title: "Shop B only",
              quantity: 3,
              unit_price: 100,
              product_id: "prod_b",
            },
          ],
        },
      }),
    ]
    const query = makeQuery(rows, {
      owners: { prod_a: "shop_1", prod_b: "shop_2" },
    })
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      { fetchPackages: jest.fn(async () => ({ packages: [] })) }
    )
    expect(result.status).toBe(200)
    const body = result.body as any
    const byId = new Map(body.orders.map((o: any) => [o.order_id, o]))
    const mixed = byId.get("order_mixed") as any
    expect(mixed.order.items).toHaveLength(1)
    expect(mixed.order.items[0].id).toBe("item_a")
    expect(mixed.order.total).toBe(50)
    const otherOnly = byId.get("order_other_only") as any
    expect(otherOnly.order.items).toEqual([])
    expect(otherOnly.order.total).toBe(0)
    expect(body.orders).toHaveLength(2)
    expect(JSON.stringify(body)).not.toContain("prod_a")
    expect(JSON.stringify(body)).not.toContain("prod_b")
    expect(query.graph).toHaveBeenCalledWith({
      entity: "shop_product",
      fields: ["product_id", "shop_id"],
      filters: { product_id: "prod_a", is_owner: true },
    })
  })

  it("excludes items with a missing product_id or no owner link", async () => {
    const rows = [
      makeRow({
        order_id: "order_1",
        order: {
          id: "order_1",
          items: [
            { id: "owned", quantity: 1, unit_price: 10, product_id: "prod_1" },
            { id: "unowned", quantity: 5, unit_price: 10, product_id: "prod_unowned" },
            { id: "missing_pid", quantity: 7, unit_price: 10 },
            { id: "blank_pid", quantity: 7, unit_price: 10, product_id: "   " },
          ],
        },
      }),
    ]
    const query = makeQuery(rows, {
      owners: { prod_1: "shop_1", prod_unowned: null },
    })
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      { fetchPackages: jest.fn(async () => ({ packages: [] })) }
    )
    const order = (result.body as any).orders[0]
    expect(order.order.items.map((item: any) => item.id)).toEqual(["owned"])
    expect(order.order.total).toBe(10)
  })

  it("fails closed when ownership lookup fails, logs a safe warning, and still returns the order", async () => {
    const rows = [
      makeRow({
        order_id: "order_1",
        order: {
          id: "order_1",
          total: 500,
          items: [
            { id: "item_1", quantity: 2, unit_price: 50, product_id: "prod_fail" },
          ],
        },
      }),
    ]
    const query = makeQuery(rows, {
      owners: { prod_fail: "shop_1" },
      failProducts: ["prod_fail"],
    })
    const logger = makeLogger()
    const result = await handleListVendorOrders(
      { shopId: "shop_1", query: query as any, logger },
      { fetchPackages: jest.fn(async () => ({ packages: [] })) }
    )
    expect(result.status).toBe(200)
    const order = (result.body as any).orders[0]
    expect(order.order_id).toBe("order_1")
    expect(order.order.items).toEqual([])
    expect(order.order.total).toBe(0)
    const logged = allLogs(logger)
    expect(logged).toContain("vendor_item_ownership_failed")
    expect(logged).toContain("order_id=order_1")
    expect(logged).not.toContain("buyer@example.com")
    expect(logged).not.toContain("Ada Lovelace")
    expect(logged).not.toContain("55551234")
  })

  it("caches product owner lookups within TTL and supports reset", async () => {
    const rows = [
      makeRow({
        order_id: "order_1",
        order: {
          id: "order_1",
          items: [
            { id: "item_1", quantity: 1, unit_price: 10, product_id: "prod_1" },
          ],
        },
      }),
    ]
    let now = 1_000
    const query = makeQuery(rows)
    const deps = {
      fetchPackages: jest.fn(async () => ({ packages: [] })),
      now: () => now,
    }
    await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      deps as any
    )
    await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      deps as any
    )
    const shopProductCalls = () =>
      query.graph.mock.calls.filter((call: any[]) => call[0].entity === "shop_product")
        .length
    expect(shopProductCalls()).toBe(1)

    resetVendorProductOwnerCache()
    await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      deps as any
    )
    expect(shopProductCalls()).toBe(2)

    // Expire the cache entry via the TTL boundary.
    now += 60_001
    await handleListVendorOrders(
      { shopId: "shop_1", query: query as any },
      deps as any
    )
    expect(shopProductCalls()).toBe(3)
  })
})

describe("isMissingShopOrderTableError", () => {
  it("is false for an unrelated 42P01 relation error", () => {
    const error = Object.assign(
      new Error('relation "some_other_table" does not exist'),
      { code: "42P01" }
    )
    expect(isMissingShopOrderTableError(error)).toBe(false)
    expect(
      isMissingShopOrderTableError(
        Object.assign(new Error("undefined table"), { code: "42P01" })
      )
    ).toBe(false)
  })

  it("is true when the message names marketplace_shop_order_order as missing", () => {
    expect(
      isMissingShopOrderTableError(
        new Error('relation "marketplace_shop_order_order" does not exist')
      )
    ).toBe(true)
    expect(
      isMissingShopOrderTableError(
        Object.assign(
          new Error('relation "marketplace_shop_order_order" does not exist'),
          { code: "42P01" }
        )
      )
    ).toBe(true)
    expect(
      isMissingShopOrderTableError(
        Object.assign(
          new Error("undefined table marketplace_shop_order_order"),
          { code: "42P01" }
        )
      )
    ).toBe(true)
    expect(
      isMissingShopOrderTableError({
        driverError: {
          message: "table marketplace_shop_order_order does not exist",
        },
      })
    ).toBe(true)
  })
})
