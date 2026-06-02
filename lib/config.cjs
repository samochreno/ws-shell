const fs = require("fs");
const os = require("os");
const path = require("path");

const CONFIG_FILENAME = "websupport.shell.json";

function findConfigPath({ explicitPath, cwd = process.cwd() } = {}) {
  if (explicitPath) {
    return path.resolve(cwd, expandHome(explicitPath));
  }

  let current = path.resolve(cwd);
  const home = path.resolve(os.homedir());

  while (true) {
    const candidate = path.join(current, CONFIG_FILENAME);
    if (fs.existsSync(candidate)) {
      return candidate;
    }

    if (current === home || current === path.dirname(current)) {
      return null;
    }

    current = path.dirname(current);
  }
}

function loadConfig({ explicitPath, cwd = process.cwd() } = {}) {
  const configPath = findConfigPath({ explicitPath, cwd });
  if (!configPath) {
    throw new Error(`Could not find ${CONFIG_FILENAME}. Pass --config <path> or run inside a configured repo.`);
  }

  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  if (!config || typeof config !== "object" || !config.sites || typeof config.sites !== "object") {
    throw new Error(`${configPath} must contain a top-level "sites" object.`);
  }

  return { config, configPath };
}

function getSite(config, alias) {
  const site = config.sites[alias];
  if (!site) {
    throw new Error(`Unknown site "${alias}".`);
  }

  if (!site.url || typeof site.url !== "string") {
    throw new Error(`Site "${alias}" must define a "url".`);
  }

  return site;
}

function expandHome(input) {
  if (input === "~") {
    return os.homedir();
  }

  if (input.startsWith("~/")) {
    return path.join(os.homedir(), input.slice(2));
  }

  return input;
}

module.exports = {
  CONFIG_FILENAME,
  expandHome,
  findConfigPath,
  getSite,
  loadConfig,
};
