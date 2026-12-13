const body = `# Humor API

The Humor element at /humor: a private joke bank of clips that made its owner laugh, kept as material for video edits. Mounted at \`/api/humor\`. Each entry is one clip link (YouTube, Instagram, Bilibili, TikTok, X, or any other site) plus what a watcher agent learned from it. A person pastes links on the page; agents download and watch each clip, then write the results back. Research agents can also add memes that are trending now. Entries stay until they are deleted. Instead of pasting a list of clips one by one, the owner can also register the list itself, a [playlist](#playlists), and an agent pulls every clip in it into the bank.

## Auth and ownership

Every route, reads included, needs a session JWT or a PAT with scope \`humor:write\`; without it a PAT gets 403 \`Token missing required scope: humor:write\`. Entries and playlists belong to whoever created them: every query is filtered to the caller, and another user's id answers **404**, the same as an id that never existed. PAT writes, playlist writes included, share the rate-limit bucket \`humor-write\` (60/min); browser sessions bypass it. See [Auth and Tokens](/docs/auth).

## Entry

\`\`\`json
{
  "id": "6f1c2e0a-0b7d-4c1e-9a52-3d8e4f7a9b10",
  "url": "https://youtube.com/shorts/abc123",
  "platform": "youtube",
  "source": "bank",
  "title": null,
  "note": "the pause before he answers",
  "status": "pending",
  "summary": null,
  "tags": [],
  "analysis": null,
  "trendMonth": null,
  "watchedAt": null,
  "createdAt": "2026-12-09T18:00:00.000Z",
  "updatedAt": "2026-12-09T18:00:00.000Z"
}
\`\`\`

| Field | Notes |
|---|---|
| \`platform\` | derived by the server from the host (lowercased, \`www.\` stripped), never sent: \`youtube.com\`, \`m.youtube.com\`, \`music.youtube.com\`, \`youtu.be\` are \`youtube\`; \`instagram.com\`, \`m.instagram.com\` are \`instagram\`; \`bilibili.com\`, \`m.bilibili.com\`, \`b23.tv\` are \`bilibili\`; \`tiktok.com\`, \`m.tiktok.com\`, \`vm.tiktok.com\`, \`vt.tiktok.com\` are \`tiktok\`; \`x.com\`, \`twitter.com\`, \`mobile.twitter.com\`, \`mobile.x.com\` are \`x\`; anything else (\`space.bilibili.com\`, \`youtube-nocookie.com\`) is \`other\` |
| \`source\` | \`bank\` (saved by the owner, the default) or \`research\` (found by an agent as a current meme) |
| \`status\` | \`pending\` until watched, then \`watched\` or \`failed\` |
| \`title\` | up to 300 chars; null until someone names the clip |
| \`note\` | the owner's "why it's funny", up to 2000 chars, trimmed; blank is stored as null |
| \`summary\` | what happens in the clip, up to 4000 chars |
| \`tags\` | up to 30, each trimmed to 1..40 chars, deduped case-insensitively |
| \`analysis\` | any JSON object up to 64 KB serialized (larger is a 400), or null |
| \`trendMonth\` | \`YYYY-MM\`, the month a researched meme was trending |
| \`watchedAt\` | ISO time of the watch, or null |

### Analysis keys the page shows

\`analysis\` is free-form and stored as sent, but the /humor page renders only these keys, in this order, as plain text: \`whyFunny\`, \`mechanic\`, \`format\`, \`sound\`, \`editUse\` (each a string or a list of strings) and \`clipWindows\`, a list of \`{start, end, label}\` where \`start\` and \`end\` are seconds or \`m:ss\` strings. Other keys are kept and returned but not displayed.

## URL normalization and duplicates

\`url\` must be http or https and at most 2048 chars, both as sent and as stored. The server stores one canonical spelling of each clip, so the same clip pasted from any share sheet, or collected from an Instagram saved-collection page, is one entry: posting a URL whose canonical form you already have is a **409** \`{error, id}\`, where \`id\` is the existing entry. \`url\` cannot be edited afterwards; a different link is a different entry.

Every link is trimmed, its host lowercased with one leading \`www.\` stripped, and its credentials and \`#fragment\` dropped. \`|\` and \`^\` in the path are always stored percent-encoded (\`%7C\`, \`%5E\`), because browsers and servers disagree on them. A link on one of the platform hosts above is then rewritten to \`https\` with no port, keeping only what picks the clip:

| Platform | Link | Stored as |
|---|---|---|
| YouTube | \`youtu.be/<id>\`, \`/watch?v=<id>\`, \`/live/<id>\`, \`/embed/<id>\` | \`https://youtube.com/watch?v=<id>\` |
| YouTube | \`/shorts/<id>\` | \`https://youtube.com/shorts/<id>\` |
| YouTube | any other path (channel, \`@handle\`, playlist, \`/embed/videoseries\`) | \`https://youtube.com\` + the path without trailing slashes, \`list\` only |
| Instagram | \`/reel/<c>\`, \`/reels/<c>\`, \`/tv/<c>\`, optionally after a username (\`/<user>/reel/<c>\`; \`share\`, \`stories\` and \`explore\` are not usernames) | \`https://instagram.com/reel/<c>/\` |
| Instagram | \`/p/<c>\`, optionally after a username | \`https://instagram.com/p/<c>/\` |
| Instagram | any other path (\`/share/reel/<token>/\` share links) | \`https://instagram.com\` + the path, no query |
| TikTok | \`/@<user>/video/<id>\`, \`/@<user>/photo/<id>\` on any TikTok host | \`https://tiktok.com/@<user>/video/<id>\` (a photo stays \`photo\`), no query |
| TikTok | \`vm.tiktok.com/<code>\`, \`vt.tiktok.com/<code>\` | \`https://vm.tiktok.com/<code>/\` or \`https://vt.tiktok.com/<code>/\`, no query |
| TikTok | any other path on any TikTok host (\`m.tiktok.com/v/<id>.html\`) | \`https://tiktok.com\` + the path, no query |
| X | \`/<user>/status/<id>\`, anything after the id (\`/photo/1\`, \`/video/1\`) cut | \`https://x.com/<user>/status/<id>\`, no query |
| X | any other path | \`https://x.com\` + the path without trailing slashes, no query |
| Bilibili | \`/video/<BV… or av…>\` | \`https://bilibili.com/video/<id>\`, \`p\` then \`t\` only |
| Bilibili | \`b23.tv/<code>\` | \`https://b23.tv/<code>\`, no query |
| Bilibili | any other path | \`https://bilibili.com\` + the path (\`b23.tv\` keeps its host), tracking parameters dropped |

On YouTube only \`v\`, \`list\` and \`t\` survive, in that order; \`start\` is renamed \`t\`, and \`t\` wins if both are sent. YouTube ids and Instagram shortcodes must be letters, digits, \`_\` or \`-\`. Parameter names are matched exactly, a repeated parameter counts by its first non-empty value, and kept values are copied as written.

A link on any other host keeps its scheme, host, port and path, and loses only the tracking parameters \`igsh\`, \`igshid\`, \`si\`, \`feature\`, \`spm_id_from\`, \`share_source\`, \`share_medium\`, \`vd_source\`, \`is_from_webapp\`, \`sender_device\`, \`fbclid\`, \`gclid\` and every \`utm_*\` (names compared case-insensitively). The parameters it keeps stay in their order and spelling, and an emptied \`?\` is dropped. A platform link shaped like a clip but with no usable id (\`youtu.be/\`, \`/watch\` without \`v\`, a short link with no code) is that platform's "any other path": \`https://youtu.be/\` is stored as \`https://youtube.com\`, \`https://vm.tiktok.com/?_r=1\` as \`https://tiktok.com/\`.

| Pasted | Stored |
|---|---|
| \`https://www.instagram.com/someone/reel/DWKKwwiD0Rr/\` | \`https://instagram.com/reel/DWKKwwiD0Rr/\` |
| \`https://instagram.com/reels/DWKKwwiD0Rr?igsh=abc\` | \`https://instagram.com/reel/DWKKwwiD0Rr/\` |
| \`https://youtu.be/dQw4w9WgXcQ?si=x&t=30\` | \`https://youtube.com/watch?v=dQw4w9WgXcQ&t=30\` |
| \`https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ&pp=ygU\` | \`https://youtube.com/watch?v=dQw4w9WgXcQ\` |
| \`https://www.youtube.com/shorts/abc123?feature=share\` | \`https://youtube.com/shorts/abc123\` |
| \`https://mobile.twitter.com/someone/status/123/photo/1?s=20\` | \`https://x.com/someone/status/123\` |
| \`https://www.tiktok.com/@kid/video/7300000000000000000?_r=1&_t=8abc\` | \`https://tiktok.com/@kid/video/7300000000000000000\` |
| \`https://m.bilibili.com/video/BV1xx411c7mD/?p=2&share_source=copy_web&bbid=Z\` | \`https://bilibili.com/video/BV1xx411c7mD?p=2\` |
| \`https://b23.tv/AbCdEf?share_medium=android\` | \`https://b23.tv/AbCdEf\` |
| \`http://example.com/a/?utm_source=x&id=3#top\` | \`http://example.com/a/?id=3\` |

Storing a stored url again gives the same url and the same platform, unless the host started with \`www.\` twice: only one is stripped each time. An entry's \`platform\` is always the one of its stored url. The /humor page runs the same rules as you type, to show the platform and say when a link is already in the bank; the server's answer is the one that counts.

## Endpoints

| Method | Path | Body or query | Notes |
|---|---|---|---|
| GET | /api/humor | \`source\`, \`status\`, \`q\`, \`limit\`, \`cursor\` | \`{entries, nextCursor}\`, newest first. \`q\` matches title, note, summary, url or any tag, case-insensitively. \`limit\` is 1..200, default 100 |
| GET | /api/humor/:id | none | the entry, or 404 |
| POST | /api/humor | \`{url, note?, title?, source?, trendMonth?}\` | 201 with the entry, status \`pending\`. 409 \`{error, id}\` on a duplicate |
| PATCH | /api/humor/:id | any of \`note\`, \`title\`, \`source\`, \`trendMonth\`, \`status\`, \`summary\`, \`tags\`, \`analysis\`, \`watchedAt\` | 200 with the entry. At least one field, else 400. Setting \`status\` to \`watched\` without \`watchedAt\` stamps \`watchedAt\` with the current time |
| DELETE | /api/humor/:id | none | 204, a hard delete |

The four playlist routes under \`/api/humor/playlists\` are listed under [Playlists](#playlists). \`playlists\` is never read as an entry id.

Treat \`cursor\` as opaque, as everywhere else (see [Pagination](/docs/conventions#pagination)): pass back the \`nextCursor\` the previous page gave you, with the same filters, and stop when it is \`null\`.

## Watching clips (agents)

1. \`GET /api/humor?status=pending\` for the queue.
2. Download and watch each clip.
3. On success, \`PATCH\` it with \`{"status":"watched","title":...,"summary":...,"tags":[...],"analysis":{...}}\`.
4. If it cannot be watched (removed, private, region-locked), \`PATCH\` \`{"status":"failed","summary":"<why>"}\`. The page shows that summary as why it failed, and its Queue again button sets the entry back to \`pending\` and clears the summary.

Research agents add trending memes with \`source\` set to \`research\` and a \`trendMonth\`; they go through the same queue.

\`\`\`bash
API=https://shanebackend-production.up.railway.app/api/humor

# add a clip (stored as https://instagram.com/reel/ABC123/)
curl -X POST $API -H "Authorization: Bearer $PAT" -H "Content-Type: application/json" \\
  -d '{"url":"https://www.instagram.com/reel/ABC123/?igsh=xyz","note":"the dog side-eye"}'

# record a watch
curl -X PATCH $API/<ENTRY_ID> -H "Authorization: Bearer $PAT" -H "Content-Type: application/json" \\
  -d '{"status":"watched","summary":"Dog hears its name, refuses to look up.","tags":["animals","deadpan"],"analysis":{"whyFunny":"Withheld reaction","clipWindows":[{"start":3,"end":7,"label":"the side-eye"}]}}'
\`\`\`

## Playlists

A playlist is a link to a list of clips: an Instagram saved collection, a YouTube playlist, a TikTok collection, a Bilibili favorites list, or a list on any other site. The owner adds it once on the /humor page; a local agent visits every playlist, collects each clip in it and adds the new ones to the bank through \`POST /api/humor\`. The site only stores the playlists and the agent's report of its last sync. It never fetches a playlist itself, so a private list (an Instagram saved collection is visible only to its owner) works as long as the agent's browser is signed in. Deleting a playlist never deletes the entries it brought in.

\`\`\`json
{
  "id": "0b8e6a52-6d1f-4f43-9a0e-2c5b7e9d1a34",
  "url": "https://instagram.com/someone/saved/funny/18000000000000000",
  "platform": "instagram",
  "title": "Funny",
  "note": null,
  "lastSyncedAt": "2026-12-13T18:00:00.000Z",
  "lastSyncStatus": "ok",
  "lastSyncError": null,
  "itemCount": 42,
  "createdAt": "2026-12-12T09:00:00.000Z",
  "updatedAt": "2026-12-13T18:00:00.000Z"
}
\`\`\`

| Field | Notes |
|---|---|
| \`url\` | http or https, at most 2048 chars as sent and as stored, stored canonical by the same rules as an entry's (see [URL normalization and duplicates](#url-normalization-and-duplicates)) and then without trailing slashes on its path (below). Not editable; a different link is a different playlist |
| \`platform\` | derived by the server from the stored url with the same host table as an entry, never sent |
| \`title\` | the name the page shows, up to 300 chars, trimmed; blank is stored as null and the page shows the url instead |
| \`note\` | up to 2000 chars, trimmed; blank is stored as null |
| \`lastSyncedAt\` | ISO time of the agent's last sync attempt, whichever way it went; null until the first |
| \`lastSyncStatus\` | \`ok\` or \`failed\`; null until the first sync |
| \`lastSyncError\` | why the last sync failed, up to 1000 chars, trimmed; null otherwise |
| \`itemCount\` | how many clips the agent found in the playlist on its last successful sync, an integer of 0 or more; null until then |

A playlist page is usually its platform's "any other path", so normalization keeps the part that names the list and drops share tracking. A playlist's url then also loses every trailing \`/\` of its path, never of its query, so the same list pasted with and without one, such as an Instagram saved collection, is one playlist and the second paste is a 409:

| Pasted | Stored | \`platform\` |
|---|---|---|
| \`https://www.youtube.com/playlist?list=PL123abc&si=xyz\` | \`https://youtube.com/playlist?list=PL123abc\` | \`youtube\` |
| \`https://www.instagram.com/someone/saved/funny/18000000000000000/?igsh=abc\` | \`https://instagram.com/someone/saved/funny/18000000000000000\` | \`instagram\` |
| \`https://www.tiktok.com/@someone/collection/funny-7300000000000000000?is_from_webapp=1\` | \`https://tiktok.com/@someone/collection/funny-7300000000000000000\` | \`tiktok\` |
| \`https://space.bilibili.com/123456789/favlist?fid=123456&spm_id_from=333.1007.0.0\` | \`https://space.bilibili.com/123456789/favlist?fid=123456\` | \`other\` |
| \`https://space.bilibili.com/123456789/favlist/?fid=123456\` | \`https://space.bilibili.com/123456789/favlist?fid=123456\` | \`other\` |

| Method | Path | Body or query | Notes |
|---|---|---|---|
| GET | /api/humor/playlists | none | \`{playlists}\`, newest first, at most 200; no paging |
| POST | /api/humor/playlists | \`{url, title?, note?}\` | 201 with the playlist, every \`lastSync*\` field and \`itemCount\` null. 409 \`{error, id}\` when its canonical url is already one of your playlists, where \`id\` is the existing playlist |
| PATCH | /api/humor/playlists/:id | any of \`title\`, \`note\`, \`lastSyncedAt\`, \`lastSyncStatus\`, \`lastSyncError\`, \`itemCount\` | 200 with the playlist. At least one field, else 400; \`url\` or any other key is a 400. \`updatedAt\` moves only when a sent value differs from the stored one |
| DELETE | /api/humor/playlists/:id | none | 204, a hard delete of the playlist only; its clips stay in the bank |

A missing id, or another user's, is a 404 on PATCH and DELETE.

### Syncing playlists (agents)

1. \`GET /api/humor/playlists\` for the list.
2. Open each playlist's \`url\` and collect the link of every clip in it.
3. \`POST /api/humor\` each link as \`{"url": ...}\`. A 409 means the clip is already in the bank, under any of its spellings: skip it. A new clip is \`pending\` and goes through the same watch queue as a pasted one. Every write, a 409 included, counts against the token's 60-a-minute \`humor-write\` budget, which playlist writes share. So read the bank first (\`GET /api/humor\`, every page) and POST only links it does not hold yet, and on a 429 wait the \`Retry-After\` seconds and retry the same link rather than skipping it or failing the sync.
4. Report how it went: on success \`PATCH /api/humor/playlists/:id\` with \`{"lastSyncedAt":"<now>","lastSyncStatus":"ok","lastSyncError":null,"itemCount":<clips found>}\`; if the playlist could not be read (signed out, removed, private), with \`{"lastSyncedAt":"<now>","lastSyncStatus":"failed","lastSyncError":"<why>"}\` and no \`itemCount\`, so the last good count stays. The /humor page shows each playlist as "Not synced yet", as "Synced" with the time and the clip count, or as "Sync failed" with \`lastSyncError\`.

\`\`\`bash
API=https://shanebackend-production.up.railway.app/api/humor

# register a playlist (stored as https://youtube.com/playlist?list=PL123abc)
curl -X POST $API/playlists -H "Authorization: Bearer $PAT" -H "Content-Type: application/json" \\
  -d '{"url":"https://www.youtube.com/playlist?list=PL123abc&si=xyz","title":"Saved funnies"}'

# report a sync
curl -X PATCH $API/playlists/<PLAYLIST_ID> -H "Authorization: Bearer $PAT" -H "Content-Type: application/json" \\
  -d '{"lastSyncedAt":"2026-12-13T18:00:00.000Z","lastSyncStatus":"ok","lastSyncError":null,"itemCount":42}'
\`\`\`
`;
export default body;
