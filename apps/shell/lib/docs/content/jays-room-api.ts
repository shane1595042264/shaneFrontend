const body = `# Jay's room API

A private page for the site's owner, at /jays-room. The site keeps one HTML document and shows it to the owner. Wire fields are camelCase, and every answer is \`Cache-Control: no-store\`.

| Method | Path | Auth | Body | 200 |
|---|---|---|---|---|
| GET | /api/jays-room/check | owner; trips:write (PATs) | none | \`{page: {size, sha256, updatedAt}}\` |
| PUT | /api/jays-room | owner; trips:write (PATs) | JSON \`{html, sha256?}\` OR multipart \`file\` + \`sha256?\` | \`{page: {size, sha256, updatedAt}}\` |
| PATCH | /api/jays-room | owner; trips:write (PATs) | JSON \`{base, proof, edits: [{old, new}], sha256}\` | \`{page: {size, sha256, updatedAt}}\` |
| GET | /api/jays-room | owner, browser session only | none | \`{page: {html, size, sha256, updatedAt}}\` |

- \`size\` and \`sha256\` are of the stored text as UTF-8 bytes, \`sha256\` in lowercase hex. \`page\` is \`null\` while nothing is stored.
- PUT puts the document in or replaces it. There is only ever one, and no earlier version is kept. A write that is refused or fails leaves the stored document as it was.
- Send \`sha256\` with a PUT to be sure nothing changed on the way: when the text that would be stored has another hash, the answer is 409 \`{error, code:"sha256_mismatch", size, sha256}\` with the size and hash of what arrived, and nothing is stored. A file that is not valid UTF-8 always ends there.
- To check an upload later without reading it, compare \`GET /api/jays-room/check\` with the hash of your own file.

Changing pieces of it:

PATCH replaces exact pieces of text, so a small change does not need the whole document sent. You need your own copy of the stored document to call it.

- \`base\`: the sha256 of the stored document.
- \`proof\`: the sha256 of the text \`jays-room:\` followed directly by the stored document. It shows that you have the document, because the answers say what is in it and a PAT may not read it.
- \`edits\`: 1 to 100 replacements. An \`old\` has at most 2,000 characters, and all of them together at most 20,000. Each \`old\` must occur exactly once in the stored document, not empty, and no two may overlap. All of them are looked up in the document as it is stored, so their order does not matter. \`new\` goes in as it is and may be empty.
- \`sha256\`: the sha256 the whole document must have afterwards.

The hashes are over the exact stored text, its line endings and any byte order mark included, so read and write your copy without changing them. All edits go in together or nothing changes. To work out the values in Python, with \`page\` the stored text and \`result\` the text after the edits:

\`\`\`python
from hashlib import sha256
base = sha256(page.encode()).hexdigest()
proof = sha256(("jays-room:" + page).encode()).hexdigest()
after = sha256(result.encode()).hexdigest()  # sent as "sha256"
\`\`\`

Refusals are 409 with a \`code\`, checked in this order:

| code | Meaning | What to do |
|---|---|---|
| base_mismatch | The stored document is another one, nothing is stored, or it was replaced while this call ran | Start again from the current document. Only the owner's browser session can read it (\`GET /api/jays-room\`); without it, PUT a whole document |
| proof_mismatch | \`proof\` is not right for the stored document | Work it out again, over \`jays-room:\` and the exact text that \`base\` is the hash of |
| old_text_count | \`edit\` is the place in the list, from 0, of an \`old\` that is not there (\`found: 0\`) or there more than once (\`found: 2\`). Overlapping places count: "aa" is in "aaa" twice | Copy the text from your copy again, or take in more of what is around it |
| edits_overlap | The \`old\` of \`edit\` shares characters with an earlier one in the list | Make one edit of the two |
| edits_too_slow | Looking for the \`old\` texts took too long | Send fewer or shorter ones in one call |
| sha256_mismatch | The result has another hash; \`size\` and \`sha256\` are the result's | Make the same edits in your own copy and compare: the edits or your hash are off |

Over the MCP server, call \`api_write\` with \`method: "PATCH"\` and \`path: "/api/jays-room"\`.

Errors:

- 401: signed out, or a token that does not resolve.
- 403 \`{error, code:"site_owner_required"}\`: any account but the owner's, on every route, whatever its token holds.
- 403 \`Token missing required scope: trips:write\`: a PAT of the owner's without the scope, on the check, PUT and PATCH.
- 403 \`Reading this page requires a browser session, not a PAT\`: any PAT on \`GET /api/jays-room\`.
- 400: no document in the body, a document or a result that is empty, only whitespace or has a NUL byte, a hash that is not 64 hex characters, or a PATCH body that is not complete.
- 413: a document or a result over 1 MB (1,048,576 bytes), a PUT over 7 MB (7,340,032 bytes) or a PATCH over 2 MB (2,097,152 bytes) as sent, or \`old\` texts over their limits.

Over the [MCP server](/docs/mcp) a request is at most 1,000,000 bytes, JSON escapes included.

The page shows the document in a sandboxed frame that runs its inline script and nothing more: no same origin, no pop-ups, forms, modals or downloads. Styles may come from fonts.googleapis.com, fonts from fonts.gstatic.com and pictures from \`data:\` addresses; every other request is blocked. Scripts may write to the clipboard after a tap.
`;
export default body;
