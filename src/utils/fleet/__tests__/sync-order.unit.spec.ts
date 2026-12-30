import { FleetSyncError } from "../client"
import { syncOrderToFleet } from "../sync-order"

function makeLogger() {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}

function makeOrder(overrides: any = {}) {
  return {
    id: "order_1",
    display_id: 101,
    email: "buyer@example.com",
    currency_code: "qar",
    status: "pending",
    metadata: {},
    created_at: "2026-01-01T00:00:00Z",
    total: 250,
    shipping_address: {
      first_name: "Ada",
      last_name: "Lovelace",
      phone: "+97455551234",
      country_code: "QA",
      address_1: "1 Main St",
      address_2: "",
      city: "Doha",
      province: "",
      metadata: { latitude: 25.28, longitude: 51.53 },
    },
    items: [
      {
        id: "i1",
        product_id: "p1",
        variant_id: "v1",
        title: "Item 1",
        product_title: "Product 1",
        variant_title: "Small",
        variant_sku: "SKU-1",
        thumbnail: "thumb1",
        unit_price: 100,
        quantity: 2,
      },
      {
        id: "i2",
        product_id: "p2",
        variant_id: "v2",
        title: "Item 2",
        product_title: "Product 2",
        variant_title: "Large",
        variant_sku: "SKU-2",
        thumbnail: "thumb2",
        unit_price: 50,
        quantity: 1,
      },
    ],
    ...overrides,
  }
}

interface FakeQueryOptions {
  order?: any | null
  orderNotFound?: boolean
  productShops?: Record<string, any>
  commissions?: Record<string, any>
  existingShopOrders?: any[]
  mallLinks?: Record<string, any[]>
  stockLinks?: Record<string, any[]>
  failMallForShop?: string
  failShopOrderQuery?: boolean
}

function makeFakeQuery(opts: FakeQueryOptions = {}) {
  const calls: Array<{ entity: string; filters: any; fields: string[] }> = []
  const order =
    opts.orderNotFound === true
      ? null
      : opts.order !== undefined
        ? opts.order
        : makeOrder()
  const productShops = opts.productShops ?? {
    p1: { id: "s1", name: "Shop One", commission_rate: 0.2 },
    p2: { id: "s2", name: "Shop Two", commission_rate: 0.15 },
  }
  const commissions = opts.commissions ?? { s1: 0.2, s2: 0.15 }

  const graph = jest.fn(async ({ entity, filters, fields }: any) => {
    calls.push({ entity, filters, fields })
    if (entity === "order") {
      return { data: order ? [order] : [] }
    }
    if (entity === "shop_product") {
      const shop = productShops[filters.product_id]
      return { data: shop ? [{ shop }] : [] }
    }
    if (entity === "shop") {
      if (Object.prototype.hasOwnProperty.call(commissions, filters.id)) {
        return { data: [{ commission_rate: commissions[filters.id] }] }
      }
      return { data: [] }
    }
    if (entity === "shop_order") {
      if (opts.failShopOrderQuery) {
        throw new Error('relation "marketplace_shop_order_order" does not exist')
      }
      return { data: opts.existingShopOrders ?? [] }
    }
    if (entity === "mall_shop") {
      if (opts.failMallForShop && filters.shop_id === opts.failMallForShop) {
        throw new Error("mall query failed")
      }
      return { data: opts.mallLinks?.[filters.shop_id] ?? [] }
    }
    if (entity === "shop_stock_location") {
      return { data: opts.stockLinks?.[filters.shop_id] ?? [] }
    }
    return { data: [] }
  })

  return { query: { graph }, calls }
}

function makeLink(failForShopIds: string[] = []) {
  const create = jest.fn(async (input: any) => {
    const shopId = input.marketplace?.shop_id
    if (failForShopIds.includes(shopId)) {
      throw new Error(`link failed for ${shopId}`)
    }
    return input
  })
  return { link: { create }, create }
}

function makePost(
  impl: (payload?: any) => Promise<any> = async () => ({ created: true })
) {
  return jest.fn(impl) as jest.Mock<Promise<any>, [any]>
}

function mallLink(shopId: string, mallId = `mall_${shopId}`) {
  return {
    id: `ms_${shopId}`,
    shop_id: shopId,
    mall_id: mallId,
    floor: null,
    unit_number: null,
    is_anchor: false,
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    mall: {
      id: mallId,
      name: "Mall",
      address: "Mall Address",
      latitude: 25.2,
      longitude: 51.5,
      status: "active",
    },
  }
}

describe("syncOrderToFleet", () => {
  it("creates only missing shop_order links, preserves payout math, and posts fleet payload", async () => {
    const logger = makeLogger()
    const { query, calls } = makeFakeQuery({
      existingShopOrders: [{ id: "link_1", shop_id: "s1" }],
      mallLinks: { s2: [mallLink("s2")] },
    })
    const { link, create } = makeLink()
    const post = makePost(async () => ({ created: true, id: "fleet_1" }))

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      logger,
      post,
    })

    expect(result.status).toBe("synced")
    expect(result.order_id).toBe("order_1")
    expect(result.shop_groups).toBe(2)
    expect(result.links_created).toBe(1)
    expect(result.links_skipped).toBe(1)
    expect(result.links_failed).toBe(0)
    expect(result.fleet).toEqual({ created: true, id: "fleet_1" })

    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith({
      marketplace: { shop_id: "s2" },
      order: { order_id: "order_1" },
      data: {
        payout_status: "pending",
        payout_amount: 42.5,
        commission_amount: 7.5,
      },
    })

    // shop commission is only queried for missing links
    const shopQueries = calls.filter((c) => c.entity === "shop")
    expect(shopQueries.map((c) => ({ entity: c.entity, filters: c.filters }))).toEqual([
      { entity: "shop", filters: { id: "s2" } },
    ])

    // Critical graph fields must stay in the query to catch field drift.
    const orderCall = calls.find((c) => c.entity === "order")
    expect(orderCall?.fields).toEqual(
      expect.arrayContaining(["shipping_address.metadata", "items.variant_sku"])
    )
    const mallCall = calls.find((c) => c.entity === "mall_shop")
    expect(mallCall?.fields).toEqual(
      expect.arrayContaining(["mall.latitude", "mall.longitude"])
    )
    const stockCall = calls.find((c) => c.entity === "shop_stock_location")
    expect(stockCall?.fields).toEqual(
      expect.arrayContaining(["stock_location.address.*"])
    )
    const shopOrderCall = calls.find((c) => c.entity === "shop_order")
    expect(shopOrderCall?.fields).toEqual(expect.arrayContaining(["shop_id"]))

    expect(post).toHaveBeenCalledTimes(1)
    const sent = post.mock.calls[0][0] as any
    expect(sent.order_id).toBe("order_1")
    expect(sent.order_display_id).toBe("101")
    expect(sent.currency_code).toBe("qar")
    expect(sent.shop_groups).toHaveLength(2)
    expect(sent.shop_groups[0].shop_id).toBe("s1")
    expect(sent.shop_groups[0].origin.source).toBe("none")
    expect(sent.shop_groups[1].origin.source).toBe("mall_shop")
    expect(sent.dropoff.name).toBe("Ada Lovelace")
    expect(sent.shop_groups[0].items[0]).toEqual({
      product_id: "p1",
      variant_id: "v1",
      title: "Product 1",
      variant_title: "Small",
      sku: "SKU-1",
      quantity: 2,
      thumbnail: "thumb1",
    })

    const logs = [
      ...logger.info.mock.calls,
      ...logger.warn.mock.calls,
      ...logger.error.mock.calls,
    ]
      .map((c: any[]) => c[0])
      .join("\n")
    expect(logs).toContain("fleet_sync_ok")
    expect(logs).not.toContain("buyer@example.com")
    expect(logs).not.toContain("Ada Lovelace")
    expect(logs).not.toContain("55551234")
  })

  it("falls back to 10% commission when the shop row is missing", async () => {
    const { query } = makeFakeQuery({
      commissions: {},
      existingShopOrders: [],
    })
    const { link, create } = makeLink()
    const post = makePost(async () => ({ created: true }))

    await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      post,
    })

    const s1Call = create.mock.calls.find(
      (c: any[]) => c[0].marketplace.shop_id === "s1"
    )
    expect(s1Call![0].data).toEqual({
      payout_status: "pending",
      payout_amount: 180,
      commission_amount: 20,
    })
    const s2Call = create.mock.calls.find(
      (c: any[]) => c[0].marketplace.shop_id === "s2"
    )
    expect(s2Call![0].data).toEqual({
      payout_status: "pending",
      payout_amount: 45,
      commission_amount: 5,
    })
  })

  it("isolates per-shop link failures and still syncs fleet", async () => {
    const logger = makeLogger()
    const { query } = makeFakeQuery({ existingShopOrders: [] })
    const { link, create } = makeLink(["s1"])
    const post = makePost(async () => ({ created: true }))

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      logger,
      post,
    })

    expect(create).toHaveBeenCalledTimes(2)
    expect(result.status).toBe("synced")
    expect(result.links_created).toBe(1)
    expect(result.links_failed).toBe(1)
    expect(post).toHaveBeenCalledTimes(1)
    expect(
      logger.error.mock.calls.map((c: any[]) => c[0]).join("\n")
    ).toContain("shop_order_link_failed")
  })

  it("returns failed when the fleet post fails and logs without PII", async () => {
    const logger = makeLogger()
    const { query } = makeFakeQuery({ existingShopOrders: [] })
    const { link } = makeLink()
    const post = makePost(async () => {
      throw new FleetSyncError("Fleet sync failed with status 503", {
        status: 503,
        code: "http_503",
        retryable: true,
        detail: "temporarily unavailable",
      })
    })

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      logger,
      post,
    })

    expect(result.status).toBe("failed")
    expect(result.links_created).toBe(2)
    expect(result.error).toEqual({
      message: "Fleet sync failed with status 503",
      status: 503,
      code: "http_503",
      retryable: true,
      detail: "temporarily unavailable",
    })
    const logs = [
      ...logger.info.mock.calls,
      ...logger.warn.mock.calls,
      ...logger.error.mock.calls,
    ]
      .map((c: any[]) => c[0])
      .join("\n")
    expect(logs).toContain("fleet_sync_failed")
    expect(logs).toContain("status=503")
    expect(logs).toContain("code=http_503")
    expect(logs).toContain("retryable=true")
    expect(logs).not.toContain("Ada Lovelace")
  })

  it("skips fleet sync when the payload is missing required fields", async () => {
    const logger = makeLogger()
    const order = makeOrder({
      shipping_address: {
        first_name: "Ada",
        last_name: "Lovelace",
        phone: "",
        address_1: "1 Main St",
        address_2: "",
        city: "Doha",
        province: "",
        metadata: { latitude: 25.28, longitude: 51.53 },
      },
    })
    const { query } = makeFakeQuery({ order, existingShopOrders: [] })
    const { link } = makeLink()
    const post = makePost()

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      logger,
      post,
    })

    expect(result.status).toBe("skipped")
    expect(result.reason).toBe("missing_payload")
    expect(result.missing).toContain("dropoff.phone")
    expect(result.links_created).toBe(2)
    expect(post).not.toHaveBeenCalled()
    expect(
      logger.warn.mock.calls.map((c: any[]) => c[0]).join("\n")
    ).toContain("fleet_sync_skipped")
  })

  it("allows a dropoff override to satisfy missing fields", async () => {
    const order = makeOrder({
      shipping_address: {
        first_name: "",
        last_name: "",
        phone: "",
        country_code: "QA",
        address_1: "1 Main St",
        address_2: "",
        city: "Doha",
        province: "",
        metadata: { latitude: 25.28, longitude: 51.53 },
      },
    })
    const { query } = makeFakeQuery({ order, existingShopOrders: [] })
    const { link } = makeLink()
    const post = makePost(async () => ({ created: true }))

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      dropoffOverride: { name: "Grace Hopper", phone: "5555 1234" },
      post,
    })

    expect(result.status).toBe("synced")
    expect((post.mock.calls[0][0] as any).dropoff.name).toBe("Grace Hopper")
    expect((post.mock.calls[0][0] as any).dropoff.phone).toBe("+97455551234")
  })

  it("skips fleet sync when an override phone is invalid", async () => {
    const logger = makeLogger()
    const { query } = makeFakeQuery({ existingShopOrders: [] })
    const { link } = makeLink()
    const post = makePost()

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      logger,
      dropoffOverride: { phone: "999" },
      post,
    })

    expect(result.status).toBe("skipped")
    expect(result.reason).toBe("missing_payload")
    expect(result.missing).toContain("dropoff.phone")
    expect(post).not.toHaveBeenCalled()
  })

  it("continues to fleet POST when the shop_order link stage fails", async () => {
    const logger = makeLogger()
    const { query } = makeFakeQuery({
      failShopOrderQuery: true,
      mallLinks: { s1: [mallLink("s1")], s2: [mallLink("s2")] },
    })
    const { link, create } = makeLink()
    const post = makePost(async () => ({ created: false, id: "fleet_1" }))

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      logger,
      post,
    })

    expect(result.status).toBe("replayed")
    expect(result.order_id).toBe("order_1")
    expect(result.shop_groups).toBe(2)
    expect(result.links_created).toBe(0)
    expect(result.links_failed).toBe(2)
    expect(result.fleet).toEqual({ created: false, id: "fleet_1" })
    expect(create).not.toHaveBeenCalled()
    expect(post).toHaveBeenCalledTimes(1)
    const sent = post.mock.calls[0][0] as any
    expect(sent.shop_groups).toHaveLength(2)
    expect(sent.shop_groups[0].origin.source).toBe("mall_shop")
    expect(
      logger.error.mock.calls.map((c: any[]) => c[0]).join("\n")
    ).toContain("shop_order_links_unavailable")
  })

  it("fails without posting when an origin query throws", async () => {
    const logger = makeLogger()
    const { query } = makeFakeQuery({
      existingShopOrders: [],
      failMallForShop: "s1",
    })
    const { link } = makeLink()
    const post = makePost()

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      logger,
      post,
    })

    expect(result.status).toBe("failed")
    expect(result.error?.code).toBe("origin_error")
    expect(result.links_created).toBe(2)
    expect(post).not.toHaveBeenCalled()
  })

  it.each([
    [{ created: true }, "synced"],
    [{ created: false }, "replayed"],
    [{ replayed: true }, "replayed"],
  ])("maps fleet response %j to %s", async (fleetResponse, expected) => {
    const { query } = makeFakeQuery({ existingShopOrders: [] })
    const { link } = makeLink()
    const post = makePost(async () => fleetResponse)

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      post,
    })

    expect(result.status).toBe(expected)
    expect(result.fleet).toEqual(fleetResponse)
  })

  it("resyncs a new shop group while skipping existing links", async () => {
    const order = makeOrder({
      items: [
        {
          id: "i1",
          product_id: "p1",
          variant_id: "v1",
          product_title: "Product 1",
          unit_price: 100,
          quantity: 1,
        },
        {
          id: "i3",
          product_id: "p3",
          variant_id: "v3",
          product_title: "Product 3",
          unit_price: 50,
          quantity: 1,
        },
      ],
    })
    const { query } = makeFakeQuery({
      order,
      existingShopOrders: [{ id: "link_1", shop_id: "s1" }],
      productShops: {
        p1: { id: "s1", name: "Shop One", commission_rate: 0.2 },
        p3: { id: "s3", name: "Shop Three", commission_rate: 0.25 },
      },
      commissions: { s3: 0.25 },
      mallLinks: { s3: [mallLink("s3")] },
    })
    const { link, create } = makeLink()
    const post = makePost(async () => ({ created: true }))

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      post,
    })

    expect(result.status).toBe("synced")
    expect(result.shop_groups).toBe(2)
    expect(result.links_created).toBe(1)
    expect(result.links_skipped).toBe(1)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].marketplace.shop_id).toBe("s3")
    expect(post.mock.calls[0][0].shop_groups).toHaveLength(2)
  })

  it("returns skipped when the order is not found", async () => {
    const logger = makeLogger()
    const { query, calls } = makeFakeQuery({ orderNotFound: true })
    const { link } = makeLink()
    const post = makePost()

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_missing",
      logger,
      post,
    })

    expect(result).toEqual({
      status: "skipped",
      order_id: "order_missing",
      shop_groups: 0,
      links_created: 0,
      links_skipped: 0,
      links_failed: 0,
      reason: "order_not_found",
    })
    expect(calls).toHaveLength(1)
    expect(logger.warn.mock.calls[0][0]).toContain("order_not_found")
    expect(post).not.toHaveBeenCalled()
  })

  it("returns skipped when the order has no resolvable shop groups", async () => {
    const logger = makeLogger()
    const { query, calls } = makeFakeQuery({
      productShops: {},
      existingShopOrders: [],
    })
    const { link } = makeLink()
    const post = makePost()

    const result = await syncOrderToFleet({
      query: query as any,
      link: link as any,
      orderId: "order_1",
      logger,
      post,
    })

    expect(result.status).toBe("skipped")
    expect(result.reason).toBe("no_shop_groups")
    expect(result.shop_groups).toBe(0)
    expect(calls.some((c) => c.entity === "shop_order")).toBe(false)
    expect(post).not.toHaveBeenCalled()
    expect(
      logger.warn.mock.calls.map((c: any[]) => c[0]).join("\n")
    ).toContain("order_has_no_shop_groups")
  })

  it("never throws for order-specific failures", async () => {
    const logger = makeLogger()
    const query = {
      graph: jest.fn(async () => {
        throw new Error("boom")
      }),
    }
    const result = await syncOrderToFleet({
      query: query as any,
      orderId: "order_1",
      logger,
    })
    expect(result.status).toBe("failed")
    expect(result.error?.code).toBe("unexpected_error")
    expect(result.order_id).toBe("order_1")
  })
})
