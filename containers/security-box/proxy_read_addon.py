# mitmproxy addon: replayed over a saved flow file with `mitmdump -nr <flows> -s this -q`, it prints
# one JSON line per captured request so the server can list engagement traffic without importing
# mitmproxy itself (which lives in mitmdump's own interpreter).
import json


def _cap(value, limit):
    if value is None:
        return None
    text = str(value)
    return text[:limit] if len(text) > limit else text


class KinakoFlowReader:
    def response(self, flow):
        request = flow.request
        response = flow.response
        # Cap every string field so a row stays small and a bounded number of rows (the reader's
        # limit) always fits its byte cap, even against a hostile oversized URL or header.
        content_type = response.headers.get("content-type") if response is not None else None
        print(
            json.dumps(
                {
                    "method": _cap(request.method, 16),
                    "url": _cap(request.pretty_url, 2048),
                    "host": _cap(request.pretty_host, 256),
                    "status": response.status_code if response is not None else None,
                    "contentType": _cap(content_type, 256),
                }
            ),
            flush=True,
        )


addons = [KinakoFlowReader()]
