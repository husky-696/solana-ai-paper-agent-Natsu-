import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
test("dashboard script parses and only renders risk-approved paper entries", async () => {
  const html = await readFile(new URL("../docs/index.html", import.meta.url), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new vm.Script(scripts[0][1]));
  assert.match(html, /Paper entry this run/);
  assert.match(html, /No BUY proposal this scan/);
  assert.doesNotMatch(html, /refreshWallet|WALLET_ADDRESS|const RPCS=/);
});
