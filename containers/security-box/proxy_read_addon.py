# mitmproxy addon: replayed over a saved flow file with `mitmdump -nr <flows> -s this -q`, it prints
# one JSON line per captured request so the server can list engagement traffic without importing
# mitmproxy itself (which lives in mitmdump's own interpreter).
import json


class KinakoFlowReader:
    def response(self, flow):
        request = flow.request
        response = flow.response
        # Cap the URL so a row stays small and a bounded number of rows fits the reader's byte cap.
        url = request.pretty_url
        if len(url) > 2048:
            url = url[:2048]
        print(
            json.dumps(
                {
                    "method": request.method,
                    "url": url,
                    "host": request.pretty_host,
                    "status": response.status_code if response is not None else None,
                    "contentType": (
                        response.headers.get("content-type") if response is not None else None
                    ),
                }
            ),
            flush=True,
        )


addons = [KinakoFlowReader()]
