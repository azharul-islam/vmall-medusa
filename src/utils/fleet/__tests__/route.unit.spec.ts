import {
  handleFleetSync,
  mapFleetSyncResult,
  parseFleetSyncBody,
} from "../../../api/admin/orders/[id]/fleet-sync/route"

describe("parseFleetSyncBody", () => {
  it("accepts missing body and empty object", () => {
    expect(parseFleetSyncBody(undefined)).toEqual({ ok: true })
    expect(parseFleetSyncBody({})).toEqual({ ok: true })
  })

  it("parses and trims-agnostically accepts allowed dropoff fields, ignoring unknown keys", () => {
    const parsed = parseFleetSyncBody({
      dropoff: {
        name: "Ada",
        phone: "+97455551234",
        address: "Street",
        area: "Doha",
        notes: "note",
        lat: 25.28,
        lng: 51.53,
        unknown: "ignored",
      },
      extra: true,
    })
    expect(parsed).toEqual({
      ok: true,
      dropoff: {
        name: "Ada",
        phone: "+97455551234",
        address: "Street",
        area: "Doha",
        notes: "note",
        lat: 25.28,
        lng: 51.53,
      },
    })
  })

  it("rejects non-object bodies and non-object dropoff", () => {
    expect(parseFleetSyncBody(null)).toEqual({ ok: false })
    expect(parseFleetSyncBody([])).toEqual({ ok: false })
    expect(parseFleetSyncBody("str")).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: null })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: [] })).toEqual({ ok: false })
  })

  it("rejects wrong field types and out-of-range or non-finite coords", () => {
    expect(parseFleetSyncBody({ dropoff: { name: 123 } })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: { phone: null } })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: { lat: "25.3" } })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: { lat: 91 } })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: { lat: -91 } })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: { lng: 181 } })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: { lng: -181 } })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: { lat: NaN } })).toEqual({ ok: false })
    expect(parseFleetSyncBody({ dropoff: { lng: Infinity } })).toEqual({
      ok: false,
    })
  })

  it("accepts null and empty-string notes", () => {
    expect(parseFleetSyncBody({ dropoff: { notes: null } })).toEqual({
      ok: true,
      dropoff: { notes: null },
    })
    expect(parseFleetSyncBody({ dropoff: { notes: "" } })).toEqual({
      ok: true,
      dropoff: { notes: "" },
    })
    expect(parseFleetSyncBody({ dropoff: { notes: 12 } })).toEqual({ ok: false })
  })
})

describe("mapFleetSyncResult", () => {
  const base = {
    order_id: "order_1",
    shop_groups: 1,
    links_created: 1,
    links_skipped: 0,
    links_failed: 0,
  }

  it("maps order_not_found to 404", () => {
    expect(
      mapFleetSyncResult({
        ...base,
        status: "skipped",
        reason: "order_not_found",
      })
    ).toEqual({ status: 404, body: { error: "order_not_found" } })
  })

  it("maps missing payload skip to 422 invalid_payload with counts", () => {
    expect(
      mapFleetSyncResult({
        ...base,
        status: "skipped",
        reason: "missing_payload",
        missing: ["dropoff.phone"],
      })
    ).toEqual({
      status: 422,
      body: {
        error: "invalid_payload",
        missing: ["dropoff.phone"],
        links_created: 1,
        links_skipped: 0,
        links_failed: 0,
      },
    })
  })

  it("maps no shop groups skip to 422 order_has_no_shop_groups", () => {
    expect(
      mapFleetSyncResult({
        ...base,
        shop_groups: 0,
        links_created: 0,
        status: "skipped",
        reason: "no_shop_groups",
      })
    ).toEqual({ status: 422, body: { error: "order_has_no_shop_groups" } })
  })

  it("maps fleet 422 rejection to 422 fleet_rejected with detail", () => {
    expect(
      mapFleetSyncResult({
        ...base,
        status: "failed",
        error: {
          message: "rejected",
          status: 422,
          code: "http_422",
          retryable: false,
          detail: "bad dropoff",
        },
      })
    ).toEqual({
      status: 422,
      body: { error: "fleet_rejected", detail: "bad dropoff" },
    })
  })

  it("maps transient exhaustion and other failures to 502 fleet_sync_failed", () => {
    expect(
      mapFleetSyncResult({
        ...base,
        status: "failed",
        error: {
          message: "down",
          status: 503,
          code: "http_503",
          retryable: true,
          detail: "busy",
        },
      })
    ).toEqual({
      status: 502,
      body: { error: "fleet_sync_failed", detail: "busy" },
    })

    expect(
      mapFleetSyncResult({
        ...base,
        status: "failed",
        error: {
          message: "origin query failed",
          status: null,
          code: "origin_error",
          retryable: false,
        },
      })
    ).toEqual({
      status: 502,
      body: { error: "fleet_sync_failed", detail: "origin query failed" },
    })
  })

  it("maps success to 200 with status, fleet and link counts", () => {
    expect(
      mapFleetSyncResult({
        ...base,
        status: "replayed",
        fleet: { created: false, id: "fleet_1" },
      })
    ).toEqual({
      status: 200,
      body: {
        status: "replayed",
        fleet: { created: false, id: "fleet_1" },
        links_created: 1,
        links_skipped: 0,
        links_failed: 0,
      },
    })
  })
})

function makeRes() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(body: any) {
      this.body = body
      return this
    },
  }
  return res
}

function makeReq(body: any = undefined) {
  const services: Record<string, any> = {
    query: { graph: jest.fn() },
    link: { create: jest.fn() },
    logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  }
  return {
    params: { id: "order_1" },
    body,
    scope: { resolve: (key: string) => services[key] },
  } as any
}

describe("handleFleetSync", () => {
  it("returns 400 on invalid body without invoking sync", async () => {
    const syncOrder = jest.fn()
    const res = makeRes()
    await handleFleetSync(makeReq({ dropoff: { lat: 999 } }), res, {
      syncOrder: syncOrder as any,
    })
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ error: "invalid_body" })
    expect(syncOrder).not.toHaveBeenCalled()
  })

  it("forwards override and maps success to 200", async () => {
    const syncOrder = jest.fn(async () => ({
      status: "synced",
      order_id: "order_1",
      shop_groups: 1,
      links_created: 1,
      links_skipped: 0,
      links_failed: 0,
      fleet: { created: true },
    }))
    const res = makeRes()
    const req = makeReq({ dropoff: { name: "Ada", lat: 25.3, lng: 51.5 } })
    await handleFleetSync(req, res, { syncOrder: syncOrder as any })

    expect(syncOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: "order_1",
        dropoffOverride: { name: "Ada", lat: 25.3, lng: 51.5 },
      })
    )
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({
      status: "synced",
      fleet: { created: true },
      links_created: 1,
      links_skipped: 0,
      links_failed: 0,
    })
  })

  it("flags override_ignored when a replay response follows a dropoff override", async () => {
    const syncOrder = jest.fn(async () => ({
      status: "replayed",
      order_id: "order_1",
      shop_groups: 1,
      links_created: 0,
      links_skipped: 1,
      links_failed: 0,
      fleet: { created: false, id: "fleet_1" },
    }))
    const res = makeRes()
    const req = makeReq({ dropoff: { name: "Ada", notes: null } })
    await handleFleetSync(req, res, { syncOrder: syncOrder as any })

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({
      status: "replayed",
      fleet: { created: false, id: "fleet_1" },
      links_created: 0,
      links_skipped: 1,
      links_failed: 0,
      override_ignored: true,
    })
  })

  it("omits override_ignored for replays without an override and for synced responses", async () => {
    const replay = jest.fn(async () => ({
      status: "replayed",
      order_id: "order_1",
      shop_groups: 1,
      links_created: 0,
      links_skipped: 1,
      links_failed: 0,
      fleet: { created: false },
    }))
    const resReplayNoOverride = makeRes()
    await handleFleetSync(makeReq(), resReplayNoOverride, {
      syncOrder: replay as any,
    })
    expect(resReplayNoOverride.body).not.toHaveProperty("override_ignored")

    const synced = jest.fn(async () => ({
      status: "synced",
      order_id: "order_1",
      shop_groups: 1,
      links_created: 1,
      links_skipped: 0,
      links_failed: 0,
      fleet: { created: true },
    }))
    const resSynced = makeRes()
    await handleFleetSync(makeReq({ dropoff: { name: "Ada" } }), resSynced, {
      syncOrder: synced as any,
    })
    expect(resSynced.body).not.toHaveProperty("override_ignored")
  })

  it("maps a thrown sync error to 502", async () => {
    const syncOrder = jest.fn(async () => {
      throw new Error("unexpected")
    })
    const res = makeRes()
    await handleFleetSync(makeReq(), res, { syncOrder: syncOrder as any })
    expect(res.statusCode).toBe(502)
    expect(res.body).toEqual({
      error: "fleet_sync_failed",
      detail: "unexpected",
    })
  })
})
