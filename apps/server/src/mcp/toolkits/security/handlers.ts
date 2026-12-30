import { CommandId, FindingId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { OrchestrationV2Finding } from "@t3tools/contracts/orchestrationV2";
import {
  SecurityMcpFailure,
  type SecurityFindingInput,
  type SecurityFindingResult,
  type SecurityShellInput,
  type SecurityShellResult,
} from "@t3tools/contracts/securityMcp";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { OrchestratorV2DispatchResult } from "../../../orchestration-v2/Orchestrator.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as BoxManagerModule from "../../../security/BoxManager.ts";
import { type EngagementDirError } from "../../../security/engagementDir.ts";
import * as BoxTerminalsModule from "../../../security/BoxTerminals.ts";
import type { TerminalResult } from "../../../security/BoxTerminals.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { dispatchFailure, readThread, unavailable } from "../../threadAccess.ts";
import { SecurityToolkit } from "./tools.ts";

type BoxFailure =
  | BoxManagerModule.BoxUnavailableError
  | BoxTerminalsModule.BoxTerminalError
  | EngagementDirError;

const asFailure = (error: BoxFailure): SecurityMcpFailure => {
  switch (error._tag) {
    case "EngagementDirError":
      return new SecurityMcpFailure({ code: "invalid_request", message: error.message });
    case "BoxTerminalError":
      return new SecurityMcpFailure({ code: "terminal_error", message: error.message });
    default:
      return new SecurityMcpFailure({
        code: error.reason === "docker_unavailable" ? "docker_unavailable" : "box_failed",
        message: error.message,
      });
  }
};

const terminalResult = (
  action: SecurityShellInput["action"],
  terminal: TerminalResult,
): SecurityShellResult => ({ action, terminal });

const findingFromEvents = (
  dispatched: OrchestratorV2DispatchResult,
  type: "finding.added" | "finding.updated",
): OrchestrationV2Finding | undefined => {
  const stored = dispatched.storedEvents.find((entry) => entry.event.type === type);
  return stored !== undefined &&
    (stored.event.type === "finding.added" || stored.event.type === "finding.updated")
    ? stored.event.payload
    : undefined;
};

const handlers = {
  security_shell: McpToolAccess.actsAsCaller((input: SecurityShellInput) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.requireMcpCapability("security").pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line t3code/require-error-cause -- the denial is encoded to the agent
            new SecurityMcpFailure({
              code: "capability_denied",
              message: "This thread is not a security engagement.",
            }),
        ),
      );

      const {
        projection: { thread },
      } = yield* readThread();
      const securityMode = thread.securityMode;
      if (securityMode == null)
        return yield* new SecurityMcpFailure({
          code: "invalid_request",
          message: "This thread is not a security engagement.",
        });

      const projects = yield* Project.ProjectService;
      const project = yield* projects.getById(thread.projectId).pipe(Effect.mapError(unavailable));
      if (Option.isNone(project))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The project was not found.",
        });

      const boxes = yield* BoxManagerModule.BoxManager;
      const terminals = yield* BoxTerminalsModule.BoxTerminals;
      const handle = yield* boxes
        .ensureBox({
          environmentId: scope.environmentId,
          workspaceRoot: project.value.workspaceRoot,
          engagementDir: securityMode.engagementDir,
        })
        .pipe(Effect.mapError(asFailure));

      const timeout = (seconds: number | undefined) =>
        seconds === undefined ? undefined : Duration.seconds(seconds);

      const box = <A>(effect: Effect.Effect<A, BoxFailure>) =>
        effect.pipe(Effect.mapError(asFailure));

      switch (input.action) {
        case "list": {
          const open = yield* box(terminals.list(handle));
          return { action: input.action, terminals: open } satisfies SecurityShellResult;
        }
        case "new_terminal": {
          const result = yield* box(
            terminals.newTerminal(handle, { terminalId: input.terminalId }),
          );
          return terminalResult(input.action, result);
        }
        case "run": {
          if (input.command === undefined)
            return yield* new SecurityMcpFailure({
              code: "invalid_request",
              message: 'action "run" requires a command.',
            });
          const result = yield* box(
            terminals.run(handle, {
              terminalId: input.terminalId,
              command: input.command,
              timeout: timeout(input.timeoutSeconds),
            }),
          );
          return terminalResult(input.action, result);
        }
        case "send_input": {
          if (input.terminalId === undefined || input.inputs === undefined)
            return yield* new SecurityMcpFailure({
              code: "invalid_request",
              message: 'action "send_input" requires a terminalId and inputs.',
            });
          const result = yield* box(
            terminals.sendInput(handle, {
              terminalId: input.terminalId,
              inputs: input.inputs,
              timeout: timeout(input.timeoutSeconds),
            }),
          );
          return terminalResult(input.action, result);
        }
        case "wait": {
          if (input.terminalId === undefined)
            return yield* new SecurityMcpFailure({
              code: "invalid_request",
              message: 'action "wait" requires a terminalId.',
            });
          const result = yield* box(
            terminals.wait(handle, {
              terminalId: input.terminalId,
              seconds: input.seconds ?? 10,
            }),
          );
          return terminalResult(input.action, result);
        }
        case "close": {
          if (input.terminalId === undefined)
            return yield* new SecurityMcpFailure({
              code: "invalid_request",
              message: 'action "close" requires a terminalId.',
            });
          yield* box(terminals.close(handle, { terminalId: input.terminalId }));
          return { action: input.action } satisfies SecurityShellResult;
        }
      }
    }),
  ),
  security_finding: McpToolAccess.actsAsCaller((input: SecurityFindingInput) =>
    Effect.gen(function* () {
      yield* McpInvocationContext.requireMcpCapability("security").pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line t3code/require-error-cause -- the denial is encoded to the agent
            new SecurityMcpFailure({
              code: "capability_denied",
              message: "This thread is not a security engagement.",
            }),
        ),
      );

      const {
        projection: { thread },
      } = yield* readThread();
      if (thread.securityMode == null)
        return yield* new SecurityMcpFailure({
          code: "invalid_request",
          message: "This thread is not a security engagement.",
        });

      const random = yield* SecureRandom.SecureRandom;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      if (input.cvssVector !== undefined && input.cvssScore === undefined)
        return yield* new SecurityMcpFailure({
          code: "invalid_request",
          message: "cvssVector requires cvssScore.",
        });
      // Setting cvssScore replaces the whole CVSS (score + vector); omitting it leaves CVSS unchanged.
      const cvss =
        input.cvssScore === undefined
          ? undefined
          : {
              score: input.cvssScore,
              ...(input.cvssVector === undefined ? {} : { vector: input.cvssVector }),
            };

      if (input.action === "add") {
        if (
          input.title === undefined ||
          input.severity === undefined ||
          input.description === undefined
        )
          return yield* new SecurityMcpFailure({
            code: "invalid_request",
            message: 'action "add" requires a title, severity, and description.',
          });
        // A client-supplied key makes a retried add idempotent (same command id and finding id);
        // otherwise each add is a fresh finding. It has no effect on updates.
        const addKey = input.clientRequestId ?? (yield* random.uuidV4());
        const dispatched = yield* threadManagement
          .dispatch({
            type: "thread.finding.add",
            commandId: CommandId.make(`command:mcp:finding:add:${thread.id}:${addKey}`),
            threadId: thread.id,
            findingId: FindingId.make(addKey),
            draft: {
              title: input.title,
              severity: input.severity,
              ...(input.status === undefined ? {} : { status: input.status }),
              ...(cvss === undefined ? {} : { cvss }),
              ...(input.owasp === undefined ? {} : { owasp: input.owasp }),
              ...(input.cwe === undefined ? {} : { cwe: input.cwe }),
              description: input.description,
              ...(input.affected === undefined ? {} : { affected: input.affected }),
              ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
              ...(input.recommendation === undefined
                ? {}
                : { recommendation: input.recommendation }),
            },
          })
          .pipe(Effect.mapError(dispatchFailure));
        const finding = findingFromEvents(dispatched, "finding.added");
        if (finding === undefined) return yield* unavailable();
        return { action: input.action, finding } satisfies SecurityFindingResult;
      }

      if (input.findingId === undefined)
        return yield* new SecurityMcpFailure({
          code: "invalid_request",
          message: 'action "update" requires a findingId.',
        });
      const updateCommandId = CommandId.make(
        `command:mcp:finding:update:${thread.id}:${yield* random.uuidV4()}`,
      );
      const dispatched = yield* threadManagement
        .dispatch({
          type: "thread.finding.update",
          commandId: updateCommandId,
          threadId: thread.id,
          findingId: FindingId.make(input.findingId),
          patch: {
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.severity === undefined ? {} : { severity: input.severity }),
            ...(input.status === undefined ? {} : { status: input.status }),
            ...(cvss === undefined ? {} : { cvss }),
            ...(input.owasp === undefined ? {} : { owasp: input.owasp }),
            ...(input.cwe === undefined ? {} : { cwe: input.cwe }),
            ...(input.description === undefined ? {} : { description: input.description }),
            ...(input.affected === undefined ? {} : { affected: input.affected }),
            ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
            ...(input.recommendation === undefined ? {} : { recommendation: input.recommendation }),
          },
        })
        .pipe(Effect.mapError(dispatchFailure));
      const finding = findingFromEvents(dispatched, "finding.updated");
      if (finding === undefined) return yield* unavailable();
      return { action: input.action, finding } satisfies SecurityFindingResult;
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof SecurityToolkit.tools>;

export const layer = McpToolAccess.toLayer(SecurityToolkit, handlers);
