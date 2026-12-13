<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Hoaxr/Atlas/main/assets/logo.png">
    <img src="https://raw.githubusercontent.com/Hoaxr/Atlas/main/assets/logo-light.png" alt="Atlas" width="380">
  </picture>

  <h3>Self-hosted all-in-one media management command center</h3>
  <p>Unify movies, TV shows, music, books, downloads, subtitles, user requests, and playback monitoring in a single container.</p>

  <p>
    <a href="https://hub.docker.com/r/bdekkernl/atlas"><img src="https://img.shields.io/docker/pulls/bdekkernl/atlas?style=flat-square&logo=docker&logoColor=white&label=Docker%20Pulls" alt="Docker Pulls" /></a>
    <a href="https://github.com/Hoaxr/Atlas/releases"><img src="https://img.shields.io/github/v/release/Hoaxr/Atlas?style=flat-square&label=Release" alt="Latest Release" /></a>
    <a href="https://github.com/Hoaxr/Atlas/actions/workflows/docker.yml"><img src="https://img.shields.io/github/actions/workflow/status/Hoaxr/Atlas/docker.yml?style=flat-square&label=Build" alt="Build Status" /></a>
    <a href="https://github.com/Hoaxr/Atlas/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" alt="License: GPL-3.0" /></a>
    <a href="https://bdekker.nl"><img src="https://img.shields.io/badge/Author-BDekker.nl-06b6d4?style=flat-square" alt="BDekker.nl" /></a>
  </p>

  <p>
    <a href="#installation">Installation</a> •
    <a href="#features">Features</a> •
    <a href="#configuration">Configuration</a> •
    <a href="https://hub.docker.com/r/bdekkernl/atlas">Docker Hub</a> •
    <a href="https://github.com/Hoaxr/Atlas/issues">Issues</a>
  </p>

  <p>
    <a href="https://github.com/Hoaxr/Atlas/releases/latest/download/Atlas.ipa"><img src="assets/ios.png" alt="Download for iOS" width="165" /></a>
    &nbsp;
    <a href="https://github.com/Hoaxr/Atlas/releases/latest/download/Atlas.apk"><img src="assets/android.png" alt="Download for Android" width="165" /></a>
  </p>
</div>

---

## Introduction

**Atlas** is a self-hosted media management platform built to replace the overhead of running separate Radarr, Sonarr, Lidarr, Bazarr, Tautulli, and Overseerr instances.

It brings discovery, automated downloading, library organization, subtitle synchronization, user requests, and active stream monitoring into one interface backed by a single SQLite database — with companion **iOS** and **Android** apps for mobile access. Atlas is designed for home server and NAS users who want full control over their media stack without managing half a dozen containers and ports.

> **Note:** Atlas still requires **[Prowlarr](https://prowlarr.com/)** (or compatible Torznab/Newznab/Jackett indexers) to search and grab releases from indexers.

---

## Interface Preview

<div align="center">
  <img src="docs/screenshots/movies.png" alt="Atlas Movies Library" width="900" />
  <p><em>Movies library view with poster grid, quality/subtitle badges, and search.</em></p>
</div>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/tv-shows.png" alt="TV Shows Library" /><br />
      <sub><strong>TV Shows</strong> — Series tracking, episode counts, and network badges</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/movie-details.png" alt="Movie Details" /><br />
      <sub><strong>Media Details</strong> — Cast, trailers, quality info, and subtitle tools</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/music.png" alt="Music Library" /><br />
      <sub><strong>Music Library</strong> — Artist discographies, FLAC/MP3 tags, and web player</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/books.png" alt="Books Library" /><br />
      <sub><strong>Books Library</strong> — eBooks and audiobooks with Open Library metadata</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/epub-reader.png" alt="Built-in EPUB Reader" /><br />
      <sub><strong>EPUB Reader</strong> — Built-in reader with chapters, themes, and progress sync</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/downloads.png" alt="Downloads Queue" /><br />
      <sub><strong>Downloads</strong> — Live torrent and Usenet queue monitoring</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/settings.png" alt="Settings Hub" /><br />
      <sub><strong>Settings</strong> — Unified configuration for users, services, and media rules</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/library-scan.png" alt="Library Management & Scanning" /><br />
      <sub><strong>Library Scan</strong> — Real-time multi-stage library scan and root folders</sub>
    </td>
  </tr>
</table>

<details>
  <summary>View First-Time Setup Wizard</summary>
  <br />
  <div align="center">
    <img src="docs/screenshots/setup.png" alt="First-Time Setup Wizard" width="850" />
    <p><em>Guided onboarding for library paths, menu visibility, and service connections.</em></p>
  </div>
</details>

---

## Features

### Media Management
- **Movies & TV Shows** — Discover trending and upcoming releases via TMDB, monitor seasons and episodes, view cast/crew filmographies, play trailers, and manage release calendars.
- **Music** — Import artist discographies via MusicBrainz and Deezer, track album completeness (`FLAC`, `MP3`), and stream directly through the persistent floating web audio player.
- **Books** — Manage eBooks (`EPUB`, `PDF`, etc.) and audiobooks (`M4B`, `MP3`, etc.) with Open Library metadata and built-in reading/listening progress tracking.

### Automation & Downloads
- **Download Clients** — Two-way integration with **qBittorrent**, **Transmission**, **Deluge**, **SABnzbd**, and **NZBGet**.
- **Indexers** — Connect **Prowlarr** or direct **Torznab**, **Newznab**, and **Jackett** indexers with automated background searches and interactive manual search.
- **Post-Processing & Naming** — Automatic hardlinking/copying, remote-to-local path mapping, custom naming templates (with auto-detection from existing libraries), and executable payload quarantine checks.
- **Subtitles** — Multi-provider search (**OpenSubtitles**, **SubDL**, **SubSource**), FFmpeg speech-to-subtitle sync and drift repair, forced subtitle reclassification, and AI translation (**Claude**, **DeepSeek**, **Google Gemini**, **Google Translate**).

### Monitoring, Requests & Security
- **Stream & Watch Activity** — Live session monitoring and watch history tracking for **Plex**, **Jellyfin**, and **Emby**.
- **User Request Portal** — Dedicated request portal with weekly user quotas, admin approval workflows, and media server user imports.
- **Notifications** — Alerts for grabs, imports, system health, and requests via **Discord**, **Telegram** (including bot commands), and **Pushover**.
- **Security** — JWT authentication, role-based access control, optional **TOTP Two-Factor Authentication (2FA)** with recovery codes, and rate limiting.
- **Mobile Apps** — Capacitor builds for **iOS** (`.ipa`) and **Android** (`.apk`) with built-in update notifications.

---

## Installation

### Prerequisites
- Docker and Docker Compose
- A free [TMDB API Key](https://www.themoviedb.org/documentation/api) (configured in the web UI during setup)
- **[Prowlarr](https://prowlarr.com/)** (or compatible Torznab/Newznab/Jackett indexers) for searching and grabbing releases
- Host directories for your config and media libraries

### 1. Create a `.env` file

Generate a 32-byte hex `JWT_SECRET` in the same directory as your `docker-compose.yml`:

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
```

> **Note:** If you run Atlas behind a reverse proxy on `localhost`, you can bind the port to `127.0.0.1:9898:9898` and set `CORS_ORIGIN` to your public URL (for example, `https://atlas.example.com`).

### 3. Start Atlas

```bash
docker compose up -d
```

Open `http://localhost:9898` in your browser and follow the first-time setup wizard to create your admin account, enter your TMDB API key, and connect your library folders, download clients, and indexers.

### Updating

```bash
docker compose pull
docker compose up -d
```

---

## Configuration

### Environment Variables

| Variable | Required | Default | Description |
| --- | :---: | --- | --- |
| `JWT_SECRET` | Yes | — | Random secret used to sign authentication tokens (generate with `openssl rand -hex 32`). |
| `PORT` | No | `9898` | HTTP server and Web UI port inside the container. |
| `TZ` | No | `UTC` | Container timezone (for example, `Europe/Amsterdam`). |
| `PUID` | No | `1000` | User ID used for file ownership inside `/app/server/data`. |
| `PGID` | No | `1000` | Group ID used for file ownership inside `/app/server/data`. |
| `CORS_ORIGIN` | No | `http://localhost:9898` | Allowed origin(s) for browser requests (comma-separated if multiple). |
| `NODE_ENV` | No | `production` | Node runtime environment. |

### Volume Mappings

| Container Path | Required | Purpose |
| --- | :---: | --- |
| `/app/server/data` | Yes | SQLite database (`database.sqlite`), cached artwork, and settings. |
| `/data/movies` | No | Movie library root folder. |
| `/data/tvshows` | No | TV show library root folder. |
| `/data/music` | No | Music library root folder. |
| `/data/books` | No | eBooks and audiobooks root folder. |
| `/data/downloads` | No | Completed downloads directory shared with your download client. |

All service credentials (TMDB, Prowlarr/indexers, download clients, Plex/Jellyfin/Emby, subtitle providers, AI translation keys, and notification webhooks) are configured directly in **Settings** and stored in the database.

---

## Mobile Apps (iOS & Android)

Atlas includes native **iOS** (`.ipa`) and **Android** (`.apk`) companion apps built with Capacitor:

<p>
  <a href="https://github.com/Hoaxr/Atlas/releases/latest/download/Atlas.ipa"><img src="assets/ios.png" alt="Download for iOS" width="195" /></a>
  &nbsp;
  <a href="https://github.com/Hoaxr/Atlas/releases/latest/download/Atlas.apk"><img src="assets/android.png" alt="Download for Android" width="195" /></a>
</p>

- **Downloads:** Grab `Atlas.ipa` (for sideloading via AltStore/SideStore) or `Atlas.apk` (direct install) from [GitHub Releases](https://github.com/Hoaxr/Atlas/releases) or the [iOS](https://github.com/Hoaxr/Atlas/actions/workflows/ios-ipa.yml) / [Android](https://github.com/Hoaxr/Atlas/actions/workflows/android-apk.yml) GitHub Actions builds.
- **Connecting:** Point the app to your Atlas server using either your HTTPS domain (e.g. `https://atlas.example.com`) or a local LAN URL (e.g. `http://192.168.1.50:9898`).
- **Update Checks:** The notification bell automatically alerts you when a newer iOS or Android build is available on GitHub.

---

## Technology Stack

- **Frontend:** React 19, Vite 8, Tailwind CSS 4, React Router 7, Framer Motion, Lucide React, Axios, Capacitor 9 (iOS & Android)
- **Backend:** Node.js 22, Express 5, WebSocket (`ws`), `node-cron`, `bcrypt`, `jsonwebtoken`, `helmet`
- **Database:** Built-in `node:sqlite` (SQLite in WAL mode)
- **Runtime Tools:** FFmpeg (included in the Docker image for media probing and subtitle synchronization)

---

## Support & Contributing

- **Bug Reports & Feature Requests:** Open an issue on [GitHub Issues](https://github.com/Hoaxr/Atlas/issues) with steps to reproduce, container logs, and your Atlas version.
- **Contributions:** Fork the repository, create a feature branch, run `npm run lint` and `npm test`, and submit a pull request.

---

## License

Licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE) for the full text.
