# Tarik

Paste YouTube links and save them as MP4 or MP3. Two or more videos are packed into one ZIP.

![Tarik home page](docs/home.png)

## Windows app

Download **Tarik-Setup.exe** from the [latest release](https://github.com/Kripex1/Tarik/releases/latest) and open it. Python isn't needed. If Windows shows a blue warning, choose **More info**, then **Run anyway**: the app is new and isn't signed with a paid certificate.

To publish a new version with the latest download engine, open **Actions**, choose **Windows app**, then **Run workflow**.

## Start it from the code

1. Install [Python](https://www.python.org/downloads/) 3.11 or newer. On Windows, tick **Add python.exe to PATH**.
2. Download this project (**Code**, then **Download ZIP**) and unzip it.
3. Windows: double-click `start.bat`. Mac or Linux: run `bash start.command` in a terminal opened in this folder.

The first start takes a few minutes. Your browser then opens http://127.0.0.1:5173. Keep the black window open while you use the site.

ffmpeg and everything else is installed for you inside this folder.

## Run it on GitHub (Codespaces)

1. On the repo page, choose **Code**, then **Codespaces**, then **Create codespace on main**.
2. Wait a few minutes. The site opens in a new tab by itself. If it doesn't, open the **Ports** tab and click the address next to Tarik.
3. When you finish, stop the codespace at https://github.com/codespaces so it doesn't use up your free hours.

Leave the port set to Private. YouTube often blocks downloads from cloud servers like GitHub's. If that happens, run Tarik on your own computer.

## If downloads fail

YouTube changes often. Close Tarik and start it again: each start updates yt-dlp, the download engine.

## Change things

| What | Where |
| --- | --- |
| Name, headline, all text | `static/index.html` |
| Colours, spacing, glass | `static/style.css` |
| 3D tiles | `web/src/scene.js` |
| Moving backgrounds | `web/src/shaders.js` |
| Buttons and list behaviour | `web/src/main.js` |
| Batch size, parallel downloads, how long files are kept | top of `app.py` |

After changing anything in `web/src`, rebuild with Node.js:

    cd web
    npm install
    npm run build

## How it works

- `app.py` is a Flask server. It reads links, runs yt-dlp (3 at a time), converts with ffmpeg and builds the ZIP.
- The page asks the server for progress every 0.7 seconds.
- Files sit in a temporary folder, deleted after two hours or when Tarik closes normally.
- The server only answers on your own computer and only accepts YouTube links.

## Before putting it online

This is built to run on your own computer. YouTube often blocks hosting providers, and a public server would also need login and rate limits.

YouTube's Terms of Service restrict downloading. Use it for your own videos, Creative Commons videos, or ones you have permission to save.

## Credits

yt-dlp, FFmpeg, Three.js (MIT), Inter and Pixelify Sans (OFL). Design adapted from the Fastshot kit by PrettySites.
