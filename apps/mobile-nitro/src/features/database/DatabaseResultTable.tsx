import { databaseCellText } from "@t3tools/client-runtime/state/database-browser";
import type { DatabaseCell, DatabaseResultColumn } from "@t3tools/contracts/database";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import {
  List,
  ListDataSource,
  type ListRenderers,
  ScrollView,
  ScrollViewContent,
  Text,
  View,
} from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

const COLUMN_WIDTH = 160;
const ROW_HEIGHT = 40;
/** Rows left below the first one on screen when the next page is read. */
const PREFETCH_ROWS = 30;

type Rows = { row: readonly DatabaseCell[] };

const TableContext = createContext<{
  readonly columns: ReadonlyArray<DatabaseResultColumn & { readonly key: string }>;
  readonly onOpenCell: (column: string, text: string) => void;
}>({ columns: [], onOpenCell: () => {} });

function ResultRow(props: { readonly cells: readonly DatabaseCell[] }) {
  const theme = useTheme();
  const m = useMessages();
  const { columns, onOpenCell } = useContext(TableContext);
  return (
    <View>
      <View layout={{ flexDirection: "row", height: ROW_HEIGHT - 1 }}>
        {columns.map((column, ordinal) => {
          const cell = props.cells[ordinal] ?? null;
          const text = databaseCellText(cell, m);
          return (
            <Pressable
              key={column.key}
              onPress={() => onOpenCell(column.name, text)}
              layout={{
                width: COLUMN_WIDTH,
                justifyContent: "center",
                paddingLeft: 8,
                paddingRight: 8,
              }}
            >
              <Text
                fontSize={15}
                color={cell === null ? theme.muted : theme.foreground}
                numberOfLines={1}
                iosRenderer="label"
                ellipsizeMode="tail"
              >
                {text}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View layout={{ height: 1 }} style={{ background: theme.border }} />
    </View>
  );
}

const renderers: ListRenderers<Rows> = { row: ({ item }) => <ResultRow cells={item.data} /> };

/** A result grid that scrolls sideways as a whole and draws only the rows on screen. */
export function DatabaseResultTable(props: {
  readonly columns: readonly DatabaseResultColumn[];
  readonly rows: readonly (readonly DatabaseCell[])[];
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
  readonly onOpenCell: (column: string, text: string) => void;
}) {
  const theme = useTheme();
  const { rows, onOpenCell } = props;
  // Column names repeat in a join, so the key carries the position.
  const columns = useMemo(
    () => props.columns.map((column, ordinal) => ({ ...column, key: `${ordinal}:${column.name}` })),
    [props.columns],
  );
  const [source] = useState(
    () =>
      new ListDataSource<Rows>({
        isContentEqualByType: { row: (left, right) => left.data === right.data },
      }),
  );
  // The native List owns its rows outside React.
  useEffect(() => {
    source.replaceData(rows.map((data, index) => ({ type: "row", key: String(index), data })));
  }, [rows, source]);
  const context = useMemo(() => ({ columns, onOpenCell }), [columns, onOpenCell]);
  return (
    <TableContext.Provider value={context}>
      <ScrollView contentInsetAdjustmentBehavior="never" layout={{ flex: 1, flexDirection: "row" }}>
        <ScrollViewContent
          layout={{ flexDirection: "column", width: Math.max(1, columns.length) * COLUMN_WIDTH }}
        >
          <View layout={{ flexDirection: "row" }}>
            {columns.map((column) => (
              <View key={column.key} layout={{ width: COLUMN_WIDTH, padding: 8 }}>
                <Text
                  fontSize={15}
                  fontWeight="medium"
                  color={theme.foreground}
                  numberOfLines={1}
                  iosRenderer="label"
                  ellipsizeMode="tail"
                >
                  {column.name}
                </Text>
              </View>
            ))}
          </View>
          <View layout={{ height: 1 }} style={{ background: theme.border }} />
          <List
            dataSource={source}
            renderers={renderers}
            estimatedItemSize={ROW_HEIGHT}
            onScroll={({ contentOffset }) => {
              if (props.hasMore && contentOffset.y / ROW_HEIGHT > rows.length - PREFETCH_ROWS) {
                props.onLoadMore();
              }
            }}
            layout={{ flex: 1 }}
          />
        </ScrollViewContent>
      </ScrollView>
    </TableContext.Provider>
  );
}
