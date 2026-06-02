const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { spawnSync } = require("child_process");
const { chromium } = require("playwright");

const APP_DIR = path.join(os.homedir(), ".config", "ws-shell");
const STORAGE_PATH = path.join(APP_DIR, "storage-state.json");
const LOCK_PATH = path.join(APP_DIR, "activate.lock");
const LOGIN_URL = "https://login.websupport.sk/?s=admin&l=sk&c=websupport.sk";

function ensureAppDir() {
  fs.mkdirSync(APP_DIR, { recursive: true, mode: 0o700 });
}

function ask(question, { silent = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    if (silent) {
      const originalWrite = rl.output.write;
      rl.output.write = function writeHidden(stringToWrite) {
        if (stringToWrite.includes(question)) {
          originalWrite.call(rl.output, stringToWrite);
          return true;
        }

        originalWrite.call(rl.output, "*");
        return true;
      };
    }

    rl.question(question, (answer) => {
      rl.close();
      if (silent) {
        process.stdout.write("\n");
      }
      resolve(answer.trim());
    });
  });
}

async function makeContext({ debug = false, fresh = false } = {}) {
  const browser = await chromium.launch({ headless: true });
  const contextOptions = {};

  if (!fresh && fs.existsSync(STORAGE_PATH)) {
    contextOptions.storageState = STORAGE_PATH;
  }

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.setDefaultNavigationTimeout(30000);

  if (debug) {
    page.on("console", (message) => {
      console.error(`[browser:${message.type()}] ${message.text()}`);
    });
  }

  return { browser, context, page };
}

async function saveStorage(context) {
  ensureAppDir();
  const tempPath = `${STORAGE_PATH}.${process.pid}.${Date.now()}.tmp`;
  await context.storageState({ path: tempPath });
  fs.chmodSync(tempPath, 0o600);
  fs.renameSync(tempPath, STORAGE_PATH);
}

async function withActivationLock(callback) {
  ensureAppDir();
  const deadline = Date.now() + 120000;
  let handle = null;

  while (!handle) {
    try {
      handle = fs.openSync(LOCK_PATH, "wx", 0o600);
      fs.writeFileSync(handle, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }

      if (isStaleActivationLock()) {
        fs.rmSync(LOCK_PATH, { force: true });
        continue;
      }

      if (Date.now() > deadline) {
        throw new Error("Timed out waiting for another ws-shell command to finish activation.");
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  try {
    return await callback();
  } finally {
    fs.closeSync(handle);
    fs.rmSync(LOCK_PATH, { force: true });
  }
}

function isStaleActivationLock() {
  try {
    const stat = fs.statSync(LOCK_PATH);
    if (Date.now() - stat.mtimeMs > 10 * 60 * 1000) {
      return true;
    }

    const raw = fs.readFileSync(LOCK_PATH, "utf8").trim();
    const pid = raw.startsWith("{") ? JSON.parse(raw).pid : Number(raw);
    if (!pid) {
      return true;
    }

    const result = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
    if (result.status !== 0) {
      return true;
    }

    return !result.stdout.includes("ws-shell");
  } catch {
    return true;
  }
}

async function isLoginPage(page) {
  if (page.url().includes("login.websupport.sk")) {
    return true;
  }

  return Boolean(await page.locator('input[type="password"]:visible').first().count());
}

async function fillFirst(page, selectors, value) {
  for (const selector of selectors) {
    const locator = page.locator(`${selector}:visible`).first();
    if ((await locator.count()) > 0) {
      await locator.fill(value);
      return selector;
    }
  }

  throw new Error(`Could not find any of these fields: ${selectors.join(", ")}`);
}

async function submitLogin(page) {
  const button = page
    .getByRole("button", { name: /prihlásiť|prihlasit|login|sign in|continue|pokračovať/i })
    .first();

  if ((await button.count()) > 0) {
    await button.click();
    return;
  }

  await page.keyboard.press("Enter");
}

async function performLogin(page, context, { debug = false } = {}) {
  await page.goto(LOGIN_URL, { waitUntil: "domcontentloaded" });

  const loginEmail = await ask("Websupport email: ");
  const loginPassword = await ask("Websupport password: ", { silent: true });

  if ((await page.locator('input[type="password"]:visible').first().count()) === 0) {
    await fillFirst(
      page,
      ['input[type="email"]', 'input[name="email"]', 'input[name="login"]', 'input[name="username"]'],
      loginEmail
    );
    await submitLogin(page);
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await page.locator('input[type="password"]:visible').first().waitFor({ timeout: 10000 });
  }

  await fillFirst(
    page,
    ['input[type="password"]', 'input[name="password"]', 'input[name="current-password"]', 'input[autocomplete="current-password"]'],
    loginPassword
  );
  await submitLogin(page);

  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForTimeout(2500);

  if (await isLoginPage(page)) {
    const bodyText = await page.locator("body").innerText().catch(() => "");
    if (debug) {
      console.error(bodyText.slice(0, 1000));
    }
    throw new Error("Login did not complete. Check credentials, MFA, captcha, or Websupport login changes.");
  }

  await saveStorage(context);
}

async function login({ debug = false } = {}) {
  const { browser, context, page } = await makeContext({ debug, fresh: true });
  try {
    await performLogin(page, context, { debug });
  } finally {
    await browser.close();
  }
}

async function activateBasicShellViaApi(page) {
  const currentUrl = new URL(page.url());
  const match = currentUrl.pathname.match(/^(.+)\/assignment\/(\d+)\/shell\/select$/);
  if (!match) {
    throw new Error(`Could not parse Websupport assignment URL: ${page.url()}`);
  }

  const [, localePrefix, assignmentId] = match;
  const csrfToken = await page.locator('meta[name="csrf-token"]').getAttribute("content");
  if (!csrfToken) {
    throw new Error("Could not find Websupport CSRF token on activation page.");
  }

  const shellUrl = `${currentUrl.origin}${localePrefix}/assignment/${assignmentId}/shell`;
  const pollUrl = `${currentUrl.origin}${localePrefix}/api/assignment/${assignmentId}/activate-basic-shell-poll`;
  const headers = {
    referer: page.url(),
    "x-csrf-token": csrfToken,
    "x-requested-with": "XMLHttpRequest",
  };

  const activateResponse = await page.request.post(shellUrl, { headers, timeout: 20000 });
  if (!activateResponse.ok()) {
    throw new Error(`Websupport Shell activation failed with HTTP ${activateResponse.status()}.`);
  }

  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const pollResponse = await page.request.get(pollUrl, {
      headers: { referer: page.url(), "x-requested-with": "XMLHttpRequest" },
      timeout: 20000,
    });

    if (pollResponse.ok()) {
      await page.goto(shellUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      return;
    }

    await page.waitForTimeout(2000);
  }

  throw new Error("Timed out waiting for Websupport Shell activation poll.");
}

async function activateIfNeeded(page) {
  const cookieReject = page.getByRole("button", { name: /odmietnuť všetko|odmietnut/i }).first();
  if ((await cookieReject.count()) > 0) {
    await cookieReject.click().catch(() => {});
  }

  const bodyText = await page.locator("body").innerText().catch(() => "");
  if (!/\/shell\/select(?:$|\?)/.test(page.url()) && !/Aktivujte shell|Aktivovať/i.test(bodyText)) {
    return false;
  }

  await activateBasicShellViaApi(page);
  return true;
}

function normalizeWhitespace(text) {
  return text.replace(/\s+/g, " ").trim();
}

function parseSshCommand(text) {
  const lineDetails = parseWebsupportLines(text);
  if (lineDetails) {
    return lineDetails;
  }

  const normalized = normalizeWhitespace(text)
    .replace(/-p\s*(\d{2})\s+(\d{3})\b/g, "-p$1$2")
    .replace(/\b(Port|port)\s*:?\s*(\d{2})\s+(\d{3})\b/g, "$1 $2$3");

  const fieldDetails = parseWebsupportFields(normalized);
  if (fieldDetails) {
    return fieldDetails;
  }

  const commandLabel = normalized.match(/SSH pr[íi]kaz\s+(ssh\s+[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\s+-p\s*\d{2,5})/i);
  if (commandLabel) {
    const directCommand = parseSshCommandOnly(commandLabel[1]);
    if (directCommand) {
      return directCommand;
    }
  }

  return parseSshCommandOnly(normalized);
}

function parseWebsupportLines(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const valueAfter = (labelPattern) => {
    const index = lines.findIndex((line) => labelPattern.test(line));
    return index >= 0 ? lines[index + 1] : null;
  };
  const portAfter = (labelPattern) => {
    const index = lines.findIndex((line) => labelPattern.test(line));
    if (index < 0) {
      return null;
    }

    const first = lines[index + 1] || "";
    const second = lines[index + 2] || "";
    if (/^\d{2}$/.test(first) && /^\d{3}$/.test(second)) {
      return `${first}${second}`;
    }

    return first;
  };

  const user = valueAfter(/^Používateľské meno$/i);
  const password = valueAfter(/^Heslo$/i);
  const host = valueAfter(/^SSH Host$/i);
  const rawPort = portAfter(/^SSH Port$/i);
  const port = rawPort ? rawPort.replace(/\s+/g, "") : null;

  if (
    user &&
    /^[a-zA-Z0-9._-]+$/.test(user) &&
    host &&
    /^[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+$/.test(host) &&
    port &&
    /^\d{2,5}$/.test(port)
  ) {
    return { user, password, host, port };
  }

  return null;
}

function parseSshCommandOnly(text) {
  const commandPatterns = [
    /\bssh\s+(?:-[^\s]+\s+\S+\s+)*-p\s*(\d+)\s+([a-zA-Z0-9._-]+)@([a-zA-Z0-9._-]+)\b/,
    /\bssh\s+([a-zA-Z0-9._-]+)@([a-zA-Z0-9._-]+)\s+(?:-[^\s]+\s+\S+\s+)*-p\s*(\d+)\b/,
  ];

  for (const pattern of commandPatterns) {
    const match = text.match(pattern);
    if (!match) {
      continue;
    }

    if (pattern === commandPatterns[0]) {
      return { user: match[2], host: match[3], port: match[1] };
    }

    return { user: match[1], host: match[2], port: match[3] };
  }

  return null;
}

function parseWebsupportFields(text) {
  const user = firstMatch(text, [/Používateľské meno\s+([a-zA-Z0-9._-]+)/i]);
  const password = firstMatch(text, [/Heslo\s+([^\s]+)/i]);
  const host = firstMatch(text, [/SSH Host\s+([a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/i]);
  const port = firstMatch(text, [/SSH Port\s+(\d{2,5})/i]);

  if (user && host && port) {
    return { user, password, host, port };
  }

  return null;
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      return match[1];
    }
  }

  return null;
}

async function waitForSshDetails(page, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  let lastText = "";

  while (Date.now() < deadline) {
    lastText = await page.locator("body").innerText().catch(() => "");
    const ssh = parseSshCommand(lastText);
    if (ssh) {
      return { ssh, bodyText: lastText };
    }

    await page.waitForTimeout(1000);
  }

  return { ssh: null, bodyText: lastText };
}

async function activateAndExtract(shellUrl, { debug = false, log = () => {} } = {}) {
  return withActivationLock(() => activateAndExtractUnlocked(shellUrl, { debug, log }));
}

async function activateAndExtractUnlocked(shellUrl, { debug = false, log = () => {} } = {}) {
  const { browser, context, page } = await makeContext({ debug });

  try {
    await page.goto(shellUrl, { waitUntil: "domcontentloaded", timeout: 30000 });

    if (await isLoginPage(page)) {
      await performLogin(page, context, { debug });
      await page.goto(shellUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    }

    log("Checking console state...");
    const activated = await activateIfNeeded(page);
    if (activated) {
      log("Console activation requested.");
    }

    log("Waiting for SSH details...");
    let { ssh, bodyText } = await waitForSshDetails(page);

    if (!ssh && /\/shell\/select(?:$|\?)/.test(page.url())) {
      await page.goto(page.url().replace(/\/shell\/select(?:$|\?)/, "/shell"), {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      const result = await waitForSshDetails(page);
      ssh = result.ssh;
      bodyText = result.bodyText;
    }

    if (!ssh) {
      if (debug) {
        console.error(await page.locator("body").innerText().catch(() => bodyText));
      }
      throw new Error("Could not find SSH connection details on the Shell page.");
    }

    await saveStorage(context);
    return { ssh, activated };
  } finally {
    await browser.close();
  }
}

module.exports = {
  APP_DIR,
  LOCK_PATH,
  STORAGE_PATH,
  activateAndExtract,
  login,
  parseSshCommand,
};
