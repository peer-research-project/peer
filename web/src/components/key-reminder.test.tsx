// The reminder with its reading of the stores: which sign-ins raise it, and what each answer does. The rule itself is `lib/profile/key-reminder.test.ts`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { hookRuntime } = await import("@/test-support/hook-runtime");
  return { ...actual, ...hookRuntime.hooks, useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot() };
});

// The real stores, read plainly: zustand's own hook needs a React renderer, and this suite has none.
vi.mock("zustand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zustand")>();
  const { createStore } = await import("zustand/vanilla");
  const plain = (init: never) => {
    const api = createStore(init);
    return Object.assign((select: (state: unknown) => unknown = (state) => state) => select(api.getState()), api);
  };
  return { ...actual, create: (init?: never) => (init ? plain(init) : plain) };
});

const world = vi.hoisted(() => ({ pathname: "/" as string | null, settled: true, auth: "signed-in" }));
vi.mock("next/navigation", () => ({ usePathname: () => world.pathname }));
vi.mock("@/components/first-run", () => ({ useProfileSettled: () => world.settled }));
vi.mock("@/components/profile-sync", () => ({ useSyncGate: (select: (s: { authOutcome: string }) => unknown) => select({ authOutcome: world.auth }) }));

import { hookRuntime } from "@/test-support/hook-runtime";
import { resetKeyHintMemory } from "@/lib/briefing/key-hint";
import { ADD_KEY_HREF } from "@/lib/navigation/add-key-destination";
import { useKeyReminder } from "@/lib/profile/key-reminder";
import { useProfileStore } from "@/store/profile";
import { defaultProfile } from "@/types";
import { KEY_REMINDER, KeyReminder, KeyReminderDialog } from "./key-reminder";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
let kept: Map<string, string>;

/** One look at the page: the reminder's element, or null. */
async function look(): Promise<ReactElement<{ onAdd: () => void; onDecline: () => void }> | null> {
  const mounted = await hookRuntime.mount(() => KeyReminder());
  mounted.unmount();
  return mounted.value as never;
}
/** The page loaded again: what is only in memory is gone, what the browser keeps is not. */
const nextVisit = () => {
  useKeyReminder.setState({ quiet: false });
  resetKeyHintMemory();
};
const profile = (over: Record<string, unknown> = {}) =>
  useProfileStore.setState({ profile: { ...defaultProfile, onboardedAt: "2026-12-01T00:00:00.000Z", researchTopics: ["tide pools"], ...over } });
const withKey = { feedAiProvider: "anthropic", feedAiApiKey: "invented-key" };

beforeEach(() => {
  kept = new Map();
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
    dispatchEvent: () => true,
  });
  Object.assign(world, { pathname: "/", settled: true, auth: "signed-in" });
  nextVisit();
  profile();
});
afterEach(() => {
  vi.unstubAllGlobals();
  nextVisit();
  useProfileStore.setState({ profile: defaultProfile });
});

describe("KeyReminder — signing in on a device with no key", () => {
  it("asks a signed-in reader whose browser has no key", async () => {
    expect((await look())?.type).toBe(KeyReminderDialog);
  });

  it("asks nobody who has a key here, nobody signed out, and nothing before the sign-in's answer is in", async () => {
    profile(withKey);
    expect(await look()).toBeNull();
    profile();
    world.auth = "signed-out";
    expect(await look()).toBeNull();
    Object.assign(world, { auth: "signed-in", settled: false });
    expect(await look()).toBeNull();
  });

  it("No thanks: never again in this browser, whatever happens after — another visit, a sign-out and a sign-in", async () => {
    (await look())!.props.onDecline();
    expect(await look()).toBeNull();
    nextVisit();
    expect(await look()).toBeNull();
    useProfileStore.getState().logOut();
    profile();
    expect(await look()).toBeNull();
  });

  it("Add a key, and one is added: not asked again", async () => {
    (await look())!.props.onAdd();
    expect(await look()).toBeNull();
    profile(withKey);
    nextVisit();
    expect(await look()).toBeNull();
  });

  it("Add a key, and none is added: quiet for this visit, asked once more on the next", async () => {
    (await look())!.props.onAdd();
    expect(await look()).toBeNull();
    nextVisit();
    expect((await look())?.type).toBe(KeyReminderDialog);
  });

  it("signing out takes the key out of the browser, so the next sign-in here is asked", async () => {
    profile(withKey);
    expect(await look()).toBeNull();
    useProfileStore.getState().logOut();
    profile();
    expect((await look())?.type).toBe(KeyReminderDialog);
  });

  it("a new reader is not asked before the walkthrough, nor after meeting its key step on this visit", async () => {
    profile({ onboardedAt: null });
    expect(await look()).toBeNull();
    expect(read("src/app/welcome/page.tsx")).toMatch(/if \(key === "ai"\) quietKeyReminder\(\);/);
  });
});

describe("KeyReminderDialog", () => {
  const html = renderToStaticMarkup(<KeyReminderDialog onAdd={() => {}} onDecline={() => {}} />);

  it("is a modal dialog with a name, two answers, and the key step behind Add a key", () => {
    expect(html).toMatch(/<dialog[^>]*aria-modal="true"[^>]*aria-labelledby="key-reminder-title"/);
    expect(html).toContain(`>${KEY_REMINDER.decline}</button>`);
    expect(html).toMatch(new RegExp(`<a[^>]*href="${ADD_KEY_HREF.replace("?", "\\?")}"[^>]*>${KEY_REMINDER.add}</a>`));
  });

  it("says why the key is missing, how long one stays, and what a no means", () => {
    expect(KEY_REMINDER.body).toContain("only in the browser where you typed it");
    expect(KEY_REMINDER.body).toContain("until you sign out");
    expect(KEY_REMINDER.without).toContain("will not ask again in this browser");
    expect(KEY_REMINDER.without).toContain("Profile");
  });

  it("is mounted once, in the layout", () => {
    expect(read("src/app/layout.tsx").match(/<KeyReminder \/>/g)).toHaveLength(1);
  });
});
