const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { parseArgs } = require("../lib/args.cjs");
const { findConfigPath, loadConfig } = require("../lib/config.cjs");
const { buildRemoteCommand, expandRemotePath } = require("../lib/remote.cjs");
const { parseSshCommand } = require("../lib/websupport.cjs");

test("parseArgs keeps rsync flags and parses ws-shell flags", () => {
  const parsed = parseArgs(["rsync", "--print", "-av", "--delete", "./app/", "demo-site:app/"]);

  assert.equal(parsed.flags.print, true);
  assert.deepEqual(parsed.args, ["rsync", "-av", "--delete", "./app/", "demo-site:app/"]);
});

test("parseArgs preserves remote command after double dash", () => {
  const parsed = parseArgs(["ssh", "--print", "demo-site", "--", "php", "artisan", "config:clear"]);

  assert.equal(parsed.flags.print, true);
  assert.deepEqual(parsed.args, ["ssh", "demo-site", "--", "php", "artisan", "config:clear"]);
});

test("findConfigPath supports explicit config and upward search", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-shell-test-"));
  const nested = path.join(root, "a", "b");
  fs.mkdirSync(nested, { recursive: true });
  const configPath = path.join(root, "websupport.shell.json");
  fs.writeFileSync(configPath, JSON.stringify({ sites: { demo: { url: "https://example.test" } } }));

  assert.equal(findConfigPath({ cwd: nested }), configPath);
  assert.equal(findConfigPath({ explicitPath: configPath, cwd: nested }), configPath);
  assert.equal(loadConfig({ cwd: nested }).config.sites.demo.url, "https://example.test");
});

test("expandRemotePath resolves relative paths against remoteRoot only", () => {
  const site = { remoteRoot: "~/example.com/apps/demo-site" };

  assert.equal(expandRemotePath("app/", site), "~/example.com/apps/demo-site/app/");
  assert.equal(expandRemotePath("~/other/app/", site), "~/other/app/");
  assert.equal(expandRemotePath("/absolute/app/", site), "/absolute/app/");
});

test("buildRemoteCommand cds to remoteRoot", () => {
  const command = buildRemoteCommand({ remoteRoot: "~/example.com/apps/demo-site" }, ["php", "artisan", "config:clear"]);

  assert.equal(command, "cd $HOME/example.com/apps/demo-site && 'php' 'artisan' 'config:clear'");
});

test("parseSshCommand handles Websupport split ports and password", () => {
  const text = `Používateľské meno
wsuser123
Heslo
088583c01c
SSH Host
shell.r2.websupport.sk
SSH Port
28
122
SSH príkaz
ssh wsuser123@shell.r2.websupport.sk -p28
122`;

  assert.deepEqual(parseSshCommand(text), {
    user: "wsuser123",
    password: "088583c01c",
    host: "shell.r2.websupport.sk",
    port: "28122",
  });
});
