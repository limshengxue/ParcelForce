import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { getLiveVoiceThreshold, LIVE_VOICE_THRESHOLD_DEFAULT, setLiveVoiceThreshold, subscribeLiveVoiceThreshold } from "../src/modules/voice/preferences";

const storageKey = "rforce-live-voice-threshold";

class BrowserStorage implements Storage {
  private values = new Map<string, string>();
  readError = false;
  writeError = false;
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) {
    if (this.readError) throw new Error("Storage access denied");
    return this.values.get(key) ?? null;
  }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) {
    if (this.writeError) throw new Error("Storage quota exceeded");
    this.values.set(key, value);
  }
}

function replaceGlobal(t: TestContext, key: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

function browser(t: TestContext) {
  const localStorage = new BrowserStorage();
  const sessionStorage = new BrowserStorage();
  const target = Object.assign(new EventTarget(), { localStorage, sessionStorage });
  replaceGlobal(t, "window", target);
  replaceGlobal(t, "CustomEvent", class extends Event {});
  const storageEvent = (key: string | null, storageArea: Storage | null = localStorage) => {
    const event = new Event("storage");
    Object.defineProperties(event, { key: { value: key }, storageArea: { value: storageArea } });
    target.dispatchEvent(event);
  };
  return { target, localStorage, sessionStorage, storageEvent };
}

test("server snapshots use the default and cannot pretend to save browser preferences", t => {
  replaceGlobal(t, "window", undefined);
  assert.equal(LIVE_VOICE_THRESHOLD_DEFAULT, 70);
  assert.equal(getLiveVoiceThreshold(), 70);
  let notifications = 0;
  const unsubscribe = subscribeLiveVoiceThreshold(() => { notifications++; });
  assert.throws(() => setLiveVoiceThreshold(50), /only be saved in this browser/);
  unsubscribe();
  assert.equal(notifications, 0);
});

test("stored thresholds retain integer bounds and reject malformed or out-of-range values", t => {
  const { localStorage } = browser(t);
  assert.equal(getLiveVoiceThreshold(), 70);
  for (const value of [0, 1, 69, 70, 99, 100]) {
    localStorage.setItem(storageKey, String(value));
    assert.equal(getLiveVoiceThreshold(), value);
  }
  for (const value of ["", " ", "-1", "101", "70.5", "NaN", "Infinity", "null", "false", "loud"]) {
    localStorage.setItem(storageKey, value);
    assert.equal(getLiveVoiceThreshold(), 70, value);
  }
  localStorage.readError = true;
  assert.equal(getLiveVoiceThreshold(), 70);
});

test("successful saves persist immediately and notify all same-document subscribers with the saved snapshot", t => {
  const { localStorage } = browser(t);
  const first: number[] = [], second: number[] = [];
  const unsubscribeFirst = subscribeLiveVoiceThreshold(() => { first.push(getLiveVoiceThreshold()); });
  const unsubscribeSecond = subscribeLiveVoiceThreshold(() => { second.push(getLiveVoiceThreshold()); });
  setLiveVoiceThreshold(0);
  assert.equal(localStorage.getItem(storageKey), "0");
  setLiveVoiceThreshold(100);
  assert.equal(localStorage.getItem(storageKey), "100");
  assert.deepEqual(first, [0, 100]);
  assert.deepEqual(second, [0, 100]);
  unsubscribeFirst();
  setLiveVoiceThreshold(70);
  assert.deepEqual(first, [0, 100]);
  assert.deepEqual(second, [0, 100, 70]);
  unsubscribeSecond();
});

test("invalid writes preserve the saved threshold without notifying consumers", t => {
  const { localStorage } = browser(t);
  localStorage.setItem(storageKey, "60");
  let notifications = 0;
  const unsubscribe = subscribeLiveVoiceThreshold(() => { notifications++; });
  for (const value of [-1, 101, 0.5, NaN, Infinity, -Infinity, "70", null, undefined]) {
    assert.throws(() => setLiveVoiceThreshold(value as number), RangeError);
  }
  assert.equal(getLiveVoiceThreshold(), 60);
  assert.equal(localStorage.getItem(storageKey), "60");
  assert.equal(notifications, 0);
  unsubscribe();
});

test("blocked storage and failed persistence never apply a threshold or announce a save", t => {
  const { target, localStorage } = browser(t);
  localStorage.setItem(storageKey, "60");
  let notifications = 0;
  const unsubscribe = subscribeLiveVoiceThreshold(() => { notifications++; });
  localStorage.writeError = true;
  assert.throws(() => setLiveVoiceThreshold(80), /quota exceeded/);
  assert.equal(getLiveVoiceThreshold(), 60);
  assert.equal(notifications, 0);
  Object.defineProperty(target, "localStorage", { configurable: true, get() { throw new Error("Storage access denied"); } });
  assert.equal(getLiveVoiceThreshold(), 70);
  assert.throws(() => setLiveVoiceThreshold(80), /access denied/);
  assert.equal(notifications, 0);
  unsubscribe();
});

test("cross-tab changes and local storage clear refresh consumers, but unrelated storage does not", t => {
  const { localStorage, sessionStorage, storageEvent } = browser(t);
  const snapshots: number[] = [];
  const unsubscribe = subscribeLiveVoiceThreshold(() => { snapshots.push(getLiveVoiceThreshold()); });
  localStorage.setItem(storageKey, "42");
  storageEvent(storageKey);
  localStorage.setItem(storageKey, "invalid");
  storageEvent(storageKey);
  localStorage.clear();
  storageEvent(null);
  assert.deepEqual(snapshots, [42, 70, 70]);
  storageEvent("rforce-theme");
  storageEvent(storageKey, sessionStorage);
  storageEvent(null, sessionStorage);
  storageEvent(storageKey, null);
  assert.deepEqual(snapshots, [42, 70, 70]);
  unsubscribe();
  localStorage.setItem(storageKey, "10");
  storageEvent(storageKey);
  assert.deepEqual(snapshots, [42, 70, 70]);
});
