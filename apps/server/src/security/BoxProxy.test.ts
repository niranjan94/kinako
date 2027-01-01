import { describe, expect, it } from "@effect/vitest";

import { parseCapturedLine } from "./BoxProxy.ts";

describe("parseCapturedLine", () => {
  it("parses a captured request line from the read addon", () => {
    expect(
      parseCapturedLine(
        JSON.stringify({
          method: "GET",
          url: "https://example.com/",
          host: "example.com",
          status: 200,
          contentType: "text/html",
        }),
      ),
    ).toEqual({
      method: "GET",
      url: "https://example.com/",
      host: "example.com",
      status: 200,
      contentType: "text/html",
    });
  });

  it("tolerates a missing status, host, or content type", () => {
    expect(parseCapturedLine(JSON.stringify({ method: "POST", url: "https://x/y" }))).toEqual({
      method: "POST",
      url: "https://x/y",
      host: "",
      status: null,
      contentType: null,
    });
  });

  it("drops a line without a method and url, or malformed json", () => {
    expect(parseCapturedLine(JSON.stringify({ url: "https://x" }))).toBeUndefined();
    expect(parseCapturedLine("not json")).toBeUndefined();
    expect(parseCapturedLine("null")).toBeUndefined();
  });
});
