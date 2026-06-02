#!/usr/bin/env node

const { parseArgs } = require("../lib/args.cjs");
const { getSite, loadConfig } = require("../lib/config.cjs");
const { buildRemoteCommand, buildRemoteTarget, expandRemotePath, findRemoteSpec } = require("../lib/remote.cjs");
const { buildRsyncArgs, buildScpArgs, buildSshArgs, quoteCommand, runCommand } = require("../lib/run.cjs");
const { activateAndExtract, login } = require("../lib/websupport.cjs");

function usage(exitCode = 0) {
  console.log(`Usage:
  ws-shell [--config path] <site> [--print] [--debug]
  ws-shell [--config path] ssh <site> [--print] [--debug] [-- command...]
  ws-shell [--config path] scp [scp-args...] <src> <site:path>
  ws-shell [--config path] rsync [rsync-args...] <src> <site:path>
  ws-shell [--config path] list
  ws-shell login [--debug]

Examples:
  ws-shell demo-site
  ws-shell ssh demo-site -- php artisan migrate --force
  ws-shell rsync -av --delete ./app/ demo-site:app/
`);
  process.exit(exitCode);
}

function commandLog(flags, message) {
  if (!flags.quiet) {
    console.log(message);
  }
}

function getLoadedConfig(flags) {
  return loadConfig({ explicitPath: flags.config });
}

async function extractSite(alias, site, flags) {
  commandLog(flags, `Opening ${site.url}`);
  return activateAndExtract(site.url, {
    debug: Boolean(flags.debug),
    log: (message) => commandLog(flags, message),
  });
}

async function commandSsh(alias, commandParts, flags) {
  const { config } = getLoadedConfig(flags);
  const site = getSite(config, alias);
  const { ssh, activated } = await extractSite(alias, site, flags);
  const remoteCommand = buildRemoteCommand(site, commandParts);
  const sshArgs = buildSshArgs(ssh, remoteCommand);

  commandLog(flags, activated ? "Console activated." : "Console already appears active.");
  console.log(`ssh ${quoteCommand(sshArgs)}`);

  if (flags.print || flags["no-connect"]) {
    return;
  }

  runCommand("ssh", sshArgs, ssh.password);
}

async function commandTransfer(kind, transferArgs, flags) {
  if (transferArgs.length < 2) {
    throw new Error(`Usage: ws-shell ${kind} [${kind}-args...] <src> <site:path>`);
  }

  const { config } = getLoadedConfig(flags);
  const remote = findRemoteSpec(transferArgs, config);
  if (!remote) {
    throw new Error(`Could not find a remote argument like demo-site:path in: ${transferArgs.join(" ")}`);
  }

  const site = getSite(config, remote.alias);
  const { ssh, activated } = await extractSite(remote.alias, site, flags);
  const remotePath = expandRemotePath(remote.remotePath, site);
  const resolvedTransferArgs = transferArgs.slice();
  resolvedTransferArgs[remote.index] = buildRemoteTarget(ssh, remotePath);

  const commandArgs = kind === "scp" ? buildScpArgs(ssh, resolvedTransferArgs) : buildRsyncArgs(ssh, resolvedTransferArgs);

  commandLog(flags, activated ? "Console activated." : "Console already appears active.");
  console.log(`${kind} ${quoteCommand(commandArgs)}`);

  if (flags.print || flags["no-connect"]) {
    return;
  }

  runCommand(kind, commandArgs, ssh.password);
}

function commandList(flags) {
  const { config, configPath } = getLoadedConfig(flags);
  commandLog(flags, `Config: ${configPath}`);
  for (const [alias, site] of Object.entries(config.sites)) {
    const suffix = site.remoteRoot ? `\t${site.remoteRoot}` : "";
    console.log(`${alias}\t${site.url}${suffix}`);
  }
}

async function main() {
  const { args, flags } = parseArgs(process.argv.slice(2));
  const [command, ...rest] = args;

  if (!command || flags.help || command === "help") {
    usage(0);
  }

  if (command === "login") {
    await login({ debug: Boolean(flags.debug) });
  } else if (command === "list") {
    commandList(flags);
  } else if (command === "ssh") {
    const separatorIndex = rest.indexOf("--");
    const alias = rest[0];
    if (!alias) {
      throw new Error("Usage: ws-shell ssh <site> [-- command...]");
    }

    const commandParts = separatorIndex >= 0 ? rest.slice(separatorIndex + 1) : [];
    await commandSsh(alias, commandParts, flags);
  } else if (command === "scp" || command === "rsync") {
    await commandTransfer(command, rest, flags);
  } else {
    await commandSsh(command, [], flags);
  }
}

main().catch((error) => {
  console.error(`ws-shell: ${error.message}`);
  process.exit(1);
});
