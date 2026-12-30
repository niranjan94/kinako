import { PublicRouteHostname } from "@t3tools/contracts/publicRoute";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as PublicRoute from "./PublicRoute.ts";

const isPublicRouteHostname = Schema.is(PublicRouteHostname);
const WEBHOOK_REQUEST = /^\/api\/hooks\/[^/?]+\/[^/?]+(?:\?|$)/u;

/**
 * Refuses everything but webhooks on a public hostname unless a full route is configured, so a
 * mistaken or outdated tunnel rule cannot widen a webhooks-only route. Cloudflare picks the tunnel
 * by Host, so a request that came through one cannot hide its hostname.
 */
export const layerPublicRouteGate = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const hostname = request.headers.host?.replace(/\.?(?::\d+)?$/u, "").toLowerCase();
      if (!isPublicRouteHostname(hostname) || WEBHOOK_REQUEST.test(request.url)) {
        return yield* httpEffect;
      }
      const publicRoute = yield* PublicRoute.PublicRoute;
      if ((yield* publicRoute.publicBaseUrl) === null) {
        return HttpServerResponse.empty({ status: 404 });
      }
      return yield* httpEffect;
    }),
  { global: true },
);
