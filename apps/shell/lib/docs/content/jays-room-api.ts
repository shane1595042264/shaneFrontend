const body = `# Jay's room API

A private page for the site's owner, at /jays-room. The site keeps one HTML document and shows it to the owner. Mounted at \`/api/jays-room\`. Wire fields are camelCase, and every answer is \`Cache-Control: no-store\`.

| Method | Path | Auth | Body | 200 |
|---|---|---|---|---|
| GET | /check | owner; trips:write (PATs) | none | \`{page: {size, sha256, updatedAt}}\` |
| PUT | / | owner; trips:write (PATs) | JSON \`{html, sha256?}\` OR multipart \`file\` + \`sha256?\` | \`{page: {size, sha256, updatedAt}}\` |
| GET | / | owner, browser session only | none | \`{page: {html, size, sha256, updatedAt}}\` |

- \`size\` and \`sha256\` are of the stored text as UTF-8 bytes, \`sha256\` in lowercase hex. \`page\` is \`null\` while nothing is stored.
- PUT puts the document in or replaces it. There is only ever one, and no earlier version is kept. A write that is refused or fails leaves the stored document as it was.
- Send \`sha256\` with a PUT to be sure nothing changed on the way: when the text that would be stored has another hash, the answer is 409 \`{error, code:"sha256_mismatch", size, sha256}\` with the size and hash of what arrived, and nothing is stored. A file that is not valid UTF-8 always ends there.
- To check an upload later without reading it, compare \`GET /check\` with the hash of your own file.

Errors:

- 401: signed out, or a token that does not resolve.
- 403 \`{error, code:"site_owner_required"}\`: any account but the owner's, on all three routes, whatever its token holds.
- 403 \`Token missing required scope: trips:write\`: a PAT of the owner's without the scope, on the check and the write.
- 403 \`Reading this page requires a browser session, not a PAT\`: any PAT on \`GET /\`.
- 400: no document in the body, one that is empty or only whitespace, one with a NUL byte, or a \`sha256\` that is not 64 hex characters.
- 413: a document over 1 MB (1,048,576 bytes).

Over the [MCP server](/docs/mcp) a request is at most 1,000,000 bytes, JSON escapes included.

The page shows the document in a sandboxed frame that runs its inline script and nothing more: no same origin, no pop-ups, forms, modals or downloads. Styles may come from fonts.googleapis.com, fonts from fonts.gstatic.com and pictures from \`data:\` addresses; every other request is blocked. Scripts may write to the clipboard after a tap.
`;
export default body;
