import { assert, it } from "@effect/vitest";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import { sessionRules } from "./adapter.ts";

type Rules = ReturnType<typeof sessionRules>;

const policyOf = (
  runtimeMode: ProviderAdapter.ProviderAdapterRuntimePolicy["runtimeMode"],
  securityMode?: boolean,
) =>
  ProviderAdapter.ProviderAdapterRuntimePolicy.make({
    runtimeMode,
    interactionMode: "default",
    cwd: null,
    ...(securityMode === undefined ? {} : { securityMode }),
  });

const userTools = {
  denyNativeBrowser: false,
  denyNativeScheduler: false,
  mcpServers: [],
  staleMcpServers: [],
  disabledSkills: [],
};

// Rules use resource "*" throughout here, so the last matching action decides the effect.
const effectiveEffect = (rules: Rules, action: string) =>
  rules.findLast((entry) => entry.action === "*" || entry.action === action)?.effect;

it("denies the native shell and network tools in security mode, even under full access", () => {
  const secure = sessionRules(policyOf("full-access", true), [], [], null, userTools);
  // The box's MCP toolkit is the sole executor; shell/exec and web tools are off regardless of mode.
  for (const action of ["shell", "execute", "webfetch", "websearch", "codesearch"])
    assert.equal(effectiveEffect(secure, action), "deny", action);

  const secureApproval = sessionRules(policyOf("approval-required", true), [], [], null, userTools);
  assert.equal(effectiveEffect(secureApproval, "shell"), "deny");

  // Without security mode, full access allows the native shell as before.
  const open = sessionRules(policyOf("full-access"), [], [], null, userTools);
  assert.equal(effectiveEffect(open, "shell"), "allow");
});
