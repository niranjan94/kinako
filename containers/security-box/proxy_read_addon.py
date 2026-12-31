# mitmproxy addon: replayed over a saved flow file with `mitmdump -nr <flows> -s this -q`, it prints
# one JSON line per captured request so the server can list engagement traffic without importing
# mitmproxy itself (which lives in mitmdump's own interpreter).
import json


def _cap(value, limit):
    if value is None:
        return None
    text = str(value)
    return text[:limit] if len(text) > limit else text


# A hard per-row serialized byte budget. Character caps are not enough: JSON escaping of hostile
# Unicode can expand a short string into many bytes, so bound the emitted line itself. At most the
# reader's `limit` (200) rows of this size always fit its byte cap, so the newest rows are never cut.
ROW_BYTE_BUDGET = 8192


class KinakoFlowReader:
    def response(self, flow):
        request = flow.request
        response = flow.response
        content_type = response.headers.get("content-type") if response is not None else None
        row = {
            "method": _cap(request.method, 16),
            "url": _cap(request.pretty_url, 2048),
            "host": _cap(request.pretty_host, 256),
            "status": response.status_code if response is not None else None,
            "contentType": _cap(content_type, 256),
        }
        line = json.dumps(row)
        if len(line.encode("utf-8")) > ROW_BYTE_BUDGET:
            # Re-cap aggressively so even all-astral Unicode fields fit the budget after escaping.
            row["method"] = _cap(row["method"], 16)
            row["url"] = _cap(row["url"], 256)
            row["host"] = _cap(row["host"], 128)
            row["contentType"] = _cap(row["contentType"], 128)
            line = json.dumps(row)
        print(line, flush=True)


addons = [KinakoFlowReader()]
