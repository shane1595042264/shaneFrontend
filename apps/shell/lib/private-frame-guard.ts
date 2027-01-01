// apps/shell/lib/private-frame-guard.ts
//
// BUILD-TIME GUARD for lib/private-frame.ts and the tile it belongs to. Fails
// the build if the frame on /jays-room is given more than it has, if the
// document could run something before its policy, or if the page finds its way
// into a list every visitor is sent.
//
// Imported only by next.config.ts, like the other guards: the Node build/dev
// process runs it and the serverless runtime never does.
import fs from "node:fs";
import path from "node:path";
import { DOCUMENT_POLICY, FRAME_ALLOW, FRAME_SANDBOX, framedDocument } from "./private-frame";

const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; " +
  "font-src https://fonts.gstatic.com; img-src data:; connect-src 'none'; frame-src 'none'; " +
  "form-action 'none'; base-uri 'none'";
const TAG = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`;

/** [stored, framed] */
const FRAMED: [string, string][] = [
  ["<!doctype html><p>a", `<!doctype html>${TAG}<p>a`],
  ["\uFEFF\n <!DOCTYPE HTML>\n<html>", `\n <!DOCTYPE HTML>${TAG}\n<html>`],
  ["<p>a", `${TAG}<p>a`],
  // A browser ends this comment at "<!-->" and would run the script first.
  ["<!--><script>1</script>--><!doctype html>", `${TAG}<!--><script>1</script>--><!doctype html>`],
  // Not whitespace to the parser: it opens the body, where a policy is ignored.
  ["\u00A0<!doctype html><p>a", `${TAG}\u00A0<!doctype html><p>a`],
  ["<script>1</script><!doctype html>", `${TAG}<script>1</script><!doctype html>`],
];

export function assertPrivateFrame(shellDir: string): void {
  const read = (...file: string[]) => fs.readFileSync(path.join(shellDir, ...file), "utf8");
  const problems: string[] = [];
  const expect = (ok: boolean, problem: string) => {
    if (!ok) problems.push(problem);
  };

  expect(FRAME_SANDBOX === "allow-scripts", `the sandbox is "${FRAME_SANDBOX}", not "allow-scripts"`);
  expect(FRAME_ALLOW === "clipboard-write", `the frame's permissions are "${FRAME_ALLOW}", not "clipboard-write"`);
  expect(DOCUMENT_POLICY === POLICY, `the document's policy is "${DOCUMENT_POLICY}"`);
  for (const [stored, framed] of FRAMED) {
    expect(framedDocument(stored) === framed, `${JSON.stringify(stored)} is framed as ${JSON.stringify(framedDocument(stored))}`);
  }

  const room = read("components", "jays-room", "room.tsx");
  const frames = room.match(/<iframe[\s\S]*?\/>/g) ?? [];
  expect(frames.length === 1, `room.tsx holds ${frames.length} frames, not 1`);
  for (const attribute of ["sandbox={FRAME_SANDBOX}", "allow={FRAME_ALLOW}", 'referrerPolicy="no-referrer"', "srcDoc={"]) {
    expect(frames.every((f) => f.includes(attribute)), `the frame in room.tsx lost ${attribute}`);
  }
  expect(!/["'`]message["'`]|onmessage/.test(room), "room.tsx listens for messages");

  for (const file of ["element-registry.ts", "portfolio.ts"]) {
    expect(!read("lib", file).includes("jays-room"), `lib/${file} names the private page; it belongs in lib/owner-elements.ts`);
  }

  if (problems.length > 0) throw new Error(`The private page's frame has changed:\n- ${problems.join("\n- ")}`);
}
