import {
  SOUND_STORAGE_KEY,
  enableChime,
  formatNewOrderMessage,
  getNotificationPermission,
  isChimeSupported,
  isNotificationPermissionDisabled,
  isNotificationSupported,
  notificationPermissionLabel,
  playChime,
  readSoundEnabled,
  requestNotificationPermission,
  shouldShowBrowserNotification,
  showNewOrderNotification,
  unlockChime,
  writeSoundEnabled,
  type KeyValueStorage,
} from "../vendor-alerts"
import type { VendorOrder } from "../vendor-orders"

function makeOrder(displayId: string | number, orderId = `order_${displayId}`) {
  return {
    shop_id: "shop_1",
    order_id: orderId,
    payout_status: null,
    payout_amount: null,
    commission_amount: null,
    order: {
      id: orderId,
      display_id: displayId,
      total: 10,
      currency_code: "usd",
      status: "pending",
      created_at: "2026-01-02T10:00:00Z",
      items: [],
      customer_area: null,
    },
    fleet: null,
  } satisfies VendorOrder
}

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & {
  data: Record<string, string>
} {
  const data = { ...initial }
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => {
      data[key] = value
    },
  }
}

describe("sound preference storage", () => {
  it("reads only the persisted '1' value as enabled", () => {
    expect(
      readSoundEnabled(memoryStorage({ [SOUND_STORAGE_KEY]: "1" }))
    ).toBe(true)
    expect(
      readSoundEnabled(memoryStorage({ [SOUND_STORAGE_KEY]: "0" }))
    ).toBe(false)
    expect(readSoundEnabled(memoryStorage())).toBe(false)
    expect(readSoundEnabled(null)).toBe(false)
    expect(readSoundEnabled(undefined)).toBe(false)
  })

  it("is safe when storage throws", () => {
    const throwing = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
    }
    expect(readSoundEnabled(throwing)).toBe(false)
    expect(() => writeSoundEnabled(true, throwing)).not.toThrow()
  })

  it("writes '1' and '0'", () => {
    const storage = memoryStorage()
    writeSoundEnabled(true, storage)
    expect(storage.data[SOUND_STORAGE_KEY]).toBe("1")
    writeSoundEnabled(false, storage)
    expect(storage.data[SOUND_STORAGE_KEY]).toBe("0")
    expect(() => writeSoundEnabled(true, null)).not.toThrow()
  })
})

describe("notification permission labels", () => {
  it("maps each permission state to its label", () => {
    expect(notificationPermissionLabel("default")).toBe(
      "Enable notifications"
    )
    expect(notificationPermissionLabel(undefined)).toBe(
      "Enable notifications"
    )
    expect(notificationPermissionLabel(null)).toBe("Enable notifications")
    expect(notificationPermissionLabel("granted")).toBe("Notifications on")
    expect(notificationPermissionLabel("denied")).toBe(
      "Notifications blocked"
    )
    expect(notificationPermissionLabel("unsupported")).toBe(
      "Notifications unsupported"
    )
  })

  it("disables the button for granted, denied and unsupported states", () => {
    expect(isNotificationPermissionDisabled("default")).toBe(false)
    expect(isNotificationPermissionDisabled(undefined)).toBe(false)
    expect(isNotificationPermissionDisabled("granted")).toBe(true)
    expect(isNotificationPermissionDisabled("denied")).toBe(true)
    expect(isNotificationPermissionDisabled("unsupported")).toBe(true)
  })

  it("decides when a browser notification should be shown", () => {
    expect(shouldShowBrowserNotification("granted", "hidden", true)).toBe(true)
    expect(shouldShowBrowserNotification("granted", "visible", false)).toBe(true)
    expect(shouldShowBrowserNotification("granted", "visible", true)).toBe(
      false
    )
    expect(shouldShowBrowserNotification("default", "hidden", false)).toBe(
      false
    )
    expect(shouldShowBrowserNotification("denied", "hidden", true)).toBe(false)
  })
})

describe("formatNewOrderMessage", () => {
  it("handles an empty batch", () => {
    expect(formatNewOrderMessage([])).toEqual({
      title: "No new orders",
      description: "",
      announcement: "",
      count: 0,
    })
  })

  it("formats a single order", () => {
    expect(formatNewOrderMessage([makeOrder("1001")])).toEqual({
      title: "New order received",
      description: "#1001",
      announcement: "New order received: #1001",
      count: 1,
    })
  })

  it("formats multiple orders", () => {
    expect(
      formatNewOrderMessage([makeOrder("1001"), makeOrder("1002")])
    ).toEqual({
      title: "2 new orders received",
      description: "#1001, #1002",
      announcement: "2 new orders received: #1001, #1002",
      count: 2,
    })
  })

  it("caps the listed labels with +N more", () => {
    const orders = [
      makeOrder("1001"),
      makeOrder("1002"),
      makeOrder("1003"),
      makeOrder("1004"),
      makeOrder("1005"),
    ]
    expect(formatNewOrderMessage(orders)).toEqual({
      title: "5 new orders received",
      description: "#1001, #1002, #1003 +2 more",
      announcement:
        "5 new orders received: #1001, #1002, #1003 and 2 more",
      count: 5,
    })
  })

  it("respects a custom cap", () => {
    expect(
      formatNewOrderMessage([makeOrder("1001"), makeOrder("1002")], 1)
    ).toEqual({
      title: "2 new orders received",
      description: "#1001 +1 more",
      announcement: "2 new orders received: #1001 and 1 more",
      count: 2,
    })
  })
})

describe("headless environment fallbacks", () => {
  it("reports unsupported notifications and no-ops safely in node", async () => {
    expect(isNotificationSupported()).toBe(false)
    expect(getNotificationPermission()).toBe("unsupported")
    await expect(requestNotificationPermission()).resolves.toBe("unsupported")
    expect(
      showNewOrderNotification([makeOrder("1001")], () => undefined)
    ).toBe(false)
  })

  it("reports unsupported WebAudio and no-ops safely in node", async () => {
    expect(isChimeSupported()).toBe(false)
    await expect(unlockChime()).resolves.toBe(false)
    await expect(enableChime()).resolves.toBe(false)
    expect(playChime()).toBe(false)
  })
})
