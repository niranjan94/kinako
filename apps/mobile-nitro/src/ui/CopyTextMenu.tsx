import { msg } from "gt-i18n";
import type { ReactNode } from "react";

import { m as mNow } from "../i18n/messages.ts";
import { ContextMenu } from "./ContextMenu.tsx";
import { copyText } from "./uikit.ts";

/** Long press copies `text`: Nitro's Text cannot be selected. */
export function CopyTextMenu(props: { readonly text: string; readonly children: ReactNode }) {
  return (
    <ContextMenu
      items={() => [{ id: "copy", title: mNow(msg("Copy")), systemImage: "doc.on.doc" }]}
      onSelect={() => copyText(props.text)}
    >
      {props.children}
    </ContextMenu>
  );
}
