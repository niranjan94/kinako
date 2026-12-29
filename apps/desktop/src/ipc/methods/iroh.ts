import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopIroh from "../../backend/DesktopIroh.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const dialIroh = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.DIAL_IROH_CHANNEL,
  payload: Schema.String,
  result: Schema.String,
  handler: (url) => Effect.flatMap(DesktopIroh.DesktopIroh, (iroh) => iroh.dial(url)),
});
