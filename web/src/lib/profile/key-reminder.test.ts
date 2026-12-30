import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEY_HINT_EVENT, KEY_HINT_STORAGE_KEY, resetKeyHintMemory } from "@/lib/briefing/key-hint";
import {
  KEY_REMINDER_STORAGE_KEY,
  declineKeyReminder,
  keyReminderDeclined,
  keyReminderDue,
  quietKeyReminder,
  useKeyReminder,
} from "./key-reminder";

const owed = { settled: true, auth: "signed-in", hasKey: false, onboarded: true, declined: false, quiet: false, pathname: "/" } as const;

describe("keyReminderDue — signed in, no key here, never told no", () => {
  it("is owed on any page a reader lands on after signing in", () => {
    for (const pathname of ["/", "/search", "/saved", "/papers/openalex%3AW1", "/profiles"]) expect(keyReminderDue({ ...owed, pathname }), pathname).toBe(true);
  });

  it.each([
    ["the profile and the sign-in are still being read", { settled: false }],
    ["the sign-in check has not answered", { auth: "unknown" }],
    ["signed out", { auth: "signed-out" }],
    ["a copy with no sign-in", { auth: "unconfigured" }],
    ["there is a key", { hasKey: true }],
    ["a new reader, before the walkthrough", { onboarded: false }],
    ["the reader said no in this browser", { declined: true }],
    ["answered, or shown the key step, on this visit", { quiet: true }],
    ["no path yet", { pathname: null }],
    ["on the walkthrough", { pathname: "/welcome" }],
    ["on Profile, where the key goes", { pathname: "/profile" }],
    ["on the way back from the sign-in", { pathname: "/auth/callback" }],
  ] as const)("is not owed: %s", (_why, over) => {
    expect(keyReminderDue({ ...owed, ...over })).toBe(false);
  });
});

describe("what a no is remembered by", () => {
  let kept: Map<string, string>;
  let fired: string[];
  const storage = () => ({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  const browser = (localStorage: unknown) => vi.stubGlobal("window", { localStorage, dispatchEvent: (event: Event) => fired.push(event.type) });

  beforeEach(() => {
    kept = new Map();
    fired = [];
    resetKeyHintMemory();
    useKeyReminder.setState({ quiet: false });
    browser(storage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetKeyHintMemory();
    useKeyReminder.setState({ quiet: false });
  });

  it("No thanks is kept in the browser, holds on the next visit, and takes the home page's key row with it", () => {
    declineKeyReminder();
    expect([...kept]).toEqual([[KEY_REMINDER_STORAGE_KEY, "1"], [KEY_HINT_STORAGE_KEY, "1"]]);
    expect(fired).toEqual([KEY_HINT_EVENT]);
    useKeyReminder.setState({ quiet: false }); // the next visit
    expect(keyReminderDeclined()).toBe(true);
  });

  it("going to add a key is not a no: quiet for this visit, asked again on the next one", () => {
    quietKeyReminder();
    expect(useKeyReminder.getState().quiet).toBe(true);
    expect(kept.size).toBe(0);
    expect(keyReminderDeclined()).toBe(false);
  });

  it("a browser that keeps nothing: No thanks holds for the visit, and nothing breaks", () => {
    browser({
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    });
    expect(() => declineKeyReminder()).not.toThrow();
    expect(useKeyReminder.getState().quiet).toBe(true);
    expect(keyReminderDeclined()).toBe(false);
  });
});
