import { describe, expect, it } from "vite-plus/test";

import {
  buildThreadActionMenuItems,
  threadActionRequiresOperate,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  cliResumeCommand: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  group: null,
  groups: [],
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    grouping: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

function allIds(state: ThreadActionMenuState): string[] {
  const flatten = (items: ReturnType<typeof buildThreadActionMenuItems>): string[] =>
    items.flatMap((item) => [item.id, ...(item.children ? flatten(item.children) : [])]);
  return flatten(buildThreadActionMenuItems(state));
}

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "group",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "group",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("offers the CLI resume command only when the provider can resume", () => {
    expect(allIds(baseState)).not.toContain("copy-cli-resume");
    expect(
      allIds({ ...baseState, cliResumeCommand: "cd /srv/app && claude --resume abc" }),
    ).toContain("copy-cli-resume");
  });

  it("offers opening beside the open thread only for another thread, including to read-only clients", () => {
    expect(allIds(baseState)).not.toContain("open-beside");
    expect(allIds({ ...baseState, canOpenBeside: true })).toContain("open-beside");
    expect(threadActionRequiresOperate("open-beside")).toBe(false);
  });

  it("offers existing groups, a new group, and the way back out", () => {
    const children = (state: ThreadActionMenuState) =>
      buildThreadActionMenuItems(state).find((item) => item.id === "group")?.children ?? [];
    expect(children(baseState).map((child) => child.id)).toEqual(["group:new"]);
    const grouped = children({ ...baseState, group: "Billing", groups: ["Billing", "Infra"] });
    expect(grouped.map((child) => [child.id, child.checked])).toEqual([
      ["group:set:Billing", true],
      ["group:set:Infra", false],
      ["group:new", undefined],
      ["group:remove", undefined],
    ]);
  });

  it("gives project and checkout moves separate menu actions", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      worktreePath: "/srv/worktrees/branch",
      canMoveCheckout: true,
      canMoveWorkspace: true,
    });
    expect(items.filter(({ id }) => id === "move-checkout" || id === "move-workspace")).toEqual([
      expect.objectContaining({ id: "move-checkout", label: "Move to local…" }),
      expect.objectContaining({ id: "move-workspace", label: "Move to project…" }),
    ]);
  });

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it.each([
    ["while the thread is running", { isRunning: true }],
    ["before any run has completed", { hasCompletedRun: false }],
  ])("omits mark unread %s", (_, overrides) => {
    const items = buildThreadActionMenuItems({ ...baseState, ...overrides });
    expect(items.map((item) => item.id)).not.toContain("mark-unread");
  });

  it("disables only rename where no inline title editor exists", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canRename: false });
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(["rename"]);
  });
});
