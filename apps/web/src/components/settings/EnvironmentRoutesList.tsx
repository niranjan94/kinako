import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  canRemoveRoute,
  ConnectionOnboarding,
  type ConnectionRoute,
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteLabelText,
  connectionRoutes,
  isLearned,
  isPairedOverConnect,
  isRelayLearnedRoute,
  pendingRouteOrder,
  routeHttpBaseUrl,
  signsInThroughConnect,
} from "@t3tools/client-runtime/connection";
import { sameRowOrder } from "@t3tools/client-runtime/grouped-row-drag";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthAccessWriteScope, type AuthEnvironmentScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { GripVerticalIcon, PlusIcon, XIcon } from "lucide-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { environmentCatalog } from "~/connection/catalog";
import { addRouteOverConnection, pairRouteDirectly } from "~/connection/onboarding";
import { cn } from "~/lib/utils";
import type { EnvironmentPresentation } from "~/state/environments";
import { useEnvironmentSessionScopes, usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { usePublicRouteStatus } from "./PublicRouteSettings";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function EnvironmentRoutesList({
  environment,
  onAddRoute,
}: {
  readonly environment: EnvironmentPresentation;
  readonly onAddRoute: () => void;
}) {
  const saved = connectionRoutes(environment.entry);
  const savedIds = saved.map((route) => connectionRouteId(route.target));
  const [pending, setPending] = useState<ReadonlyArray<string> | null>(null);
  const shownPending = pendingRouteOrder(pending, savedIds);
  // Dropped during render so a stale order never outlives the save it was for.
  if (pending !== null && shownPending === null) setPending(null);
  const order: Array<string> = shownPending === null ? savedIds : [...shownPending];
  // Discovery can move a different route under a stationary pointer.
  const [dragOrder, setDragOrder] = useState<ReadonlyArray<string> | null>(null);
  if (dragOrder !== null && !sameRowOrder(dragOrder, order)) setDragOrder(null);
  const byId = new Map(saved.map((route) => [connectionRouteId(route.target), route]));
  const routes = order.flatMap((id) => byId.get(id) ?? []);

  const gt = useGT();
  const messages = useMessages();
  const prepared = usePreparedConnection(environment.environmentId);
  const activeRouteId =
    prepared._tag === "Some" && environment.connection.phase === "connected"
      ? connectionRouteId(prepared.value.target)
      : null;
  const reorder = useAtomCommand(environmentCatalog.reorderRoutes, "Reorder routes");
  const removeRoute = useAtomCommand(environmentCatalog.removeRoute, "Remove route");
  const pairDirectly = useAtomCommand(pairRouteDirectly, "Pair directly");
  const [pairingRouteId, setPairingRouteId] = useState<string | null>(null);
  // A code is minted over the live session, on a host that can bind it to this device.
  const canMintDirectPairing =
    signsInThroughConnect(
      routes.find((route) => connectionRouteId(route.target) === activeRouteId),
    ) &&
    prepared._tag === "Some" &&
    ConnectionOnboarding.supportsDirectPairing(prepared.value.descriptor);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const pairRouteAndReport = async (routeId: string) => {
    setPairingRouteId(routeId);
    const result = await pairDirectly({ environmentId: environment.environmentId, routeId });
    setPairingRouteId(null);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not pair directly`,
        description: errorDisplayMessage(failure, messages) ?? undefined,
      }),
    );
  };

  const confirmRemove = async (route: ConnectionRoute) => {
    const address = connectionRouteAddress(route);
    const confirmed = await requestConfirmDialog(
      address === null
        ? gt`Remove ${{ route: connectionRouteLabelText(route, messages) }} route?`
        : gt`Remove ${{ route: connectionRouteLabelText(route, messages) }} route?
${{ address }}`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return;
    await removeRoute({
      environmentId: environment.environmentId,
      routeId: connectionRouteId(route.target),
    });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDragOrder(null);
    if (event.over === null || event.active.id === event.over.id) return;
    const from = order.indexOf(String(event.active.id));
    const to = order.indexOf(String(event.over.id));
    if (from === -1 || to === -1) return;
    const next = arrayMove(order, from, to);
    setPending(next);
    void reorder({ environmentId: environment.environmentId, routeIds: next }).then((result) => {
      if (result._tag === "Failure") setPending(null);
    });
  };

  return (
    <div className="mt-2 border-t border-border/50 py-2">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragStart={() => setDragOrder(order)}
        onDragCancel={() => setDragOrder(null)}
        cancelDrop={() => dragOrder === null}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          <ol aria-label={gt`Routes to ${{ environment: environment.label }}, preferred first`}>
            {routes.map((route, index) => (
              <SortableRouteRow
                key={connectionRouteId(route.target)}
                route={route}
                position={index + 1}
                inUse={connectionRouteId(route.target) === activeRouteId}
                refused={environment.refusedRouteIds.includes(connectionRouteId(route.target))}
                removable={canRemoveRoute(routes, route)}
                onRemove={() => void confirmRemove(route)}
                pairingRouteId={pairingRouteId}
                onPairDirectly={
                  canMintDirectPairing && isRelayLearnedRoute(route)
                    ? () => void pairRouteAndReport(connectionRouteId(route.target))
                    : null
                }
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      {environment.connection.phase === "connected" ? (
        <PublicRouteSuggestion
          environmentId={environment.environmentId}
          label={environment.label}
          savedBaseUrls={saved.flatMap((route) => routeHttpBaseUrl(route) ?? [])}
        />
      ) : null}
      <div className="-ml-1.5 pt-1">
        <Button size="xs" variant="ghost-muted" onClick={onAddRoute}>
          <PlusIcon className="size-3" />
          <T>Add route</T>
        </Button>
      </div>
    </div>
  );
}

/** Offers the environment's live public route as a route when none points at it yet. */
function PublicRouteSuggestion(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly savedBaseUrls: ReadonlyArray<string>;
}) {
  const grantedScopes = useEnvironmentSessionScopes(props.environmentId);
  if (grantedScopes?.includes(AuthAccessWriteScope) !== true) return null;
  return <LivePublicRouteSuggestion {...props} grantedScopes={grantedScopes} />;
}

function LivePublicRouteSuggestion({
  environmentId,
  label,
  savedBaseUrls,
  grantedScopes,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly savedBaseUrls: ReadonlyArray<string>;
  readonly grantedScopes: ReadonlyArray<AuthEnvironmentScope>;
}) {
  const gt = useGT();
  const status = usePublicRouteStatus(environmentId);
  const addRoute = useAtomCommand(addRouteOverConnection, { reportFailure: false });
  const [adding, setAdding] = useState(false);
  if (status?.state !== "live" || !status.hostname || status.access === "webhooks") return null;
  const url = `https://${status.hostname}`;
  if (savedBaseUrls.some((saved) => saved.replace(/\/+$/, "") === url)) return null;

  const add = async () => {
    setAdding(true);
    const result = await addRoute({ environmentId, host: url, grantedScopes });
    setAdding(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not add the public route`,
        description:
          error instanceof Error ? error.message : gt`${{ url }} did not pair with ${{ label }}.`,
      }),
    );
  };

  return (
    <div className="flex items-center gap-2 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-foreground">{gt`Public route`}</p>
        <p className="truncate text-2xs text-muted-foreground">
          {gt`${{ url }} · not saved as a route`}
        </p>
      </div>
      <Button size="xs" variant="outline" disabled={adding} onClick={() => void add()}>
        {adding ? gt`Adding…` : gt`Add`}
      </Button>
    </div>
  );
}

function SortableRouteRow({
  route,
  position,
  inUse,
  refused,
  removable,
  onRemove,
  pairingRouteId,
  onPairDirectly,
}: {
  readonly route: ConnectionRoute;
  readonly position: number;
  readonly inUse: boolean;
  readonly refused: boolean;
  readonly removable: boolean;
  readonly onRemove: () => void;
  readonly pairingRouteId: string | null;
  readonly onPairDirectly: (() => void) | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const id = connectionRouteId(route.target);
  const label = connectionRouteLabelText(route, messages);
  const address = connectionRouteAddress(route);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex items-center gap-2 py-2",
        isDragging && "relative z-10 rounded-md bg-background shadow-md",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          {label}
          {inUse ? (
            <span className="rounded-sm bg-success/12 px-1 text-2xs font-normal text-success-foreground">
              <T>In use</T>
            </span>
          ) : null}
          {refused ? (
            <span className="rounded-sm bg-destructive/8 px-1 text-2xs font-normal text-destructive-foreground">
              <T>Sign-in refused</T>
            </span>
          ) : null}
        </p>
        {address !== null ? (
          <p className="truncate text-2xs text-muted-foreground">
            {address}
            {isLearned(route) ? ` · ${gt`found automatically`}` : ""}
            {isPairedOverConnect(route) ? (
              <>
                {" · "}
                <SharedTooltipTrigger
                  render={<span />}
                  label={<T>Removed when you sign out of T3 Connect or switch accounts.</T>}
                >
                  {gt`paired directly`}
                </SharedTooltipTrigger>
              </>
            ) : null}
          </p>
        ) : null}
        {refused && address !== null ? (
          <p className="text-2xs text-muted-foreground">
            <T>The host refused this device's sign-in. Pair this address again with Add route.</T>
          </p>
        ) : null}
      </div>
      {onPairDirectly !== null ? (
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="ghost-muted"
              disabled={pairingRouteId !== null}
              aria-busy={pairingRouteId === id}
              onClick={onPairDirectly}
            />
          }
          label={
            <T>
              Pair this address so it keeps working without T3 Connect. The host lists this device
              under Sharing & access.
            </T>
          }
        >
          {pairingRouteId === id ? <T>Pairing…</T> : <T>Pair directly</T>}
        </SharedTooltipTrigger>
      ) : null}
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={gt`Reorder ${{ route: label }}, position ${{ position }}`}
        className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
      >
        <GripVerticalIcon className="size-3.5" />
      </button>
      {removable ? (
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Remove ${{ route: label }} route`}
              onClick={onRemove}
            />
          }
          label={
            <>
              <T>Remove route</T>
            </>
          }
        >
          <XIcon className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
    </li>
  );
}
