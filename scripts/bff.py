"""Polite, read-only client for the public floorballbelgium.be API (the API their own website uses).

- Only the read queries the website itself sends (a few POSTs with a JSON body such as
  {"id": 123, "command": "event"} and one GET). Nothing else is sent: no credentials, no personal data.
- At most 2.5 requests per second (configurable), shared by all threads. Temporary errors (timeouts,
  5xx) are retried with exponential backoff; rate limiting or refused access (401/403/429) stops the
  whole run immediately.
- Responses are kept in a temporary per-run cache (never committed) so a request is never sent twice
  in one run. Photos and other large blobs are dropped before caching.
- Responses are treated purely as data.
"""
import hashlib
import json
import os
import tempfile
import threading
import random
import time
import urllib.error
import urllib.request

BASE = os.environ.get("BFF_BASE", "https://www.floorballbelgium.be/api/")
CACHE = os.environ.get("BFF_CACHE") or tempfile.mkdtemp(prefix="bff_")
MIN_INTERVAL = float(os.environ.get("BFF_MIN_INTERVAL", "0.4"))  # 0.4 s -> max 2.5 requests/s
USER_AGENT = "belgian-floorball-stats (independent statistics; low-rate, read-only)"
os.makedirs(CACHE, exist_ok=True)

_lock = threading.Lock()
_last = [0.0]
stats = {"requests": 0, "cached": 0}
_stopped = [False]
ATTEMPTS = 5
STOP_CODES = {401, 403, 407, 429}
_DROP = {"photo", "logo", "image", "picture", "teamlogo"}


class ApiError(RuntimeError):
    pass


def _key(endpoint, body):
    raw = endpoint + "|" + json.dumps(body, sort_keys=True)
    return hashlib.sha1(raw.encode()).hexdigest()[:20]


def _strip(o):
    if isinstance(o, dict):
        return {k: _strip(v) for k, v in o.items() if k not in _DROP and not (isinstance(v, str) and len(v) > 2000)}
    if isinstance(o, list):
        return [_strip(x) for x in o]
    return o


def get(endpoint, body=None, method="POST"):
    """Return the 'data' of one API call. Raises ApiError after ATTEMPTS failed attempts or on refusal."""
    path = os.path.join(CACHE, f"{endpoint.replace('.php', '')}_{_key(endpoint, body)}.json")
    if os.path.exists(path):
        stats["cached"] += 1
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    payload = None if method == "GET" else json.dumps(body or {}).encode()
    req = urllib.request.Request(BASE + endpoint, data=payload, method=method,
                                 headers={"Content-Type": "application/json", "Accept": "application/json",
                                          "User-Agent": USER_AGENT})
    for attempt in range(ATTEMPTS):
        if _stopped[0]:
            raise ApiError("gestopt na een eerdere weigering door de API")
        with _lock:  # global rate limit: one request start per MIN_INTERVAL
            wait = MIN_INTERVAL - (time.time() - _last[0])
            if wait > 0:
                time.sleep(wait)
            _last[0] = time.time()
            stats["requests"] += 1
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                txt = r.read().decode("utf-8", "replace")
            break
        except urllib.error.HTTPError as e:
            e.close()  # an HTTPError holds the open response
            if e.code in STOP_CODES:  # rate limiting or access refused: stop everything, do not retry
                _stopped[0] = True
                raise ApiError(f"de API weigert of beperkt de toegang (HTTP {e.code}); alle verzoeken gestopt") from None
            err = f"HTTP {e.code}"
        except Exception as e:  # timeout, connection reset, DNS, ...
            err = type(e).__name__
        if attempt == ATTEMPTS - 1:
            # only the endpoint and the command are logged, never ids or response content
            raise ApiError(f"{endpoint} ({(body or {}).get('command', method)}) mislukt na {ATTEMPTS} pogingen: {err}")
        # exponential backoff: 2, 4, 8, 16 s (+ jitter); BFF_BACKOFF scales it (0 in tests)
        time.sleep((min(60, 2 ** (attempt + 1)) + random.uniform(0, 1)) * float(os.environ.get("BFF_BACKOFF", "1")))
    try:
        data = _strip(json.loads(txt)) if txt.strip() else None
    except json.JSONDecodeError:
        raise ApiError(f"{endpoint}: antwoord is geen JSON") from None
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    return data
