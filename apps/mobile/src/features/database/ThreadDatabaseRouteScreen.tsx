import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { databaseCacheKey } from "@t3tools/client-runtime/state/database";
import {
  createDatabaseBrowser,
  databaseCellText,
  databaseConnectionLabel,
  databaseParentScope,
  databaseResultSummary,
} from "@t3tools/client-runtime/state/database-browser";
import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useMemo, useState } from "react";
import { LegendList } from "@legendapp/list/react-native";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { AppBar } from "../../components/ui/AppBar";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { databaseState } from "../../state/database";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useEnvironmentPresentation } from "../../state/presentation";
import { uuidv4 } from "../../lib/uuid";

type Props = StaticScreenProps<{ environmentId: string; threadId: string }>;
export function ThreadDatabaseRouteScreen(_props: Props) {
  const navigation = useNavigation();
  const { selectedThread } = useThreadSelection();
  const gt = useGT();
  return (
    <>
      <AppBar title={gt`Database`} onBack={() => navigation.goBack()} />
      {selectedThread ? (
        <DatabaseScreen
          key={`${selectedThread.environmentId}:${selectedThread.projectId}`}
          environmentId={selectedThread.environmentId}
          projectId={selectedThread.projectId}
        />
      ) : (
        <View className="flex-1 bg-screen p-4">
          <AppText>{gt`Open a project thread to browse its databases.`}</AppText>
        </View>
      )}
    </>
  );
}

function DatabaseScreen({
  environmentId,
  projectId,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const allowed = useAtomValue(databaseState.execute.permissionAtom(environmentId));
  const revision = useAtomValue(databaseState.revision(environmentId));
  const connections = useAtomValue(
    databaseState.connections(databaseCacheKey(environmentId, { projectId })),
  );
  const { presentation } = useEnvironmentPresentation(environmentId);
  const status = presentation?.connection.phase;
  const [browser] = useState(() =>
    createDatabaseBrowser(databaseState, registry, { environmentId, projectId }, uuidv4),
  );
  const view = useAtomValue(browser.view);
  const { connection, databaseName, metadata, scope, result, busy, error } = view;
  const [sql, setSql] = useState("SELECT 1");
  const [viewer, setViewer] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases this screen's server-side database query on unmount
  useEffect(() => browser.mount(), [browser]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists saved database connections from the server while connected
  useEffect(() => {
    if (!allowed || status !== "connected") return;
    void browser.listConnections(revision);
  }, [allowed, browser, revision, status]);
  const listing = status === "connected" && view.listedRevision !== revision;
  const parent = databaseParentScope(view, resolve);
  const summary = databaseResultSummary(view, resolve);
  const resultColumns = useMemo(
    () =>
      result?.kind === "rows"
        ? result.columns.map((column, ordinal) => ({
            ...column,
            ordinal,
            key: `${ordinal}:${column.name}`,
          }))
        : [],
    [result],
  );
  return (
    <ScreenContent>
      <View className="flex-1 bg-screen">
        {error && !connection && (
          <AppText accessibilityRole="alert" className="p-3">
            {error}
          </AppText>
        )}
        {!allowed ? (
          <AppText className="p-4">{gt`Database access requires terminal permission.`}</AppText>
        ) : !connection ? (
          <ScrollView>
            {connections.map((item) => (
              <DatabaseRow
                key={item.id}
                busy={busy}
                label={databaseConnectionLabel(item, resolve)}
                onPress={() => void browser.open(item)}
              />
            ))}
            {connections.length === 0 &&
              (listing || status !== "connected" ? (
                <View className="flex-row items-center gap-2 p-4">
                  <AppActivityIndicator />
                  <AppText>
                    {status === "connected" ? gt`Loading connections…` : gt`Connecting…`}
                  </AppText>
                </View>
              ) : (
                <AppText className="p-4">
                  {gt`Create a database connection in Settings → Databases on web or desktop.`}
                </AppText>
              ))}
          </ScrollView>
        ) : (
          <>
            <View className="flex-row flex-wrap gap-2 p-3">
              <Button
                label={gt`Connections`}
                tone="text"
                disabled={busy}
                onPress={browser.showConnections}
              />
              <AppText className="self-center font-t3-medium">
                {gt`${{ name: `${connection.name}${databaseName ? ` · ${databaseName}` : ""}` }} · Read-only`}
              </AppText>
            </View>
            <ScrollView style={result ? { maxHeight: "40%" } : { flex: 1 }}>
              {parent && (
                <DatabaseRow
                  busy={busy}
                  label={`‹ ${parent.label}`}
                  accessibilityLabel={gt`Back to ${{ label: parent.label }}`}
                  onPress={() => void browser.describe(parent.scope)}
                />
              )}
              {metadata?.kind === "databases" &&
                metadata.databases.map((item) => (
                  <DatabaseRow
                    key={item.name}
                    busy={busy}
                    label={item.name}
                    onPress={() => void browser.describe({ kind: "schemas" }, item.name)}
                  />
                ))}
              {metadata?.kind === "databases" && metadata.databases.length === 0 && (
                <AppText className="p-4">{gt`No databases available.`}</AppText>
              )}
              {metadata?.kind === "schemas" &&
                metadata.schemas.map((schema) => (
                  <DatabaseRow
                    key={schema.name}
                    busy={busy}
                    label={schema.name}
                    onPress={() => void browser.describe({ kind: "objects", schema: schema.name })}
                  />
                ))}
              {metadata?.kind === "objects" &&
                scope.kind === "objects" &&
                metadata.objects.map((object) => (
                  <DatabaseRow
                    key={object.name}
                    busy={busy}
                    label={`${object.name} · ${object.type}`}
                    onPress={() =>
                      void browser.describe({
                        kind: "columns",
                        schema: scope.schema,
                        object: object.name,
                      })
                    }
                  />
                ))}
              {metadata?.kind === "columns" &&
                metadata.columns.map((column) => (
                  <AppText key={column.name} className="px-4 py-1 text-xs">
                    {column.primaryKey ? "PK " : ""}
                    {column.references ? "FK " : ""}
                    {column.name} · {column.dataType}
                  </AppText>
                ))}
              {scope.kind === "columns" && (
                <DatabaseRow
                  busy={busy}
                  label={gt`Browse ${{ name: `${scope.schema}.${scope.object}` }}`}
                  onPress={() => void browser.browse(scope.schema, scope.object)}
                />
              )}
            </ScrollView>
            <View className="gap-2 border-y border-border p-3">
              <AppTextInput
                accessibilityLabel={gt`SQL query`}
                value={sql}
                onChangeText={setSql}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                className="min-h-20 max-h-40 font-mono text-foreground"
              />
              <View className="flex-row gap-2">
                <Button
                  label={gt`Run read-only query`}
                  loading={busy}
                  disabled={!allowed || !sql.trim() || scope.kind === "databases"}
                  onPress={() => void browser.execute(sql)}
                />
                <Button label={gt`Cancel`} tone="text" disabled={!busy} onPress={browser.cancel} />
              </View>
            </View>
            {error && (
              <AppText accessibilityRole="alert" className="p-3">
                {error}
              </AppText>
            )}
            {result?.kind === "failed" ? (
              <AppText accessibilityRole="alert" className="p-3">
                {summary}
              </AppText>
            ) : result?.kind === "command" ? (
              <AppText className="p-3">{summary}</AppText>
            ) : result?.kind === "rows" ? (
              <>
                <AppText className="px-3 py-1 text-xs">{summary}</AppText>
                <ScrollView horizontal style={{ flex: 1 }}>
                  <View style={{ width: Math.max(1, result.columns.length) * 160, flex: 1 }}>
                    <View className="flex-row border-b border-border">
                      {resultColumns.map((column) => (
                        <AppText
                          key={column.key}
                          numberOfLines={1}
                          style={{ width: 160 }}
                          className="p-2 font-t3-medium"
                        >
                          {column.name}
                        </AppText>
                      ))}
                    </View>
                    {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- Rows scroll inside the result grid's horizontal ScrollView, not the screen. */}
                    <LegendList
                      data={result.rows}
                      keyExtractor={(_row, index) => String(index)}
                      estimatedItemSize={40}
                      extraData={resultColumns}
                      onEndReached={() => {
                        if (result.hasMore && !busy) void browser.loadMore();
                      }}
                      onEndReachedThreshold={0.4}
                      renderItem={({ item }) => (
                        <View className="flex-row border-b border-border" style={{ height: 40 }}>
                          {resultColumns.map((column) => {
                            const cell = item[column.ordinal] ?? null;
                            return (
                              <Pressable
                                key={column.key}
                                accessibilityRole="button"
                                onPress={() => setViewer(databaseCellText(cell, resolve))}
                                style={{ width: 160 }}
                                className="justify-center px-2"
                              >
                                <AppText
                                  numberOfLines={1}
                                  className={cell === null ? "text-foreground-muted italic" : ""}
                                >
                                  {databaseCellText(cell, resolve)}
                                </AppText>
                              </Pressable>
                            );
                          })}
                        </View>
                      )}
                    />
                  </View>
                </ScrollView>
                {result.hasMore && (
                  <View className="p-2">
                    <Button
                      label={gt`Load more`}
                      disabled={busy}
                      onPress={() => void browser.loadMore()}
                    />
                  </View>
                )}
              </>
            ) : null}
          </>
        )}
        <Modal
          visible={viewer !== null}
          animationType="slide"
          onRequestClose={() => setViewer(null)}
          presentationStyle="pageSheet"
        >
          <View className="flex-1 bg-screen p-4">
            <Button label={gt`Close value`} onPress={() => setViewer(null)} />
            <ScrollView>
              <AppText selectable className="py-4">
                {viewer}
              </AppText>
            </ScrollView>
          </View>
        </Modal>
      </View>
    </ScreenContent>
  );
}

function DatabaseRow({
  label,
  accessibilityLabel,
  busy,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      disabled={busy}
      onPress={onPress}
      className="border-b border-border px-4 py-3"
    >
      <AppText>{label}</AppText>
    </Pressable>
  );
}
