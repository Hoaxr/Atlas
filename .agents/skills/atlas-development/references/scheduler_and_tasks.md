# Atlas Scheduler & Background Tasks Reference

## Overview
Atlas uses a centralized cron and task registry (`server/utils/cronRegistry.js` and `server/services/taskRegistry.js`) for scheduled jobs.

## Tasks & Schedules (16 Registered Tasks)

### Frequent & Search / Sync
- `media_mover` (`*/5 * * * *`, every 5m): Imports completed downloads, hardlinks/moves files, and triggers subtitle search.
- `book_search_cycle` (`15 * * * *`, hourly at `:15`): Searches for missing monitored eBooks and audiobooks.
- `music_search_cycle` (`25 * * * *`, hourly at `:25`): Searches for missing monitored music albums.
- `search_cycle` (`40 * * * *`, hourly at `:40`): Missing/monitored movies and episodes search and queueing.
- `simkl_watched_sync` (`5 */6 * * *`, every 6h at `:05`): Bi-directional watch state sync with Simkl.
- `subtitle_downloader` (`50 */6 * * *`, every 6h at `:50`): Searches and downloads missing subtitles.
- `music_library_scan` (`20 */12 * * *`, every 12h at `:20`): Scans music root directories for new/removed audio tracks.
- `book_library_scan` (`35 */12 * * *`, every 12h at `:35`): Scans book root directories for new/removed eBooks and audiobooks.
- `ai_translator` (`55 */12 * * *`, every 12h at `:55`): Translates English subtitles into target languages.

### Nightly Maintenance (Staggered 03:00–06:30)
- `refresh_metadata` (`0 3 * * *`): Trickle-refreshes 50 oldest movies and 20 oldest shows, then warms missing poster images.
- `music_metadata_refresh` (`30 3 * * *`): Refreshes stale artist/album metadata from MusicBrainz and checks for newly released monitored albums.
- `library_disk_audit` (`45 3 * * *`): Removes missing library records deleted from disk and detects untracked video files.
- `database_backup` (`0 4 * * *`): Prunes expired rows (`retentionService.pruneOldRows`) and writes an atomic SQLite backup.
- `subtitle_sync_and_repair` (`15 4 * * *`): Verifies subtitle timing synchronization and auto-repairs drift/offsets/forced flags.
- `auto_delete_watched` (`15 5 * * *`): Deletes watched media past configured retention days.
- `media_health_check` (`30 6 * * *`): Scans library video files with `ffprobe` for corruption and queues replacements.

## Priority & Backoff Algorithms (`schedulerLogic.js`)
- **Score**:
  - Recent releases (<= 3 days): +100 priority boost.
  - Recent releases (<= 7 days): +50 priority boost.
  - Exponential penalty: `- (retry_count * 2)`.
- **Backoff**:
  - `nextSearch = now + (baseHours * Math.pow(backoffMultiplier, retry_count))`.
  - Expiration: Once `retry_count >= maxRetries`, items are flagged `EXPIRED` unless upgrade is needed.
