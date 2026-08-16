import assert from "node:assert/strict";
import test from "node:test";
import { parseConfig, serializeConfig, stripInlineComment } from "../app/config.ts";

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
