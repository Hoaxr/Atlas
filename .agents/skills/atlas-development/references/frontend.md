# Atlas Frontend Architecture & API Reference

## Technology Stack
- **Framework**: React 18+ with Vite.
- **Routing**: React Router (`react-router-dom`).
- **Styling**: TailwindCSS & Vanilla CSS utility modules.
- **Icons**: Lucide React (`lucide-react`).
- **State & Realtime**: Context providers with Server-Sent Events (`/api/events`) connection.

## API Conventions
- Base path: `/api/`
- Authentication: Session-based or JWT token via headers (`Authorization: Bearer ...`).
- Secret Masking: Settings routes mask sensitive fields (API keys, passwords) with `********` for non-admin viewers.
- Response Structure: Standard JSON payloads `{ success: true, data: ... }` or array lists.

## Key Views (`client/src/pages/`)
- `dashboard/Dashboard.jsx` / `MovieDetails.jsx` / `ShowDetails.jsx`: Library grid/table views, detail pages, manual search, quality upgrades, and `DeleteMediaModal.jsx`.
- `Music.jsx` / `ArtistDetails.jsx` / `AlbumDetails.jsx`: Music library (persisted Albums/Artists/Tracks tabs), missing album views, and audio player integration.
- `Books.jsx` / `BookDetails.jsx` / `BookAuthorDetails.jsx`: eBook & audiobook library, built-in EPUB reader, and audiobook player.
- `Tracker.jsx` / `Statistics.jsx` / `SystemTasks.jsx`: Watch history/continue watching, collection stats (Movies/TV/Music/Books), and scheduled task manager.
- `Downloads.jsx`: Active queue from download clients, pause/resume/delete actions.
- `Settings.jsx` (`settings/NamingTab.jsx`, etc.): Indexers (Prowlarr), Download Clients, Media Naming templates + bulk file rename, quality profiles, library paths.
