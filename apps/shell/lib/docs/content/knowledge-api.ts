const body = `# Knowledge API

Free-text note ingest with AI classification, plus structured entries, connections, and comments. Mounted at \`/api/knowledge\`. The vocabulary module (\`/api/vocabulary\`) writes the same underlying table with a narrower surface.

Only the site's owner can write here: a signed-in caller who is not the owner, and any PAT of theirs, gets 403 \`{error, code:"site_owner_required"}\`. That covers reciting and dancing too, since a pass shows on the public card. Comments stay open to every signed-in reader.

## Note ingest (the interesting endpoint)

\`POST /api/knowledge/notes\` with scope \`knowledge:write\`. Three accepted body shapes (strict: unknown keys are 400):

\`\`\`json
{"text": "today I learned gracias means thank you in Spanish"}
{"text": "...", "source": "Nibbler"}
{"notes": [{"text": "...", "source": {"book": "War and Peace", "location": "ch. 3"}}]}
\`\`\`

- \`text\` trimmed 1..5000. \`source\` is a string (becomes \`{app}\`) or an object with app/book/author/location/rawContext.
- Single: 201 \`{entries:[entry]}\`. Batch (1..50): 201 all-ok, **207** \`{entries, failures:[{index, text, error}]}\` on partial failure, **502** when every note failed or the LLM chain is exhausted (retryable).
- Caller-supplied source fields beat classifier-extracted ones. No cross-request dedup by design; within one batch, duplicate (word, language) pairs are silently dropped.
- Rate: 30/min single, 5/min batch (separate buckets), counted per account, browser sessions included. See [paid calls](/docs/auth#paid-calls).

Every other write here is rate limited per PAT as well (browser sessions bypass; 429 with \`Retry-After: 60\`): entry create, edit, delete and bulk-delete plus connection create and delete share one 30/min bucket, \`POST /entries/:id/enrich\` has its own 10/min bucket, which counts browser sessions too because each call runs the model, and comment create, edit and delete have their own 30/min bucket.

## Entries

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | /entries | public | \`?language=&label=&search=&category=&app=&location=&excludeLocation=&limit=1..500&offset=0..1000000\`; returns \`{entries, total, limit, offset}\` (offset pagination, unlike most modules) |
| GET | /entries/:id | public | \`{entry, connections, connectedEntries}\` |
| POST | /entries | knowledge:write | word + language required; 409 \`{error, existingEntry}\` on (word, language, category) duplicate, including when two creates of one card overlap (one 201, one 409); auto-enriches vocabulary entries via LLM unless \`autoEnrich:false\` (enrich failure never blocks) |
| PUT | /entries/:id | knowledge:write | only cards you created, plus legacy ownerless rows; partial update: send \`null\` to clear \`definition\`, \`pronunciation\`, \`partOfSpeech\` or \`exampleSentence\` (an empty or whitespace-only string is ignored like an omitted key); \`memorizationLocations\` replaces the whole list; \`addMemorizationLocations\` / \`removeMemorizationLocations\` change it in place (sending both shapes is a 400); either feeds the long-term-memorized derivation; **409 \`{error, existingEntry}\`** when the edit moves the card onto a (word, language, category) another card holds, the same rule as POST /entries (an edit that leaves all three alone never 409s, so same-key cards from /notes stay editable); an edit that changes nothing (the same values, or a location delta the card already reflects) is a 200 that keeps \`updatedAt\`, which dates the sitemap and orders \`/terms\` |
| DELETE | /entries/:id | knowledge:write | same ownership rule |
| POST | /entries/bulk-delete | knowledge:write | \`{ids: [1..100]}\`; always 200 with per-id \`{deleted, denied, notFound}\` |
| POST | /entries/:id/enrich | knowledge:write | re-run AI enrichment; 403 on an entry someone else created (same rule as PUT); writes only the fields enrichment returned, so blank fields keep their stored value; 502 on LLM exhaustion |

\`?location=\` matches cards whose \`memorizationLocations\` array contains that place, case-insensitively (max 120 chars, same bound as a single location on PUT). \`?excludeLocation=\` is the inverse with the same bounds: cards NOT yet memorized at that place, including cards with no locations at all, so a place nothing has been memorized at returns every card. \`GET /api/knowledge/locations\` (public) returns \`{locations: string[]}\`: every distinct location across all cards, deduped case-insensitively and sorted. That list is what the browse filter's dropdown is built from. Its siblings \`GET /labels\`, \`GET /languages\` and \`GET /categories\` return the same shape for their dimensions.

Categories are stored trimmed and lowercase. \`POST /entries\` and \`PUT /entries/:id\` lowercase the category they are sent, so \`Dance\` is saved as \`dance\` and is the same (word, language, category) key to the 409 check, and cards from \`POST /notes\` are filed in lowercase too. \`?category=\` matches in any casing, and \`GET /categories\` lists each category once, in lowercase.

To mark or unmark a place, send \`addMemorizationLocations\` or \`removeMemorizationLocations\` (each up to 50 names of up to 120 chars) rather than a full \`memorizationLocations\` list. The deltas are applied to the card as it is stored at that moment, under a row lock that practice mode also takes when it records a newly memorized place, so a place recorded after you read the card is kept. Removal is case-insensitive and adding a place the card already holds, in any casing, changes nothing. A full list overwrites whatever is stored, so only send it when you mean to replace the set.

## Cards from notes

Inline notes and Explain answers on journal entries, blog posts, knowledge cards and public courses also arrive here: each new note is classified into a card with the same pipeline as \`POST /notes\`, from the selected words and the note only, with \`source.app\` set to \`journal\`, \`blog\`, \`knowledge\` or \`course\` (since SHAN-653; a note on a private course never becomes a card). See [AI and Reader Notes API](/docs/ai-api).

## Terms

\`GET /api/knowledge/terms\` (public, SHAN-712) is the knowledge base as a glossary: every card that has a definition, newest first (max 5000), as \`{terms: [{id, word, match, definition, category, language, partOfSpeech, pronunciation}]}\`. The site uses it to underline, in journal entries, blog posts, course pages and lesson cards, the first mention of each word that has a card; clicking one shows the definition, a link to \`/knowledge?entry=<id>\`, and Explain here (Explain on that word in that sentence, saved as a note the same way, see [AI and Reader Notes API](/docs/ai-api)). A word the reader already has a note on keeps the note instead.

- \`match\`: the strings in a text that point at the card, longest first. A leading \`[tag]\` on the word is dropped, a short label before \`": "\` is used on its own, a one-token short form in parentheses is added (\`Data Subject Access Request (DSAR)\` matches both), and anything over 48 characters or five words is left out, as is a lone everyday English function word (\`your\`, \`through\`; a phrase that contains one still matches). A string two cards share goes to the newer card, compared without case. A card with no match left is not a term.
- \`definition\`: images dropped, links reduced to their text, whitespace collapsed, and cut on a word near 360 characters, with a trailing ellipsis when cut. A card whose definition is only images, only a placeholder (\`na\`, \`n/a\`, \`TBD\`, \`-\`), or only a bare link (with nothing else but the card's own word), is not a term. Fetch \`GET /entries/:id\` for the whole card.
- How the site matches (in the browser, so you can match the same way): case is decided per word: a word with a capital after its first letter (\`TLS\`, \`NgRx\`) keeps its case, any other word ignores it, so \`OOM Killer\` matches "OOM killer" but not "oom killer"; it must stand alone, with no letter, digit or underscore on either side, though an English \`'s\`, \`s\` or \`es\` may follow; Chinese, Japanese and Korean strings match anywhere; at one place the longest string wins. Code, links and headings are never matched.

## Recite

Recite your own cards from memory, one place at a time. All three routes need scope \`knowledge:write\` and work on the caller's cards: ones they created, plus legacy rows with no recorded creator (the same set \`PUT /entries/:id\` lets them write).

| Method | Path | Notes |
|---|---|---|
| POST | /recite/deck | \`{location: 1..120, categories?: string[] (max 50), search?: string (max 255), memorizedAt?: 1..120, includeMemorized?: boolean}\`, strict. Saves the place to your practice locations (\`GET /api/practice/locations\`; a new name creates it, an existing one in any casing reuses it). Returns \`{location: {id, name}, cards, total, matched, categories: [{category, total, remaining}]}\`: \`cards\` are your cards that match the filters and are not yet memorized at that place, in random order (max 500), and \`total\` is their count. The response's \`categories\` counts all your recitable cards per category, whatever the filters (\`remaining\`: not yet memorized at that place) |
| POST | /entries/:id/recite | \`{location, answer: 1..5000, attempt?: 1..50 (default 1)}\`, strict. Grades \`answer\` against the card's definition for meaning, not wording. Pass: 200 \`{correct: true, score, feedback, judge, memorizedAt, entry}\`, and \`location\` is added to the card's \`memorizationLocations\` under its saved name (a pass at a place the card already holds changes nothing on it, \`updatedAt\` included). Miss: 200 \`{correct: false, score, feedback, judge, hint, hintNumber, hintsTotal}\`, nothing written. 403 on someone else's card, 404 unknown, 422 for a dance card or a card with no definition, 503 when no grader is reachable |
| POST | /entries/:id/dance | \`{location: 1..120}\`, strict. Records that you danced a dance card from memory at that place. Nothing is graded, and the card needs no definition. 200 \`{memorizedAt, added, entry}\`: \`location\` is added to the card's \`memorizationLocations\` under its saved name, the same write as a pass. \`added\` is false when the card already held the place (any casing); nothing on the card changes then, \`updatedAt\` included. 403 on someone else's card, 404 unknown, 422 when the card is not a dance card, 400 for a blank location |

- Decks hold your own cards that have a definition, plus every dance card (with a video link, notes, or nothing at all).
- \`search\` matches the way \`GET /entries?search=\` does (a blank one is ignored), \`categories\` the way \`?category=\` does (any casing), and \`memorizedAt\` keeps only cards memorized at that place, case-insensitively, like \`?location=\`.
- Cards memorized at \`location\` are left out unless \`includeMemorized\` is true.
- \`matched\` counts your cards that match the filters at any place, so empty \`cards\` with \`matched\` above 0 means everything in the filter is already memorized at \`location\`.
- A card whose category is \`dance\` (trimmed, any casing) is danced, not typed: \`/recite\` refuses it with 422 and \`/dance\` records it. To undo a mark that \`added\` the place, send \`removeMemorizationLocations\` to \`PUT /entries/:id\`.
- \`judge\` says what decided: \`match\` (near-verbatim, no model call), \`ai\` (a small free model; Groq \`gpt-oss-20b\` first) or \`similarity\` (local embeddings, used only when every model provider is down).
- \`hint\` is \`{kind, label, text}\`; send the attempt number and attempt N gets hint N, gentlest first: \`example\` (or \`topics\` when the card has no example, or its example contains the answer), \`opening\` (the first few words, skipped for answers under four words), then \`shape\` (each word's first letter, the rest masked). Past the last hint, the last one repeats.
- Miss \`feedback\` never names what is missing. Feedback that would is replaced server-side; the hints are the only part of a miss that reveals the answer.
- Rate (PATs): 30/min deck, 60/min shared by attempts and dance marks.

Connections (synonym, antonym, related, translation, root): \`GET/POST /connections\`, \`DELETE /connections/:id\`, scope \`knowledge:write\`. POST returns 201 \`{connection}\`; 400 connecting an entry to itself, 404 unknown entry id, **403 unless you own both entries**, 409 if that typed edge already exists. DELETE returns \`{ok: true}\`; 404 unknown, 403 unless you own both endpoint entries. Entries with no recorded creator (legacy rows) count as yours for this check. Both modules enforce the same rule on the same table, so neither path can link or unlink someone else's entries.

Comments: same shape as journal comments (\`GET/POST /entries/:id/comments\`, \`PATCH/DELETE /comments/:id\`, scope \`comments:write\`, snake_case \`parent_comment_id\`, one reply level). The parent must be a top-level comment on the same entry, or the POST is a 400; deleting a comment keeps its replies as top-level comments. Saving a comment edit with the text it already has keeps its \`editedAt\`.

## Vocabulary module differences

Full route table: [Vocabulary API](/docs/vocabulary-api). The differences that bite most often:

- \`GET /api/vocabulary/words\` search matches the word column only; list key is \`{words}\` not \`{entries}\`. Both modules match \`search\` literally -- do not escape \`%\` or \`_\` yourself, see [Text search](/docs/conventions#text-search).
- Duplicate check is (word, language) with no category dimension.
- All writes use scope \`knowledge:write\` (there is no vocabulary:write), bucket \`vocabulary-writes\` 30/min, enrich 10/min.
`;
export default body;
