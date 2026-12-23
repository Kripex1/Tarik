"""Windows app: runs the Tarik server and shows it in its own Edge window.

Closing the window closes the app.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

HOME = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "TarikData"
HOME.mkdir(parents=True, exist_ok=True)
if sys.stderr is None or sys.stdout is None:  # a windowed app has no console, so log to a file
    sys.stdout = sys.stderr = open(HOME / "tarik.log", "w", encoding="utf-8", buffering=1)
if not getattr(sys, "frozen", False):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def is_tarik(port):
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://127.0.0.1:{port}/api/ping", timeout=1) as r:
            return json.load(r).get("app") == "tarik"
    except Exception:
        return False


def free_port(first):
    for port in [first, *range(first + 1, first + 20), 0]:
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue


def edge():
    for var in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
        path = Path(os.environ.get(var, "")) / "Microsoft/Edge/Application/msedge.exe"
        if path.is_file():
            return str(path)
    return None


def show(address):
    """Open the window and wait until it's closed."""
    browser = edge()
    if browser:
        started = time.time()
        subprocess.run([browser, f"--app={address}", f"--user-data-dir={HOME / 'window'}", "--window-size=1280,860",
                        "--no-first-run", "--no-default-browser-check", "--disable-background-mode",
                        "--disable-features=msEdgeStartupBoost"])
        if time.time() - started > 3:
            return
    webbrowser.open(address)
    import ctypes
    ctypes.windll.user32.MessageBoxW(None, f"Tarik is open in your browser at {address}\n\nClick OK to stop it.", "Tarik", 0x40)


def self_test():
    """Used by the build to check that every bundled part really works."""
    import app
    import mutagen  # noqa: F401
    import yt_dlp
    import yt_dlp_ejs  # noqa: F401
    out = {"yt-dlp": yt_dlp.version.__version__}
    out["ffmpeg"] = subprocess.run([app.ffmpeg_path(), "-version"], capture_output=True, text=True, check=True).stdout.split("\n")[0]
    out["deno"] = subprocess.run([app.deno_path(), "--version"], capture_output=True, text=True, check=True).stdout.split("\n")[0]
    with yt_dlp.YoutubeDL(app.base_options()):
        pass
    assert (app.ROOT / "static" / "index.html").is_file()
    # Make a clip, then run it through the same MP3 and MP4 steps a real download uses.
    work = Path(tempfile.mkdtemp())
    clip = work / "clip.mp4"
    subprocess.run([app.ffmpeg_path(), "-v", "error", "-f", "lavfi", "-i", "testsrc2=d=2", "-f", "lavfi", "-i", "sine=d=2",
                    "-c:v", "libx264", "-c:a", "aac", "-shortest", str(clip)], check=True)
    import functools
    import http.server
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(work))
    web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    app.video_url = lambda vid: f"http://127.0.0.1:{web.server_port}/clip.mp4"
    for fmt, quality in (("mp4", "720"), ("mp3", "192")):
        job = app.Job([("aaaaaaaaaaa", "one"), ("bbbbbbbbbbb", "two")], fmt, quality)
        job.start([0, 1])
        end = time.time() + 120
        while job.phase != "done" and time.time() < end:
            time.sleep(.2)
        out[fmt] = [i["state"] for i in job.items] + [bool(job.zip)]
        assert out[fmt] == ["done", "done", True], out
    out["ok"] = True
    return out


def main():
    if "--self-test" in sys.argv:
        try:
            result = self_test()
        except BaseException as e:
            result = {"ok": False, "error": repr(e)}
        Path(sys.argv[-1]).write_text(json.dumps(result, indent=2), encoding="utf-8")
        os._exit(0 if result["ok"] else 1)

    first = int(os.environ.get("PORT", 5173))
    if is_tarik(first):  # already open: just show another window
        return show(f"http://127.0.0.1:{first}")
    for old in Path(tempfile.gettempdir()).glob("tarik-*"):  # left behind if the PC was switched off
        if time.time() - old.stat().st_mtime > 86400:
            shutil.rmtree(old, ignore_errors=True)
    port = free_port(first)
    import app
    from waitress import serve
    threading.Thread(target=app.sweep, daemon=True).start()
    threading.Thread(target=serve, args=(app.app,), kwargs={"host": "127.0.0.1", "port": port, "threads": 16}, daemon=True).start()
    for _ in range(100):
        if is_tarik(port):
            break
        time.sleep(.1)
    show(f"http://127.0.0.1:{port}")
    for job in list(app.jobs.values()):
        job.cancelled = True
    time.sleep(.5)
    shutil.rmtree(app.WORK, ignore_errors=True)
    os._exit(0)


if __name__ == "__main__":
    main()
