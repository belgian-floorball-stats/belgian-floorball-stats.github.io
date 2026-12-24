"""Polite, read-only client for the public floorballbelgium.be API (the API their own website uses).

- Only the read queries the website itself sends (a few POSTs with a JSON body such as
  {"id": 123, "command": "event"} and one GET). Nothing else is sent: no credentials, no personal data.
- One request at a time, at most 1 per second (BFF_MIN_INTERVAL). When the server answers slowly the
  pause grows (twice the last response time, up to 10 s). Temporary errors (timeouts, 5xx) are retried
  with exponential backoff and Retry-After is respected; rate limiting or refused access (401/403/407/429)
  stops the whole run immediately, and so do 8 failed requests in a row. No attempt is made to get around
  a refusal.
- A recognisable User-Agent with the project's address; request counts, errors and response times are
  logged at the end of each run (no ids, no content).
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
MIN_INTERVAL = float(os.environ.get("BFF_MIN_INTERVAL", "1.0"))  # at most 1 request per second
_REPO = os.environ.get("GITHUB_REPOSITORY", "belgian-floorball-stats/belgian-floorball-stats.github.io")
USER_AGENT = (f"belgian-floorball-stats (independent, non-commercial statistics; read-only, max 1 request/s; "
              f"contact: https://github.com/{_REPO}/issues)")
os.makedirs(CACHE, exist_ok=True)

_lock = threading.Lock()
_last = [0.0]
stats = {"requests": 0, "cached": 0, "errors": 0, "slow": 0, "time": 0.0, "max": 0.0, "start": time.time()}
_stopped = [False]
_interval = [MIN_INTERVAL]  # grows when the server answers slowly
_fails = [0]                # failed requests in a row (over all calls)
OFFLINE = [os.environ.get("BFF_OFFLINE") == "1"]  # set by build_site.py --zonder-update
MAX_FAILS_IN_ROW = 8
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
    if OFFLINE[0]:  # publication without a data update: no request may leave, ever
        raise ApiError(f"geen verzoeken toegelaten in een publicatie zonder data-update ({endpoint})")
    payload = None if method == "GET" else json.dumps(body or {}).encode()
    req = urllib.request.Request(BASE + endpoint, data=payload, method=method,
                                 headers={"Content-Type": "application/json", "Accept": "application/json",
                                          "User-Agent": USER_AGENT})
    for attempt in range(ATTEMPTS):
        if _stopped[0]:
            raise ApiError("gestopt na een eerdere weigering door de API")
        retry_after = 0
        with _lock:  # one request at a time, never faster than the current interval
            wait = _interval[0] - (time.time() - _last[0])
            if wait > 0:
                time.sleep(wait)
            stats["requests"] += 1
            t0 = time.time()
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    txt = r.read().decode("utf-8", "replace")
                err = None
            except urllib.error.HTTPError as e:
                ra = e.headers.get("Retry-After", "") if e.headers else ""
                retry_after = min(300, int(ra)) if ra.strip().isdigit() else 0
                e.close()  # an HTTPError holds the open response
                if e.code in STOP_CODES:  # rate limiting or access refused: stop everything, do not retry
                    _stopped[0] = True
                    raise ApiError(f"de API weigert of beperkt de toegang (HTTP {e.code}); alle verzoeken gestopt") from None
                err = f"HTTP {e.code}"
            except Exception as e:  # timeout, connection reset, DNS, ...
                err = type(e).__name__
            dt = time.time() - t0
            _last[0] = time.time()
            stats["time"] += dt; stats["max"] = max(stats["max"], dt)
            # adaptive pause: a slow answer means a busy server
            _interval[0] = min(10.0, max(MIN_INTERVAL, 2 * dt)) if dt > 2 else max(MIN_INTERVAL, _interval[0] * 0.9)
            if dt > 2:
                stats["slow"] += 1
            if err is None:
                _fails[0] = 0
            else:
                stats["errors"] += 1; _fails[0] += 1
                if _fails[0] >= MAX_FAILS_IN_ROW:
                    _stopped[0] = True
                    raise ApiError(f"{MAX_FAILS_IN_ROW} mislukte verzoeken na elkaar ({err}); alle verzoeken gestopt")
        if err is None:
            break
        if attempt == ATTEMPTS - 1:
            # only the endpoint and the command are logged, never ids or response content
            raise ApiError(f"{endpoint} ({(body or {}).get('command', method)}) mislukt na {ATTEMPTS} pogingen: {err}")
        # exponential backoff: 2, 4, 8, 16 s (+ jitter), or the server's Retry-After; BFF_BACKOFF scales it (0 in tests)
        time.sleep(max(retry_after, min(60, 2 ** (attempt + 1)) + random.uniform(0, 1)) * float(os.environ.get("BFF_BACKOFF", "1")))
    try:
        data = _strip(json.loads(txt)) if txt.strip() else None
    except json.JSONDecodeError:
        raise ApiError(f"{endpoint}: antwoord is geen JSON") from None
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    return data


def report():
    """One log line: how much this run asked of the federation's server (counts only)."""
    n = stats["requests"]
    return (f"API: {n} verzoeken, {stats['cached']} uit de cache van deze run, {stats['errors']} mislukt, "
            f"{stats['slow']} traag (> 2 s), gem. {stats['time'] / n if n else 0:.2f} s, max. {stats['max']:.1f} s, "
            f"looptijd {time.time() - stats['start']:.0f} s")
