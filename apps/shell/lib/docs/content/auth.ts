const body = `# Auth and Tokens

One bearer header, two credential kinds. The backend branches on the \`pat_\` prefix.

## Credential kinds

- **Session JWT**: minted by Google OAuth in the browser (sign in at shanejli.com). Full power: bypasses all scope checks, and every rate limit except those on [paid calls](#paid-calls).
- **Personal access token (PAT)**: \`pat_\` + 32 random bytes base64url. Scoped and rate limited. This is what agents should use.

Send either as \`Authorization: Bearer <token>\`.

## Minting a PAT

Easiest: sign in and mint at \`https://shanejli.com/settings/tokens\`.

Programmatic (requires a session JWT; a PAT can never mint another PAT, by design):

\`\`\`bash
curl -X POST https://shanebackend-production.up.railway.app/api/auth/tokens \\
  -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" \\
  -d '{"name":"my-agent","scopes":["entries:write","comments:write"]}'
# 201 {"id":"<uuid>","token":"pat_..."}   raw token shown exactly once
\`\`\`

- List: \`GET /api/auth/tokens\`, newest first. Revoke: \`DELETE /api/auth/tokens/:id\` (204). Both need a session JWT, with one exception: a PAT may revoke itself (its own id). Any other PAT call gets 403.
- Revoking a token that is already revoked is a no-op 204: \`revokedAt\` keeps the time of the first revoke.
- PATs never expire; revocation is the only kill switch.
- Who am I: \`GET /api/auth/me\` returns your user object for either credential kind.

## Scopes

\`entries:write\`, \`suggestions:write\`, \`comments:write\`, \`reactions:write\`, \`knowledge:write\`, \`trips:write\`, \`practice:write\`, \`humor:write\`

A PAT without the required scope gets 403 \`Token missing required scope: <scope>\`. A route shared by several features accepts any one of their scopes and says so: journal image uploads take \`entries:write\`, \`suggestions:write\`, \`comments:write\` or \`knowledge:write\` and answer 403 \`Token missing required scope: one of entries:write, suggestions:write, comments:write, knowledge:write\` otherwise. Some routes need only authentication, no scope.

## Rate limits (PATs only, rolling 60s, 429 + Retry-After)

| Bucket | Limit/min | Covers |
|---|---|---|
| journal-entries-write | 30 | entry create, append, revert, trash |
| journal-suggestions-write | 30 | suggest, approve, reject, withdraw |
| journal-comments-write | 30 | journal comments |
| journal-reactions-write | 60 | journal reactions |
| courses-write | 60 | all courses writes |
| scoreboard-write | 60 | all scoreboard writes |
| tea-entries-write | 30 | tea writes |
| skincare-write | 60 | skincare writes |
| wheels-write | 60 | spin wheel writes |
| humor-write | 60 | humor writes |
| knowledge-entries-write | 30 | knowledge entry create, edit, delete, bulk-delete; connection create, delete |
| knowledge-comments-write | 30 | knowledge comments |
| vocabulary-writes | 30 | vocabulary writes |
| practice-* | 30 (sync and vocab reviews 120) | practice writes |

### Paid calls

Routes that run a language model, Plaid or a photo search are limited per account, not per token: all of an account's tokens and browser sessions share one count. 429 with \`Retry-After\` when the minute or the day is used up.

| Bucket | Per minute / per day | Covers |
|---|---|---|
| knowledge-notes-single / -batch | 30 / 500, 5 / 50 | note ingest |
| card-create-ai | 30 / 500 | knowledge entry create, vocabulary word create |
| knowledge-enrich, vocabulary-enrich | 10 / 200 each | enrich |
| knowledge-recite-attempts | 60 / 1000 | recite and dance |
| notes-to-cards | 30 / 500 | reader notes and journal comments |
| courses-classify | 10 / 50 | course create and reclassify |
| courses-lessons | 60 / 500 | saving a course's lessons |
| courses-review | 5 / 30 | submitting a course for review |
| courses-recite | 60 / 500 | recite steps |
| courses-exam | 10 / 30 | exams and the recall check |
| trip-consolidate | 5 / 30 | trip group consolidate |
| trip-photo-search | 30 / 300 | trip group itinerary save, approve, photo fill |
| rng-capitalist-evaluate / -plaid | 10 / 50, 10 / 200 | rng evaluate / budget |

On top of that, every account except the site owner's shares one daily allowance, reset at 00:00 UTC. It is counted in calls to the paid services rather than requests, and for the two model services in tokens as well, whichever runs out first: Groq 100 calls or 100,000 tokens, Gemini 8 calls or 80,000 tokens, plus 20 photo searches and 2 bank reads. Each call is charged the most it could use, so long ones can spend Groq's tokens in about 20 calls.

Once it is used up, until the next day:

- Trip consolidate, course reclassify and the \`/api/rng\` routes that need a paid call answer 429. A refused reclassify leaves the course as it was.
- Creating a course from a URL still works, with plain details (category \`other\`, difficulty \`intermediate\`, no description or tags) for anything you did not send.
- Recite and exam answers are still graded, by similarity instead of a model.
- Saving or approving a trip itinerary still works, without new photos. \`unsplash-fill\` answers 502 when it could add none.

## Storage

Everything accounts other than the site owner's store, in every module, shares 200 MB, and one account can hold at most 100 MB of it. Past either, any \`POST\`, \`PUT\` or \`PATCH\` that could store something answers 507; reading and deleting keep working, and deleting gives the space back. A write needs about 0.5 MB more room than its body. For those accounts a request body is at most 1 MB, or 6 MB for a file upload (413).

RNG Capitalist bank linking (\`POST /api/rng/plaid/link-token\` and \`/plaid/exchange\`) is for the site's owner only, from a browser: anyone else gets 403 with \`code: "site_owner_required"\`, and any PAT gets 403 \`Bank linking requires a browser session, not a PAT\`. The rest of \`/api/rng\` (evaluate, budget, history, bans) takes \`entries:write\`, like tea entries and skincare, since \`/budget\` returns the live bank balance; without it they answer 403 \`Token missing required scope: entries:write\`.

The loans ledger (\`/api/loans\`, Who Owes Me) is browser-session only, reads included: any PAT gets 403 \`Loans requires a browser session, not a PAT\`.

Tea entries (\`/api/tea-entries\`) take \`entries:write\` for reads as well as writes. Without it the list answers 403 \`Token missing required scope: entries:write\`, and \`GET /api/tea-entries/:id\` treats the PAT like anyone else: 401 \`PIN required\` until it sends the right \`X-Tea-Pin\`, and the entry's PIN is never in the response.

Skincare (\`/api/skincare\`) is the same: \`GET /api/skincare\` and \`GET /api/skincare/search\` need \`entries:write\`, like every skincare write, and answer 403 \`Token missing required scope: entries:write\` without it.

Saved spin wheels (\`/api/wheels\`) follow skincare: every route, reads included, needs \`entries:write\`. See [Spin Wheel API](/docs/wheels-api).

The Humor joke bank (\`/api/humor\`) has a scope of its own, \`humor:write\`, and it covers reads too: \`GET /api/humor\`, \`GET /api/humor/:id\` and \`GET /api/humor/playlists\` answer 403 \`Token missing required scope: humor:write\` without it, like every humor write. See [Humor API](/docs/humor-api).

Journal image uploads have a separate 100 per rolling 24h per-user quota (applies to JWTs too) with an honest \`Retry-After\`.

## Blitz sync sessions (browser only)

\`POST /api/blitz/sync-session\` with a browser JWT returns \`{ baseUrl, accessToken, encryptKey, email, expiresAt }\`: the SuperSync server URL, a 365-day SuperSync token, and the caller's encryption password (created on first call, identical on every device). PATs get 403. The Blitz app calls it through the popup at \`/blitz/connect\`; agents have no reason to call it.

Blitz is retired: it is no longer an element on this site. The endpoint stays up only so existing Blitz installs keep syncing until the sync server is shut down, and it will be removed then.

## Admin-gated surfaces

A few routes are JWT-plus-admin-email only (practice settings PATCH, activity ingest). PATs always get 403 there; agents should skip them.
`;
export default body;
