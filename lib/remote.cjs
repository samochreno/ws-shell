function expandRemotePath(remotePath, site) {
  if (!site.remoteRoot || !remotePath || remotePath.startsWith("~/") || remotePath.startsWith("/")) {
    return remotePath;
  }

  const root = site.remoteRoot.replace(/\/+$/, "");
  const relative = remotePath.replace(/^\/+/, "");
  return `${root}/${relative}`;
}

function findRemoteSpec(args, config) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const match = arg.match(/^([^:]+):(.*)$/);
    if (match && config.sites[match[1]]) {
      return { index, alias: match[1], remotePath: match[2] };
    }
  }

  return null;
}

function buildRemoteTarget(ssh, remotePath) {
  return `${ssh.user}@${ssh.host}:${remotePath}`;
}

function shellQuote(value) {
  if (value === "") {
    return "''";
  }

  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function quoteRemotePath(value) {
  if (value === "~") {
    return "$HOME";
  }

  if (value.startsWith("~/")) {
    return `$HOME/${shellQuote(value.slice(2)).slice(1, -1)}`;
  }

  return shellQuote(value);
}

function buildRemoteCommand(site, commandParts) {
  const commands = [];
  if (site.remoteRoot) {
    commands.push(`cd ${quoteRemotePath(site.remoteRoot)}`);
  }

  if (commandParts.length > 0) {
    commands.push(commandParts.map(shellQuote).join(" "));
  } else {
    commands.push("exec sh -l");
  }

  return commands.join(" && ");
}

module.exports = {
  buildRemoteCommand,
  buildRemoteTarget,
  expandRemotePath,
  findRemoteSpec,
  quoteRemotePath,
  shellQuote,
};
