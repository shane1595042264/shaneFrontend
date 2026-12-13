const body = `# Spin Wheel API

The Spin Wheel element at /wheel: put options on a wheel, spin it, and let it pick one. Mounted at \`/api/wheels\`. The spin itself runs in the browser (a uniform pick from \`crypto.getRandomValues\`) and is never stored; this API only keeps saved wheels, so a list like "Weekly dinner" can be loaded and spun again.

## Auth and ownership

Every route, reads included, needs a session JWT or a PAT with scope \`entries:write\`; without it a PAT gets 403 \`Token missing required scope: entries:write\`. Wheels belong to whoever saved them: every query is filtered to the caller, and another user's id answers **404**, the same as an id that never existed. PAT writes share the rate-limit bucket \`wheels-write\` (60/min); browser sessions bypass it. See [Auth and Tokens](/docs/auth).

## Wheel

\`\`\`json
{
  "id": "6f1c2e0a-0b7d-4c1e-9a52-3d8e4f7a9b10",
  "name": "Weekly dinner",
  "entries": ["Mapo tofu", "Tacos", "Ramen", "Tacos"],
  "createdAt": "2026-12-13T18:00:00.000Z",
  "updatedAt": "2026-12-13T18:00:00.000Z"
}
\`\`\`

| Field | Notes |
|---|---|
| \`name\` | trimmed, 1..100 chars; unique per user ignoring case |
| \`entries\` | the slices in order, 1..100 of them, each trimmed to 1..200 chars. A blank entry is a 400. Repeats are kept: a repeated entry is a bigger slice |
| \`updatedAt\` | moves only when a save actually changes the name or the entries |

## Routes

| Method | Path | Body | Answer |
|---|---|---|---|
| GET | \`/api/wheels\` | | 200 \`{ templates: Wheel[] }\`, most recently saved first, at most 200, no paging |
| GET | \`/api/wheels/:id\` | | 200 Wheel, or 404 |
| POST | \`/api/wheels\` | \`{ name, entries }\` | 201 Wheel |
| PATCH | \`/api/wheels/:id\` | \`{ name?, entries? }\`, at least one | 200 Wheel, or 404. \`entries\` replaces the whole list |
| DELETE | \`/api/wheels/:id\` | | 204, or 404 |

A name the caller already uses, in any case, is **409** \`{ "error": "You already have a wheel with this name", "id": "<existing id>" }\`, both on create and on a rename. The id is there so a client can offer to overwrite that wheel with a \`PATCH\` instead.

\`\`\`bash
API=https://shanebackend-production.up.railway.app/api/wheels

# save a wheel
curl -X POST $API -H "Authorization: Bearer $PAT" -H "Content-Type: application/json" \\
  -d '{"name":"Weekly dinner","entries":["Mapo tofu","Tacos","Ramen"]}'

# replace its entries for next week
curl -X PATCH $API/<WHEEL_ID> -H "Authorization: Bearer $PAT" -H "Content-Type: application/json" \\
  -d '{"entries":["Pho","Dumplings","Curry"]}'
\`\`\`
`;
export default body;
