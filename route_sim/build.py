#!/usr/bin/env python3
"""Build the route simulator page from the current source tree.

    python3 route_sim             live mode: opens the sim and re-runs it every time you save
    python3 route_sim/build.py    build route_sim/index.html once and exit

Reads the route files (src/auton/**), the code they call and setup.hpp, and
inlines them with the simulator into one self-contained HTML page. Nothing here
talks to PROS or the brain.

Options for live mode (also `build.py --watch`):
    --port N     port to serve on (default 8765; the next free one is used if taken)
    --no-open    do not open the browser
"""
import datetime
import json
import os
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# source that is shown / simulated in the page
EMBED_PREFIXES = ("src/main.cpp", "src/auton/", "src/op_control/", "src/util/", "include/eternity_template/")
EMBED_SKIP = ("include/eternity_template/ui/",)
# vendored or generated folders: listed as one row in the file map instead of file by file
COLLAPSE = ("firmware/", "include/pros/", "include/liblvgl/", "include/lemlib/", "include/fmt/", "include/robodash/",
            "include/lemlib-tarball/", "bin/", ".d/", "sim/liblvgl/", "state/", "route_sim/")
SKIP_NAMES = (".DS_Store",)
# folders whose saves trigger a rebuild in live mode
WATCH_DIRS = ("src", "include/eternity_template", "route_sim/src")
PAGE_PARTS = ("page.html", "engine.js", "replay.js", "app.js")


def git(*args):
    try:
        return subprocess.check_output(("git", "-C", ROOT) + args, stderr=subprocess.DEVNULL).decode().strip()
    except Exception:
        return ""


def list_files():
    out = git("ls-files", "--cached", "--others", "--exclude-standard")
    if out:
        return sorted(set(out.splitlines()))
    found = []
    for base, dirs, names in os.walk(ROOT):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for n in names:
            found.append(os.path.relpath(os.path.join(base, n), ROOT).replace(os.sep, "/"))
    return sorted(found)


def collect():
    """Read the repo into the data blob the page runs on."""
    files, tree, collapsed = {}, [], {}
    for path in list_files():
        if os.path.basename(path) in SKIP_NAMES or not os.path.isfile(os.path.join(ROOT, path)):
            continue
        prefix = next((c for c in COLLAPSE if path.startswith(c)), None)
        if prefix:
            collapsed[prefix] = collapsed.get(prefix, 0) + 1
            continue
        embed = path.startswith(EMBED_PREFIXES) and not path.startswith(EMBED_SKIP) and path.endswith((".cpp", ".hpp", ".h"))
        lines = 0
        try:
            with open(os.path.join(ROOT, path), encoding="utf-8") as f:
                text = f.read()
            lines = text.count("\n") + (0 if text.endswith("\n") or not text else 1)
            if embed:
                files[path] = text
        except (UnicodeDecodeError, OSError):
            text = None
        tree.append({"path": path, "lines": lines, "embedded": bool(embed and text is not None)})
    for prefix, count in sorted(collapsed.items()):
        tree.append({"path": prefix, "count": count, "folder": True})

    dirty = [l for l in git("status", "--porcelain").splitlines()
             if "route_sim/" not in l and "D" not in l[:2]]
    return {
        "generated": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "commit": git("rev-parse", "--short", "HEAD"),
        "branch": git("rev-parse", "--abbrev-ref", "HEAD"),
        "dirty": [l.split(None, 1)[-1] for l in dirty],
        "tree": tree,
        "files": files,
    }


def read_part(name):
    with open(os.path.join(HERE, "src", name), encoding="utf-8") as f:
        return f.read()


def blob_of(data):
    return json.dumps(data, separators=(",", ":")).replace("</", "<\\/")


def render(data):
    page = read_part("page.html")
    for marker, value in (("/*__ENGINE__*/", read_part("engine.js")), ("/*__REPLAY__*/", read_part("replay.js")),
                          ("/*__APP__*/", read_part("app.js")), ("/*__DATA__*/", blob_of(data))):
        if marker not in page:
            raise SystemExit("page.html is missing the marker " + marker)
        page = page.replace(marker, value.replace("</script", "<\\/script") if marker != "/*__DATA__*/" else value)
    return page


def build(quiet=False):
    """Write route_sim/index.html. Returns (page, data)."""
    data = collect()
    page = render(data)
    out = os.path.join(HERE, "index.html")
    with open(out, "w", encoding="utf-8") as f:
        f.write(page)
    if not quiet:
        print("wrote %s (%d KB, %d source files embedded, commit %s%s)" % (
            os.path.relpath(out, ROOT), len(page) // 1024, len(data["files"]), data["commit"] or "?",
            " + local changes" if data["dirty"] else ""), flush=True)
    return page, data


# ---------------------------------------------------------------------------- live mode

def snapshot():
    """{path: (mtime, size)} for every file a save could change."""
    seen = {}
    for d in WATCH_DIRS:
        for base, dirs, names in os.walk(os.path.join(ROOT, d)):
            dirs[:] = [x for x in dirs if not x.startswith(".")]
            for n in names:
                if n in SKIP_NAMES or n.endswith((".swp", "~")):
                    continue
                p = os.path.join(base, n)
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                seen[os.path.relpath(p, ROOT).replace(os.sep, "/")] = (st.st_mtime_ns, st.st_size)
    return seen


def watch(port=8765, open_browser=True):
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    cond = threading.Condition()
    # id: bumps on every rebuild. app: bumps when the simulator's own files change (the page must reload fully).
    live = {"id": 1, "app": 1, "changed": [], "page": b"", "data": b"", "error": None}

    def rebuild(changed):
        try:
            page, data = build(quiet=True)
            body, blob, err = page.encode("utf-8"), blob_of(data).encode("utf-8"), None
        except (Exception, SystemExit) as e:  # keep serving the last good build
            body, blob, err = None, None, str(e) or e.__class__.__name__
        with cond:
            if body is not None:
                live["page"], live["data"] = body, blob
            live["error"] = err
            live["changed"] = changed
            live["id"] += 1
            if any(c.startswith("route_sim/src/") for c in changed):
                live["app"] += 1
            cond.notify_all()
        stamp = datetime.datetime.now().strftime("%H:%M:%S")
        if err:
            print("%s  build failed: %s" % (stamp, err), flush=True)
        elif changed:
            print("%s  updated: %s" % (stamp, ", ".join(os.path.basename(c) for c in changed[:4]) + (" …" if len(changed) > 4 else "")), flush=True)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def send(self, body, ctype, code=200):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_GET(self):
            path, _, query = self.path.partition("?")
            if path in ("/", "/index.html"):
                self.send(live["page"], "text/html; charset=utf-8")
            elif path == "/__data":
                self.send(live["data"], "application/json")
            elif path == "/__live":
                # long poll: answers as soon as a newer build exists, or after 25 s with the same id
                since = -1
                for part in query.split("&"):
                    if part.startswith("since="):
                        try:
                            since = int(part[6:])
                        except ValueError:
                            pass
                with cond:
                    if since >= 0:
                        cond.wait_for(lambda: live["id"] != since, timeout=25)
                    state = {k: live[k] for k in ("id", "app", "changed", "error")}
                self.send(json.dumps(state).encode("utf-8"), "application/json")
            else:
                self.send(b"not found", "text/plain", 404)

        def log_message(self, *args):
            pass

    rebuild([])
    if live["error"]:
        raise SystemExit("could not build the page: " + live["error"])

    server = None
    for p in range(port, port + 20):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", p), Handler)
            break
        except OSError:
            continue
    if server is None:
        raise SystemExit("no free port between %d and %d" % (port, port + 19))
    server.daemon_threads = True
    url = "http://localhost:%d/" % server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()

    print("", flush=True)
    print("  Route sim is live at  %s" % url, flush=True)
    print("  Save a file in VS Code and the sim re-runs by itself.", flush=True)
    print("  Nothing is uploaded to the brain.  Press Ctrl+C here to stop.", flush=True)
    print("", flush=True)
    if open_browser:
        try:
            import webbrowser
            webbrowser.open(url)
        except Exception:
            pass

    before = snapshot()
    try:
        while True:
            time.sleep(0.3)
            now = snapshot()
            if now == before:
                continue
            time.sleep(0.15)  # let the editor finish writing
            now = snapshot()
            changed = sorted(p for p in set(now) | set(before) if now.get(p) != before.get(p))
            before = now
            rebuild(changed)
    except KeyboardInterrupt:
        print("\nstopped.", flush=True)
    finally:
        server.shutdown()


def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    if "-h" in args or "--help" in args:
        print(__doc__.strip())
        return
    if "--watch" in args:
        port = 8765
        if "--port" in args:
            try:
                port = int(args[args.index("--port") + 1])
            except (IndexError, ValueError):
                raise SystemExit("--port needs a number")
        watch(port=port, open_browser="--no-open" not in args)
    else:
        build()


if __name__ == "__main__":
    main()
