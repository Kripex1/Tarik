"""Tarik: paste YouTube links, get MP4 or MP3, one by one or as a ZIP.

Runs on your own computer at http://127.0.0.1:5173
"""
import atexit
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import uuid
import webbrowser
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

import imageio_ffmpeg
import yt_dlp
from flask import Flask, Response, abort, jsonify, request, send_file
from yt_dlp.utils import DownloadCancelled

# ---------------------------------------------------------------- settings
PORT = int(os.environ.get("PORT", 5173))
MAX_ITEMS = 50          # most videos in one batch
PARALLEL = 3            # downloads running at the same time
KEEP_SECONDS = 2 * 3600 # finished files are deleted after this long

ALLOWED_HOSTS = {"127.0.0.1", "localhost"}
if os.environ.get("CODESPACE_NAME"):  # running in GitHub Codespaces: allow its private address too
    _domain = os.environ.get("GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN", "app.github.dev")
    ALLOWED_HOSTS.add(f"{os.environ['CODESPACE_NAME']}-{PORT}.{_domain}".lower())

FROZEN = getattr(sys, "frozen", False)  # True inside the Windows app
ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
WORK = Path(tempfile.mkdtemp(prefix="tarik-"))
atexit.register(shutil.rmtree, WORK, ignore_errors=True)

app = Flask(__name__, static_folder=str(ROOT / "static"), static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024
pool = ThreadPoolExecutor(PARALLEL)
jobs, jobs_lock = {}, threading.Lock()

VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
LIST_ID = re.compile(r"[A-Za-z0-9_-]{12,64}")
HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
         "youtube-nocookie.com", "www.youtube-nocookie.com", "youtu.be", "www.youtu.be"}
MP4_HEIGHTS = {"best": None, "1080": 1080, "720": 720, "480": 480}
MP3_RATES = {"320", "192", "128"}


# ---------------------------------------------------------------- links
def parse_link(raw):
    """Return ('video', id), ('playlist', id) or None. Only YouTube is accepted."""
    raw = raw.strip("<>\"'()[],;")
    if not re.match(r"https?://", raw, re.I):
        raw = "https://" + raw
    try:
        url = urlparse(raw)
        host = (url.hostname or "").lower()
    except ValueError:
        return None
    if host not in HOSTS:
        return None
    query = parse_qs(url.query)
    parts = [p for p in url.path.split("/") if p]
    vid = None
    if host.endswith("youtu.be"):
        vid = parts[0] if parts else None
    elif parts and parts[0] in {"shorts", "live", "embed", "v"} and len(parts) > 1:
        vid = parts[1]
    else:
        vid = query.get("v", [None])[0]
    if vid and VIDEO_ID.fullmatch(vid):
        return "video", vid
    plist = query.get("list", [None])[0]
    if plist and LIST_ID.fullmatch(plist):
        return "playlist", plist
    return None


def video_url(vid):
    return f"https://www.youtube.com/watch?v={vid}"


# ---------------------------------------------------------------- yt-dlp
def ffmpeg_path():
    if FROZEN:
        return str(ROOT / "bin" / "ffmpeg.exe")
    return imageio_ffmpeg.get_ffmpeg_exe()


def deno_path():  # YouTube needs a JavaScript runtime; the "deno" package ships one
    if FROZEN:
        return str(ROOT / "bin" / "deno.exe")
    try:
        import deno
        return deno.find_deno_bin()
    except Exception:
        return None


def base_options():
    opts = {"quiet": True, "no_warnings": True, "noprogress": True, "noplaylist": True,
            "socket_timeout": 20, "retries": 5, "fragment_retries": 5, "color": "never",
            "ffmpeg_location": ffmpeg_path()}
    if deno_path():
        opts["js_runtimes"] = {"deno": {"path": deno_path()}}
    return opts


def friendly(error):
    text = re.sub(r"\x1b\[[0-9;]*m", "", str(error))
    low = text.lower()
    if "not a bot" in low or "429" in low:
        return ("YouTube blocks many downloads from GitHub's servers. Run Tarik on your own computer instead."
                if os.environ.get("CODESPACE_NAME") else
                "YouTube is limiting requests from your network. Wait a while, then retry.")
    if "private" in low:
        return "This video is private."
    if "confirm your age" in low or "age-restricted" in low:
        return "This video is age-restricted, so it needs a signed-in account."
    if "members-only" in low or "join this channel" in low:
        return "This video is for channel members only."
    if "drm" in low:
        return "This video is protected and can't be saved."
    if "live event" in low or "premieres in" in low:
        return "This stream hasn't started or finished yet."
    if "unavailable" in low or "removed" in low or "404" in low:
        return "This video is unavailable. Check the link."
    if any(s in low for s in ("resolve", "timed out", "connection", "unable to connect", "getaddrinfo")):
        return "Couldn't reach YouTube. Check your internet, then retry."
    if "no space" in low:
        return "Your disk is full. Free some space, then retry."
    if FROZEN:
        return "Download failed. Install the newest Tarik (see Guide), then retry."
    return "Download failed. Restart Tarik to get the latest engine, then retry."


def describe(vid):
    """Title and channel. The light oEmbed lookup first, a full lookup if that fails."""
    with yt_dlp.YoutubeDL(base_options()) as ydl:
        try:
            q = urlencode({"url": video_url(vid), "format": "json"})
            data = json.loads(ydl.urlopen("https://www.youtube.com/oembed?" + q).read())
            return {"id": vid, "title": data["title"], "author": data.get("author_name", "")}
        except Exception:
            pass
        try:
            info = ydl.extract_info(video_url(vid), download=False)
            return {"id": vid, "title": info.get("title") or vid,
                    "author": info.get("channel") or info.get("uploader") or ""}
        except Exception as e:
            return {"id": vid, "title": video_url(vid), "author": "", "error": friendly(e)}


def expand_playlist(pid, limit):
    opts = {**base_options(), "noplaylist": False, "extract_flat": "in_playlist", "playlistend": limit}
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(f"https://www.youtube.com/playlist?list={pid}", download=False)
    return [{"id": e["id"], "title": e.get("title") or e["id"],
             "author": e.get("channel") or e.get("uploader") or ""}
            for e in info.get("entries") or [] if e and VIDEO_ID.fullmatch(e.get("id") or "")]


# ---------------------------------------------------------------- jobs
class Job:
    def __init__(self, items, fmt, quality):
        self.id = uuid.uuid4().hex
        self.dir = WORK / self.id
        self.dir.mkdir()
        self.fmt, self.quality = fmt, quality
        self.items = [{"id": v, "title": t, "state": "queued", "progress": 0.0, "speed": None,
                       "size": None, "error": None, "file": None} for v, t in items]
        self.phase = "working"   # working, zipping, done, cancelled
        self.zip = None
        self.cancelled = False
        self.touched = time.time()
        self.lock = threading.Lock()

    def start(self, indexes):
        for i in indexes:
            pool.submit(self.run, i)

    def public(self):
        return {"id": self.id, "phase": self.phase, "format": self.fmt,
                "zip": self.zip.stat().st_size if self.zip else None,
                "items": [{k: v for k, v in it.items() if k != "file"} for it in self.items]}

    def run(self, index):
        item = self.items[index]
        folder = self.dir / str(index)
        try:
            if self.cancelled:
                raise DownloadCancelled()
            shutil.rmtree(folder, ignore_errors=True)
            folder.mkdir()
            item["state"] = "downloading"
            self.download(item, folder)
            files = [f for f in folder.iterdir() if f.suffix == "." + self.fmt]
            if not files:
                raise RuntimeError("no output file")
            item.update(file=files[0], size=files[0].stat().st_size, progress=1.0, state="done")
        except DownloadCancelled:
            item["state"] = "cancelled"
        except Exception as e:
            app.logger.warning("%s: %s", item["id"], e)
            item.update(state="cancelled" if self.cancelled else "error", error=friendly(e))
        finally:
            item["speed"] = None
            self.finish()

    def download(self, item, folder):
        seen = []

        def on_progress(d):
            if self.cancelled:
                raise DownloadCancelled()
            name = d.get("filename")
            if name not in seen:
                seen.append(name)
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            part = 1 if d["status"] == "finished" else (d.get("downloaded_bytes") or 0) / total if total else 0
            # An MP4 arrives as a large picture file followed by a small sound file.
            if self.fmt == "mp4":
                value = part * .9 if len(seen) == 1 else .9 + part * .08
            else:
                value = part * .95
            item["progress"] = max(item["progress"], min(value, .98))
            item["speed"] = d.get("speed")

        def on_convert(d):
            if self.cancelled:
                raise DownloadCancelled()
            if d["status"] == "started" and d.get("postprocessor") != "MoveFiles":
                item.update(state="converting", speed=None)

        item["progress"] = 0.0
        opts = {**base_options(), "progress_hooks": [on_progress], "postprocessor_hooks": [on_convert],
                "outtmpl": str(folder / "%(title).100B.%(ext)s"), "windowsfilenames": True,
                "writethumbnail": self.fmt == "mp3"}
        if self.fmt == "mp3":
            opts["format"] = "bestaudio/best"
            opts["postprocessors"] = [
                {"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": self.quality},
                {"key": "FFmpegMetadata"},
                {"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"},
                {"key": "EmbedThumbnail"}]
        else:
            h = MP4_HEIGHTS[self.quality]
            cap = f"[height<={h}]" if h else ""
            # H.264 + AAC plays everywhere, so prefer it. "Best" allows newer codecs for 4K.
            compatible = f"bv*[vcodec^=avc1]{cap}+ba[ext=m4a]/b[ext=mp4]{cap}/" if h else ""
            opts["format"] = f"{compatible}bv*{cap}+ba[ext=m4a]/bv*{cap}+ba/b{cap}/b"
            opts["merge_output_format"] = "mp4"
            opts["postprocessors"] = [{"key": "FFmpegVideoRemuxer", "preferedformat": "mp4"},
                                      {"key": "FFmpegMetadata"}]
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.extract_info(video_url(item["id"]), download=True)

    def finish(self):
        """After the last item, pack everything that succeeded."""
        with self.lock:
            self.touched = time.time()
            if self.phase != "working" or any(i["state"] in ("queued", "downloading", "converting") for i in self.items):
                return
            if self.cancelled:
                self.phase = "cancelled"
                shutil.rmtree(self.dir, ignore_errors=True)
                return
            done = [i for i in self.items if i["state"] == "done"]
            self.phase = "zipping" if len(done) > 1 else "done"
        if self.phase == "zipping":
            try:
                target, names = self.dir / "all.zip", set()
                with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
                    for item in done:
                        z.write(item["file"], unique_name(item["file"].name, names))
                self.zip = target
            except OSError as e:
                app.logger.warning("zip: %s", e)
            self.phase = "done"

    def retry(self):
        with self.lock:
            if self.phase != "done":
                return
            again = [n for n, i in enumerate(self.items) if i["state"] == "error"]
            for n in again:
                self.items[n].update(state="queued", progress=0.0, error=None)
            if not again:
                return
            self.zip, self.phase = None, "working"
        self.start(again)


def unique_name(name, taken):
    stem, ext = os.path.splitext(name)
    out, n = name, 2
    while out.lower() in taken:
        out, n = f"{stem} ({n}){ext}", n + 1
    taken.add(out.lower())
    return out


def sweep():
    while True:
        time.sleep(300)
        with jobs_lock:
            old = [k for k, j in jobs.items() if j.phase in ("done", "cancelled") and time.time() - j.touched > KEEP_SECONDS]
            for k in old:
                shutil.rmtree(jobs.pop(k).dir, ignore_errors=True)


# ---------------------------------------------------------------- web
@app.before_request
def only_this_site():
    """Stop other websites you visit from driving this local app."""
    if request.host.split(":")[0] not in ALLOWED_HOSTS:
        abort(403)
    if request.method not in ("GET", "HEAD") and not request.is_json:
        abort(415)


@app.get("/api/ping")
def ping():
    return jsonify(app="tarik")


@app.get("/")
def home():
    return app.send_static_file("index.html")


@app.post("/api/resolve")
def resolve():
    words = [w for w in re.split(r"[\s,]+", str((request.json or {}).get("text", ""))) if w]
    links, ignored = [], 0
    for w in words:
        link = parse_link(w)
        if link is None:
            ignored += 1
        elif link not in links:
            links.append(link)
    if not links:
        return jsonify(error="No YouTube links found. Paste a link that starts with youtube.com or youtu.be."), 400

    def load(link):
        kind, key = link
        if kind == "video":
            return [describe(key)]
        try:
            return expand_playlist(key, MAX_ITEMS + 1)
        except Exception as e:
            app.logger.warning("playlist %s: %s", key, e)
            return []

    out, ids, empty = [], set(), 0
    with ThreadPoolExecutor(8) as readers:
        for link, group in zip(links, readers.map(load, links[:MAX_ITEMS])):
            empty += link[0] == "playlist" and not group
            for item in group:
                if item["id"] not in ids:
                    ids.add(item["id"])
                    out.append(item)
    if not out:
        return jsonify(error="Couldn't open that playlist. Check that it's public or unlisted, then try again."), 400
    trimmed = len(out) > MAX_ITEMS or len(links) > MAX_ITEMS
    return jsonify(items=out[:MAX_ITEMS], ignored=ignored, emptyPlaylists=empty, trimmed=trimmed, max=MAX_ITEMS)


@app.post("/api/jobs")
def create_job():
    data = request.json or {}
    fmt, quality, raw = data.get("format"), str(data.get("quality")), data.get("items")
    if fmt not in ("mp4", "mp3") or quality not in (MP4_HEIGHTS if fmt == "mp4" else MP3_RATES):
        abort(400)
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_ITEMS:
        abort(400)
    items = []
    for r in raw:
        if not isinstance(r, dict) or not VIDEO_ID.fullmatch(str(r.get("id"))):
            abort(400)
        items.append((r["id"], str(r.get("title", ""))[:300]))
    job = Job(items, fmt, quality)
    with jobs_lock:
        jobs[job.id] = job
    job.start(range(len(items)))
    return jsonify(job.public())


def find(job_id):
    return jobs.get(job_id) or abort(404)


@app.get("/api/jobs/<job_id>")
def job_state(job_id):
    return jsonify(find(job_id).public())


@app.post("/api/jobs/<job_id>/retry")
def job_retry(job_id):
    job = find(job_id)
    job.retry()
    return jsonify(job.public())


@app.post("/api/jobs/<job_id>/cancel")
def job_cancel(job_id):
    job = find(job_id)
    job.cancelled = True
    return jsonify(ok=True)


@app.get("/api/jobs/<job_id>/files/<int:index>")
def job_file(job_id, index):
    job = find(job_id)
    if index >= len(job.items) or job.items[index]["state"] != "done":
        abort(404)
    job.touched = time.time()
    path = job.items[index]["file"]
    return send_file(path, as_attachment=True, download_name=path.name)


@app.get("/api/jobs/<job_id>/zip")
def job_zip(job_id):
    job = find(job_id)
    if not job.zip:
        abort(404)
    job.touched = time.time()
    return send_file(job.zip, as_attachment=True, download_name=f"Tarik {job.fmt.upper()} {time.strftime('%Y-%m-%d %H.%M')}.zip")


@app.get("/api/thumb/<vid>")
def thumb(vid):
    if not VIDEO_ID.fullmatch(vid):
        abort(404)
    try:
        with yt_dlp.YoutubeDL(base_options()) as ydl:
            data = ydl.urlopen(f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg").read()
    except Exception:
        abort(404)
    return Response(data, mimetype="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


if __name__ == "__main__":
    from waitress import serve
    threading.Thread(target=sweep, daemon=True).start()
    address = f"http://127.0.0.1:{PORT}"
    print(f"\n  Tarik is running at {address}\n  Keep this window open. Press Ctrl+C to stop.\n")
    if not os.environ.get("TARIK_NO_BROWSER"):
        threading.Timer(1, webbrowser.open, [address]).start()
    serve(app, host="127.0.0.1", port=PORT, threads=16)
