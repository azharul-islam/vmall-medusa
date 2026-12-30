/**
 * Vendor dashboard alert helpers: sound preference storage, browser
 * notification labels/permission, batch message formatting and a tiny
 * feature-detected WebAudio chime.
 *
 * All browser APIs are guarded so this module is safe to import in the Jest
 * node environment.
 */

import { orderDisplayLabel, type VendorOrder } from "./vendor-orders"

export const SOUND_STORAGE_KEY = "vmall.vendor.sound_enabled"
export const NEW_ORDER_NOTIFICATION_TAG = "vmall-vendor-new-orders"

export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Reads the persisted sound preference (`"1"` = enabled). Never throws. */
export function readSoundEnabled(
  storage: Pick<KeyValueStorage, "getItem"> | null | undefined
): boolean {
  if (!storage) return false
  try {
    return storage.getItem(SOUND_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

/** Persists the sound preference as `"1"` / `"0"`. Never throws. */
export function writeSoundEnabled(
  enabled: boolean,
  storage: Pick<KeyValueStorage, "setItem"> | null | undefined
): void {
  if (!storage) return
  try {
    storage.setItem(SOUND_STORAGE_KEY, enabled ? "1" : "0")
  } catch {
    // Storage can be unavailable (private mode, quota, disabled cookies).
  }
}

export type VendorNotificationPermission =
  | NotificationPermission
  | "unsupported"
  | null
  | undefined

export function notificationPermissionLabel(
  permission: VendorNotificationPermission
): string {
  switch (permission) {
    case "granted":
      return "Notifications on"
    case "denied":
      return "Notifications blocked"
    case "unsupported":
      return "Notifications unsupported"
    default:
      return "Enable notifications"
  }
}

export function isNotificationPermissionDisabled(
  permission: VendorNotificationPermission
): boolean {
  return (
    permission === "granted" ||
    permission === "denied" ||
    permission === "unsupported"
  )
}

export function isNotificationSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as any).Notification === "function"
  )
}

export function getNotificationPermission(): VendorNotificationPermission {
  if (!isNotificationSupported()) return "unsupported"
  try {
    return window.Notification.permission
  } catch {
    return "unsupported"
  }
}

export async function requestNotificationPermission(): Promise<VendorNotificationPermission> {
  if (!isNotificationSupported()) return "unsupported"
  try {
    const result = await window.Notification.requestPermission()
    return result ?? getNotificationPermission()
  } catch {
    return getNotificationPermission()
  }
}

/**
 * Only notify when the vendor has granted permission AND is not actively
 * viewing the dashboard (tab hidden or window unfocused).
 */
export function shouldShowBrowserNotification(
  permission: VendorNotificationPermission,
  visibilityState: string | null | undefined,
  hasFocus: boolean
): boolean {
  if (permission !== "granted") return false
  return visibilityState !== "visible" || !hasFocus
}

export interface NewOrderMessage {
  title: string
  description: string
  announcement: string
  count: number
}

export const DEFAULT_MESSAGE_LIST_LIMIT = 3

/**
 * Summarizes a poll batch into a toast title/description and an aria-live
 * announcement. Handles single/multiple orders and caps the listed labels.
 */
export function formatNewOrderMessage(
  orders: VendorOrder[],
  maxListed: number = DEFAULT_MESSAGE_LIST_LIMIT
): NewOrderMessage {
  const list = Array.isArray(orders) ? orders : []
  const count = list.length
  if (count === 0) {
    return { title: "No new orders", description: "", announcement: "", count: 0 }
  }

  const labels = list.map((order) => orderDisplayLabel(order))

  if (count === 1) {
    const label = labels[0]
    return {
      title: "New order received",
      description: label,
      announcement: `New order received: ${label}`,
      count,
    }
  }

  const limit = Math.max(0, maxListed)
  const shown = labels.slice(0, limit)
  const remaining = count - shown.length
  const title = `${count} new orders received`
  const description =
    shown.length === 0
      ? `+${remaining} more`
      : remaining > 0
        ? `${shown.join(", ")} +${remaining} more`
        : shown.join(", ")
  const announcement =
    shown.length === 0
      ? `${title}: ${remaining} more`
      : remaining > 0
        ? `${title}: ${shown.join(", ")} and ${remaining} more`
        : `${title}: ${shown.join(", ")}`

  return { title, description, announcement, count }
}

/**
 * Shows one summarized browser notification for a batch. Skipped unless
 * permission is granted and the page is hidden/unfocused. Clicking focuses the
 * window, opens the Orders tab and closes the notification. Never throws.
 */
export function showNewOrderNotification(
  orders: VendorOrder[],
  onOpenOrders: () => void
): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false
  }
  if (!isNotificationSupported()) return false
  const permission = getNotificationPermission()
  let hasFocus = true
  try {
    hasFocus = document.hasFocus()
  } catch {
    hasFocus = false
  }
  if (
    !shouldShowBrowserNotification(
      permission,
      document.visibilityState,
      hasFocus
    )
  ) {
    return false
  }
  if (orders.length === 0) return false

  const message = formatNewOrderMessage(orders)
  try {
    const notification = new window.Notification(message.title, {
      body: message.description,
      tag: NEW_ORDER_NOTIFICATION_TAG,
    })
    notification.onclick = () => {
      try {
        window.focus()
        onOpenOrders()
        notification.close()
      } catch {
        // Best-effort focus/click handling only.
      }
    }
    return true
  } catch {
    return false
  }
}

type AudioContextConstructor = new () => AudioContext

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null
  const candidate = window as any
  const Ctor = candidate.AudioContext ?? candidate.webkitAudioContext
  return typeof Ctor === "function" ? (Ctor as AudioContextConstructor) : null
}

export function isChimeSupported(): boolean {
  return getAudioContextConstructor() !== null
}

let sharedAudioContext: AudioContext | null = null

function getOrCreateAudioContext(): AudioContext | null {
  if (sharedAudioContext) return sharedAudioContext
  const Ctor = getAudioContextConstructor()
  if (!Ctor) return null
  try {
    sharedAudioContext = new Ctor()
    return sharedAudioContext
  } catch {
    return null
  }
}

function playTone(context: AudioContext): boolean {
  try {
    const now = context.currentTime
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = "sine"
    oscillator.frequency.setValueAtTime(880, now)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.2, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(now)
    oscillator.stop(now + 0.32)
    return true
  } catch {
    return false
  }
}

/**
 * Creates/resumes the shared AudioContext. Must be called from a user gesture
 * (or on a pointerdown after a persisted preference). Returns whether the
 * context is running.
 */
export async function unlockChime(): Promise<boolean> {
  const context = getOrCreateAudioContext()
  if (!context) return false
  try {
    if (context.state === "suspended") {
      await context.resume()
    }
    return context.state === "running"
  } catch {
    return false
  }
}

/** Plays the chime only when there is already a running context. */
export function playChime(): boolean {
  if (!sharedAudioContext || sharedAudioContext.state !== "running") {
    return false
  }
  return playTone(sharedAudioContext)
}

/**
 * User-gesture enable helper: creates/resumes the context and plays the
 * confirmation tone. Returns false when WebAudio is unavailable or blocked.
 */
export async function enableChime(): Promise<boolean> {
  const ready = await unlockChime()
  if (!ready) return false
  return playChime()
}
