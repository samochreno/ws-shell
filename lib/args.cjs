function parseArgs(argv) {
  const args = [];
  const flags = {};
  const booleanFlags = new Set(["debug", "help", "no-connect", "print", "quiet"]);
  const valueFlags = new Set(["config"]);
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (afterDoubleDash) {
      args.push(arg);
      continue;
    }

    if (arg === "--") {
      args.push(arg);
      afterDoubleDash = true;
      continue;
    }

    if (!arg.startsWith("--")) {
      args.push(arg);
      continue;
    }

    const [name, inlineValue] = arg.slice(2).split("=", 2);
    if (booleanFlags.has(name)) {
      flags[name] = inlineValue === undefined ? true : inlineValue !== "false";
    } else if (valueFlags.has(name) && inlineValue !== undefined) {
      flags[name] = inlineValue;
    } else if (valueFlags.has(name) && argv[i + 1] && !argv[i + 1].startsWith("--")) {
      flags[name] = argv[i + 1];
      i += 1;
    } else if (valueFlags.has(name)) {
      throw new Error(`Missing value for --${name}`);
    } else {
      args.push(arg);
    }
  }

  return { args, flags };
}

module.exports = {
  parseArgs,
};
