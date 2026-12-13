<div align="center">
  <img src="https://raw.githubusercontent.com/Hoaxr/Atlas/main/assets/logo.png" alt="Atlas" width="360" />
  <p><strong>All-in-one self-hosted media command center in a single lightweight container.</strong></p>
  <p>
    <a href="https://github.com/Hoaxr/Atlas">GitHub</a> •
    <a href="https://github.com/Hoaxr/Atlas/releases">Releases</a> •
    <a href="https://github.com/Hoaxr/Atlas/issues">Issues</a>
  </p>
  <p>
    <a href="https://github.com/Hoaxr/Atlas/releases/latest/download/Atlas.ipa"><img src="https://raw.githubusercontent.com/Hoaxr/Atlas/main/assets/ios.png" alt="Download for iOS" width="165" /></a>
    &nbsp;
    <a href="https://github.com/Hoaxr/Atlas/releases/latest/download/Atlas.apk"><img src="https://raw.githubusercontent.com/Hoaxr/Atlas/main/assets/android.png" alt="Download for Android" width="165" /></a>
  </p>
</div>

---

## What is Atlas?

**Atlas** unifies movie, TV show, music, and book management alongside download automation, subtitle synchronization, user requests, and active stream monitoring into a single web application and SQLite database.

Instead of running and maintaining separate Radarr, Sonarr, Lidarr, Bazarr, Tautulli, and Overseerr containers, Atlas runs everything on one port (`9898`).

---

## Highlights

- **Movies, TV Shows, Music & Books** — TMDB, MusicBrainz/Deezer, and Open Library metadata, release calendars, custom naming templates, and smart cleanup suggestions.
- **Downloads & Indexers** — Integrates with qBittorrent, Transmission, Deluge, rTorrent, SABnzbd, NZBGet, Prowlarr, Torznab, Newznab, and Jackett.
- **Subtitles & AI Translation** — Search OpenSubtitles, SubDL, and SubSource; repair timing drift with FFmpeg VAD sync; translate subtitles with Claude, DeepSeek, Gemini, or Google Translate.
- **Streaming, Requests & Security** — Plex/Jellyfin/Emby session monitoring, user request portal with quotas, Discord/Telegram/Pushover notifications, and TOTP 2FA.
- **Mobile Apps (iOS & Android)** — Companion Capacitor apps (`.ipa` and `.apk`) with HTTPS and local LAN HTTP support plus built-in update notifications.

---

## Interface Preview

![Atlas Movies Library](https://raw.githubusercontent.com/Hoaxr/Atlas/main/docs/screenshots/movies.png)

| TV Shows | Music |
| :---: | :---: |
| ![TV Shows](https://raw.githubusercontent.com/Hoaxr/Atlas/main/docs/screenshots/tv-shows.png) | ![Music](https://raw.githubusercontent.com/Hoaxr/Atlas/main/docs/screenshots/music.png) |

| Books | Downloads |
| :---: | :---: |
| ![Books](https://raw.githubusercontent.com/Hoaxr/Atlas/main/docs/screenshots/books.png) | ![Downloads](https://raw.githubusercontent.com/Hoaxr/Atlas/main/docs/screenshots/downloads.png) |

| Settings | Library Scan |
| :---: | :---: |
| ![Settings](https://raw.githubusercontent.com/Hoaxr/Atlas/main/docs/screenshots/settings.png) | ![Library Scan](https://raw.githubusercontent.com/Hoaxr/Atlas/main/docs/screenshots/library-scan.png) |

---

## Image Information

- **Repository:** `bdekkernl/atlas`
- **Tags:** `latest` (tracks `main`), plus short Git SHA tags (e.g. `5ec179e`)
- **Base Image:** `node:22.23.4-alpine` with `ffmpeg` and `su-exec`
- **Supported Architectures:** `linux/amd64`
- **Default Port:** `9898`

---

## Requirements

- Docker and Docker Compose
- A free [TMDB API Key](https://www.themoviedb.org/documentation/api) (entered in the web UI during setup)
- Persistent storage for `/app/server/data`

---

## Docker Compose Installation

### 1. Generate a `JWT_SECRET`

```bash
cat > .env << EOF
JWT_SECRET=$(openssl rand -hex 32)
EOF
```

### 2. Create `docker-compose.yml`

```yaml
services:
  atlas:
    image: bdekkernl/atlas:latest
    container_name: Atlas
    restart: unless-stopped
    init: true
    stop_grace_period: 30s
    ports:
      - "9898:9898"
    environment:
      - PUID=1000
      - PGID=1000
      - TZ=Europe/Amsterdam
      - NODE_ENV=production
      - PORT=9898
      - CORS_ORIGIN=http://localhost:9898
      - JWT_SECRET=${JWT_SECRET}
    volumes:
      - /path/to/atlas/config:/app/server/data
      - /path/to/movies:/data/movies
      - /path/to/tvshows:/data/tvshows
      - /path/to/music:/data/music
      - /path/to/books:/data/books
      - /path/to/downloads:/data/downloads
    healthcheck:
      test: ["CMD", "wget", "--quiet", "--tries=1", "--spider", "http://127.0.0.1:9898/api/auth/status"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 20s
```

### 3. Start the Container

```bash
docker compose up -d
```

Open `http://localhost:9898` (or `http://<server-ip>:9898`) and complete the first-time setup wizard.

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | :---: | --- | --- |
| `JWT_SECRET` | Yes | — | Random secret for JWT session signing (`openssl rand -hex 32`). |
| `PORT` | No | `9898` | Port the web server listens on inside the container. |
| `TZ` | No | `UTC` | Timezone for schedules and release dates (e.g. `Europe/Amsterdam`). |
| `PUID` | No | `1000` | User ID for `/app/server/data` file permissions. |
| `PGID` | No | `1000` | Group ID for `/app/server/data` file permissions. |
| `CORS_ORIGIN` | No | `http://localhost:9898` | Allowed browser origin(s) when behind a reverse proxy (comma-separated). |
| `NODE_ENV` | No | `production` | Runtime environment mode. |

---

## Volume Mappings

| Container Path | Required | Description |
| --- | :---: | --- |
| `/app/server/data` | Yes | SQLite database (`database.sqlite`), artwork cache, and settings. |
| `/data/movies` | No | Movies root folder. |
| `/data/tvshows` | No | TV shows root folder. |
| `/data/music` | No | Music root folder. |
| `/data/books` | No | eBooks and audiobooks root folder. |
| `/data/downloads` | No | Completed downloads directory shared with your download client. |

---

## Port Configuration

| Port | Protocol | Description |
| --- | :---: | --- |
| `9898` | TCP | Web UI, REST API, and WebSocket server. |

For reverse proxy deployments on the same host, bind to localhost (`127.0.0.1:9898:9898`) and set `CORS_ORIGIN` to your proxy domain (e.g. `https://atlas.example.com`).

---

## Updating the Container

```bash
docker compose pull
docker compose up -d
```

Your database and settings in `/app/server/data` are preserved across updates.

---

## Troubleshooting

- **Container exits immediately with `JWT_SECRET` error:** Ensure `JWT_SECRET` is set in your `.env` file or `environment:` block.
- **CORS / login errors behind a reverse proxy:** Set `CORS_ORIGIN` to the exact scheme and domain you access Atlas from (e.g. `https://atlas.example.com`), and forward WebSocket upgrade headers (`Upgrade`, `Connection`) in your proxy.
- **Permission errors on `/app/server/data` or media folders:** Match `PUID` and `PGID` to the owner of your host directories (`id -u` and `id -g`).
- **Hardlinks not working on import:** Make sure your `/data/downloads` and media folders live on the same underlying host filesystem/mount so atomic hardlinks can succeed.

---

## Mobile Apps (iOS & Android)

Atlas also provides companion **iOS** (`Atlas.ipa`) and **Android** (`Atlas.apk`) apps that connect to your self-hosted container over HTTPS or local LAN HTTP:

<p>
  <a href="https://github.com/Hoaxr/Atlas/releases/latest/download/Atlas.ipa"><img src="https://raw.githubusercontent.com/Hoaxr/Atlas/main/assets/ios.png" alt="Download for iOS" width="195" /></a>
  &nbsp;
  <a href="https://github.com/Hoaxr/Atlas/releases/latest/download/Atlas.apk"><img src="https://raw.githubusercontent.com/Hoaxr/Atlas/main/assets/android.png" alt="Download for Android" width="195" /></a>
</p>

- Download `Atlas.ipa` or `Atlas.apk` from [GitHub Releases](https://github.com/Hoaxr/Atlas/releases) (or the [iOS](https://github.com/Hoaxr/Atlas/actions/workflows/ios-ipa.yml) / [Android](https://github.com/Hoaxr/Atlas/actions/workflows/android-apk.yml) workflow artifacts).

---

## Links

- **Source Code:** [github.com/Hoaxr/Atlas](https://github.com/Hoaxr/Atlas)
- **Bug Reports & Support:** [github.com/Hoaxr/Atlas/issues](https://github.com/Hoaxr/Atlas/issues)
- **Releases:** [github.com/Hoaxr/Atlas/releases](https://github.com/Hoaxr/Atlas/releases)
