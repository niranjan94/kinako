import { useAtomValue } from "@effect/atom-react";
import { databaseCacheKey } from "@t3tools/client-runtime/state/database";
import {
  createDatabaseBrowser,
  databaseConnectionLabel,
  databaseParentScope,
  databaseResultSummary,
} from "@t3tools/client-runtime/state/database-browser";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { DatabaseConnection, DatabaseIntrospectScope } from "@t3tools/contracts/database";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-i18n";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import {
  List,
  ListDataSource,
  type ListItem,
  type ListRenderers,
  Text,
  TextInput,
  View,
} from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { randomUUID } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { databaseState } from "../../state/database.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { useBottomInset } from "../../ui/bottomInsets.ts";
import { Button } from "../../ui/Button.tsx";
import { useAppearanceTypography } from "../../ui/fonts.ts";
import { KeyboardInset } from "../../ui/KeyboardInset.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { copyText, dismissKeyboard } from "../../ui/uikit.ts";
import { DatabaseResultTable } from "./DatabaseResultTable.tsx";

type BrowserAction =
  | { readonly kind: "open"; readonly connection: DatabaseConnection }
  | {
      readonly kind: "describe";
      readonly scope: DatabaseIntrospectScope;
      readonly database?: string;
    }
  | { readonly kind: "browse"; readonly schema: string; readonly object: string };

type Rows = {
  action: {
    readonly label: string;
    readonly accessibilityLabel?: string;
    readonly action: BrowserAction;
  };
  column: { readonly text: string };
  message: { readonly text: string; readonly loading: boolean };
};

const BrowserContext = createContext<{
  readonly busy: boolean;
  readonly onAction: (action: BrowserAction) => void;
}>({ busy: false, onAction: () => {} });

function ActionRow(props: Rows["action"]) {
  const theme = useTheme();
  const { busy, onAction } = useContext(BrowserContext);
  return (
    <View>
      <Pressable
        disabled={busy}
        onPress={() => onAction(props.action)}
        {...(props.accessibilityLabel === undefined
          ? {}
          : { accessibilityTitle: props.accessibilityLabel })}
        layout={{ paddingLeft: 16, paddingRight: 16, paddingTop: 12, paddingBottom: 12 }}
      >
        <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
          {props.label}
        </Text>
      </Pressable>
      <View layout={{ height: 1 }} style={{ background: theme.border }} />
    </View>
  );
}

function ColumnRow(props: Rows["column"]) {
  const theme = useTheme();
  return (
    <Text
      fontSize={12}
      color={theme.foreground}
      numberOfLines={0}
      layout={{ paddingLeft: 16, paddingRight: 16, paddingTop: 4, paddingBottom: 4 }}
    >
      {props.text}
    </Text>
  );
}

function MessageRow(props: Rows["message"]) {
  const theme = useTheme();
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 16 }}>
      {props.loading ? <ActivityIndicator /> : null}
      <Text fontSize={16} color={theme.foreground} numberOfLines={0} layout={{ flex: 1 }}>
        {props.text}
      </Text>
    </View>
  );
}

const renderers: ListRenderers<Rows> = {
  action: ({ item }) => <ActionRow {...item.data} />,
  column: ({ item }) => <ColumnRow {...item.data} />,
  message: ({ item }) => <MessageRow {...item.data} />,
};

const actionRow = (
  key: string,
  label: string,
  action: BrowserAction,
  accessibilityLabel?: string,
): ListItem<Rows> => ({
  type: "action",
  key,
  data: { label, action, ...(accessibilityLabel === undefined ? {} : { accessibilityLabel }) },
});

function RowList(props: { readonly rows: ReadonlyArray<ListItem<Rows>> }) {
  const { rows } = props;
  const [source] = useState(() => new ListDataSource<Rows>());
  // The native List owns its rows outside React.
  useEffect(() => source.replaceData(rows), [rows, source]);
  return (
    <List dataSource={source} renderers={renderers} estimatedItemSize={45} layout={{ flex: 1 }} />
  );
}

function ErrorText(props: { readonly children: string }) {
  const theme = useTheme();
  return (
    <Text fontSize={15} color={theme.danger} numberOfLines={0} layout={{ padding: 12 }}>
      {props.children}
    </Text>
  );
}

function DatabaseBrowser(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
}) {
  const { threadRef, projectId } = props;
  const { environmentId } = threadRef;
  const theme = useTheme();
  const m = useMessages();
  const { monoFont } = useAppearanceTypography();
  const bottomInset = useBottomInset();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const allowed = useAtomValue(databaseState.execute.permissionAtom(environmentId));
  const revision = useAtomValue(databaseState.revision(environmentId));
  const connections = useAtomValue(
    databaseState.connections(databaseCacheKey(environmentId, { projectId })),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationAtom(environmentId),
    (presentation) => presentation?.connection.phase === "connected",
  );
  const [browser] = useState(() =>
    createDatabaseBrowser(databaseState, appAtomRegistry, { environmentId, projectId }, randomUUID),
  );
  const view = useAtomValue(browser.view);
  const { connection, databaseName, metadata, scope, result, busy, error } = view;
  const [sql, setSql] = useState("SELECT 1");
  // Releases this screen's server-side query when it closes.
  useEffect(() => browser.mount(), [browser]);
  useEffect(() => {
    if (allowed && connected) void browser.listConnections(revision);
  }, [allowed, browser, connected, revision]);

  const listing = connected && view.listedRevision !== revision;
  const connectionRows = useMemo((): ReadonlyArray<ListItem<Rows>> => {
    if (connections.length > 0) {
      return connections.map((item) =>
        actionRow(item.id, databaseConnectionLabel(item, m), { kind: "open", connection: item }),
      );
    }
    const loading = listing || !connected;
    return [
      {
        type: "message",
        key: "empty",
        data: {
          loading,
          text: !loading
            ? m(msg("Create a database connection in Settings → Databases on web or desktop."))
            : connected
              ? m(msg("Loading connections…"))
              : m(msg("Connecting…")),
        },
      },
    ];
  }, [connected, connections, listing, m]);

  const metadataRows = useMemo((): ReadonlyArray<ListItem<Rows>> => {
    const parent = databaseParentScope({ scope, connection }, m);
    const rows: ListItem<Rows>[] = [];
    if (parent !== null) {
      rows.push(
        actionRow(
          "parent",
          `‹ ${parent.label}`,
          { kind: "describe", scope: parent.scope },
          m(msg`Back to ${{ label: parent.label }}`),
        ),
      );
    }
    if (metadata?.kind === "databases") {
      for (const { name } of metadata.databases) {
        rows.push(
          actionRow(`database:${name}`, name, {
            kind: "describe",
            scope: { kind: "schemas" },
            database: name,
          }),
        );
      }
      if (metadata.databases.length === 0) {
        rows.push({
          type: "message",
          key: "empty",
          data: { loading: false, text: m(msg("No databases available.")) },
        });
      }
    } else if (metadata?.kind === "schemas") {
      for (const { name } of metadata.schemas) {
        rows.push(
          actionRow(`schema:${name}`, name, {
            kind: "describe",
            scope: { kind: "objects", schema: name },
          }),
        );
      }
    } else if (metadata?.kind === "objects" && scope.kind === "objects") {
      for (const object of metadata.objects) {
        rows.push(
          actionRow(`object:${object.name}`, `${object.name} · ${object.type}`, {
            kind: "describe",
            scope: { kind: "columns", schema: scope.schema, object: object.name },
          }),
        );
      }
    } else if (metadata?.kind === "columns") {
      for (const column of metadata.columns) {
        rows.push({
          type: "column",
          key: column.name,
          data: {
            text: `${column.primaryKey ? "PK " : ""}${column.references ? "FK " : ""}${column.name} · ${column.dataType}`,
          },
        });
      }
    }
    if (scope.kind === "columns") {
      rows.push(
        actionRow("browse", m(msg`Browse ${{ name: `${scope.schema}.${scope.object}` }}`), {
          kind: "browse",
          schema: scope.schema,
          object: scope.object,
        }),
      );
    }
    return rows;
  }, [connection, m, metadata, scope]);

  const context = useMemo(
    () => ({
      busy,
      onAction: (action: BrowserAction) => {
        if (action.kind === "open") void browser.open(action.connection);
        else if (action.kind === "browse") void browser.browse(action.schema, action.object);
        else void browser.describe(action.scope, action.database);
      },
    }),
    [browser, busy],
  );
  const openCell = useCallback(
    (column: string, text: string) =>
      navigation.push("ThreadDatabaseValue", { ...threadRef, column, text }),
    [navigation, threadRef],
  );
  const loadMore = useCallback(() => void browser.loadMore(), [browser]);

  if (!allowed) {
    return (
      <Text fontSize={16} color={theme.foreground} numberOfLines={0} layout={{ padding: 16 }}>
        {m(msg("Database access requires terminal permission."))}
      </Text>
    );
  }
  if (connection === null) {
    return (
      <BrowserContext.Provider value={context}>
        {error === null ? null : <ErrorText>{error}</ErrorText>}
        <RowList key="connections" rows={connectionRows} />
      </BrowserContext.Provider>
    );
  }
  const summary = databaseResultSummary(view, m);
  return (
    <BrowserContext.Provider value={context}>
      {/* The editor is the last child, which rides the keyboard. */}
      <KeyboardInset layout={{ flex: 1 }}>
        <View layout={{ flex: 1 }}>
          <View
            layout={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              padding: 12,
            }}
          >
            <Button
              label={m(msg("Connections"))}
              tone="text"
              compact
              disabled={busy}
              onPress={browser.showConnections}
            />
            <Text
              fontSize={16}
              fontWeight="medium"
              color={theme.foreground}
              numberOfLines={0}
              layout={{ flexShrink: 1 }}
            >
              {m(
                msg`${{ name: `${connection.name}${databaseName ? ` · ${databaseName}` : ""}` }} · Read-only`,
              )}
            </Text>
          </View>
          <View layout={result === null ? { flex: 1 } : { height: "40%" }}>
            <RowList key="metadata" rows={metadataRows} />
          </View>
          {error === null ? null : <ErrorText>{error}</ErrorText>}
          {summary === null ? null : result?.kind === "failed" ? (
            <ErrorText>{summary}</ErrorText>
          ) : (
            <Text
              fontSize={12}
              color={theme.foreground}
              numberOfLines={0}
              layout={{ paddingLeft: 12, paddingRight: 12, paddingTop: 4, paddingBottom: 4 }}
            >
              {summary}
            </Text>
          )}
          {result?.kind === "rows" ? (
            <View layout={{ flex: 1 }}>
              <DatabaseResultTable
                columns={result.columns}
                rows={result.rows}
                hasMore={result.hasMore}
                onLoadMore={loadMore}
                onOpenCell={openCell}
              />
              {result.hasMore ? (
                <View layout={{ padding: 8 }}>
                  <Button label={m(msg("Load more"))} compact disabled={busy} onPress={loadMore} />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
        <View style={{ background: theme.screen }}>
          <View layout={{ height: 1 }} style={{ background: theme.border }} />
          <View
            layout={{
              gap: 8,
              paddingLeft: 12,
              paddingRight: 12,
              paddingTop: 12,
              paddingBottom: 12 + bottomInset,
            }}
          >
            <TextInput
              defaultValue={sql}
              placeholder={m(msg("SQL query"))}
              multiline
              verbatim
              fontSize={14}
              {...(monoFont === undefined ? {} : { font: monoFont })}
              onTextChanged={(change) => setSql(change.text)}
              layout={{ minHeight: 80, maxHeight: 160 }}
            />
            <View layout={{ flexDirection: "row", gap: 8 }}>
              <Button
                label={m(msg("Run read-only query"))}
                tone="primary"
                disabled={busy || !sql.trim() || scope.kind === "databases"}
                onPress={() => {
                  dismissKeyboard();
                  void browser.execute(sql);
                }}
              />
              <Button
                label={m(msg("Cancel"))}
                tone="text"
                disabled={!busy}
                onPress={browser.cancel}
              />
            </View>
          </View>
        </View>
      </KeyboardInset>
    </BrowserContext.Provider>
  );
}

/** apps/mobile's ThreadDatabaseRouteScreen: browses the project's databases and queries them read-only. */
export function ThreadDatabaseScreen() {
  const theme = useTheme();
  const m = useMessages();
  const insets = useSafeArea("left", "right");
  const params = useRoute().params as DetailRoutes["ThreadDatabase"];
  const [threadRef] = useState<ScopedThreadRef>(() => ({
    environmentId: params.environmentId,
    threadId: params.threadId,
  }));
  const projectId = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(threadRef),
    (shell) => shell?.projectId ?? null,
  );
  return (
    <View
      layout={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right }}
      style={{ background: theme.screen }}
    >
      <NavigationBar title={{ text: m(msg("Database")) }} />
      {projectId === null ? (
        <Text fontSize={16} color={theme.foreground} numberOfLines={0} layout={{ padding: 16 }}>
          {m(msg("Open a project thread to browse its databases."))}
        </Text>
      ) : (
        <DatabaseBrowser key={projectId} threadRef={threadRef} projectId={projectId} />
      )}
    </View>
  );
}

/** One cell's whole text, as a sheet over the results. */
export function ThreadDatabaseValueScreen() {
  const theme = useTheme();
  const m = useMessages();
  const { column, text } = useRoute().params as DetailRoutes["ThreadDatabaseValue"];
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: column }}
        actions={{
          items: [{ id: "copy", title: m(msg("Copy")), systemImage: "doc.on.doc" }],
          onSelect: () => copyText(text),
        }}
      />
      <ScrollPage paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
        <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
          {text}
        </Text>
      </ScrollPage>
    </View>
  );
}
