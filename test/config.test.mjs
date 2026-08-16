import assert from "node:assert/strict";
import test from "node:test";
import { parseConfig, serializeConfig, stripInlineComment } from "../app/config.ts";
import { createWorkspaceState, parseWorkspaceState } from "../app/workspace.ts";

test("removes full-line and inline comments without damaging URLs", () => {
  const input = [
    "# heading",
    "[Proxy Group] // section note",
    "Remote = select, policy-path=https://example.com/path#fragment # note",
    "Quoted = select, \"value // retained\" // removed",
    "; disabled",
    "",
    "[Rule]",
    "DOMAIN-SUFFIX,example.com,DIRECT // note",
  ].join("\n");
  const output = serializeConfig(parseConfig(input, "fixture.conf"));

  assert.match(output, /policy-path=https:\/\/example\.com\/path#fragment/);
  assert.match(output, /"value \/\/ retained"/);
  assert.doesNotMatch(output, /heading|section note|disabled|\/\/ note|# note/);
  assert.equal(stripInlineComment("url = https://example.com/a#b"), "url = https://example.com/a#b");
});

test("keeps multiple configurations and restores a valid active selection", () => {
  const first = parseConfig("[General]\nipv6 = true", "first.conf");
  const second = parseConfig("[General]\nipv6 = false", "second.conf");
  const workspace = createWorkspaceState(first);
  const secondFile = { ...workspace.files[0], id: "second", config: second };
  const restored = parseWorkspaceState(JSON.stringify({ activeFileId: "second", files: [workspace.files[0], secondFile] }));

  assert.equal(restored?.files.length, 2);
  assert.equal(restored?.activeFileId, "second");
  assert.equal(restored?.files[1].config.sourceName, "second.conf");
  assert.equal(parseWorkspaceState("not-json"), null);
});
