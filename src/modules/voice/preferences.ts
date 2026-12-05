export const LIVE_VOICE_THRESHOLD_DEFAULT = 70;

const storageKey = "rforce-live-voice-threshold";
const changeEvent = "rforce-live-voice-threshold-change";

/** Logarithmic microphone level: 0–100 maps −60–0 dBFS; 70 means −18 dBFS. */
export function getLiveVoiceThreshold(): number {
  if (typeof window === "undefined") return LIVE_VOICE_THRESHOLD_DEFAULT;
  try {
    const stored = window.localStorage.getItem(storageKey);
    return stored !== null && /^(?:100|[1-9]?\d)$/.test(stored) ? Number(stored) : LIVE_VOICE_THRESHOLD_DEFAULT;
  } catch {
    return LIVE_VOICE_THRESHOLD_DEFAULT;
  }
}

/** Persists before notifying; unavailable or blocked storage is a failed save. */
export function setLiveVoiceThreshold(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw new RangeError("Microphone threshold must be a whole number from 0 to 100.");
  }
  if (typeof window === "undefined") throw new Error("Microphone preferences can only be saved in this browser.");
  window.localStorage.setItem(storageKey, String(value));
  window.dispatchEvent(new CustomEvent(changeEvent));
}

export function subscribeLiveVoiceThreshold(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const target = window;
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== storageKey) return;
    try {
      if (event.storageArea !== target.localStorage) return;
    } catch {
      return;
    }
    listener();
  };
  target.addEventListener(changeEvent, listener);
  target.addEventListener("storage", onStorage);
  return () => {
    target.removeEventListener(changeEvent, listener);
    target.removeEventListener("storage", onStorage);
  };
}
