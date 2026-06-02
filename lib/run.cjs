const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

function quoteCommand(args) {
  return args.map((arg) => (/[^\w@%+=:,./~'-]/.test(arg) ? JSON.stringify(arg) : arg)).join(" ");
}

function buildSshArgs(details, remoteCommand) {
  const args = [
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    "UpdateHostKeys=no",
    "-p",
    String(details.port),
    `${details.user}@${details.host}`,
  ];

  if (remoteCommand) {
    args.push("-t", remoteCommand);
  }

  return args;
}

function buildScpArgs(details, transferArgs) {
  return [
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    "UpdateHostKeys=no",
    "-P",
    String(details.port),
    ...transferArgs,
  ];
}

function buildRsyncArgs(details, transferArgs) {
  return [
    "-e",
    `ssh -o StrictHostKeyChecking=accept-new -o UpdateHostKeys=no -p ${details.port}`,
    ...transferArgs,
  ];
}

function hasCommand(command) {
  return spawnSync("command", ["-v", command], { shell: true, stdio: "ignore" }).status === 0;
}

function runWithExpect(command, commandArgs, password) {
  const scriptPath = path.join(os.tmpdir(), `ws-shell-${process.pid}-${Date.now()}.expect`);
  const expectScript = `
set timeout 30
set password $env(WS_SHELL_PASSWORD)
log_user 1
set command [lindex $argv 0]
set command_args [lrange $argv 1 end]
spawn $command {*}$command_args
expect {
  -nocase -re "are you sure you want to continue connecting.*" {
    send "yes\\r"
    exp_continue
  }
  -nocase -re "password:" {
    send -- "$password\\r"
    interact
  }
  timeout {
    interact
  }
  eof
}
`;

  fs.writeFileSync(scriptPath, expectScript, { mode: 0o600 });

  const child = spawn("expect", ["-f", scriptPath, "--", command, ...commandArgs], {
    stdio: "inherit",
    env: { ...process.env, WS_SHELL_PASSWORD: password },
  });

  child.on("exit", (code, signal) => {
    fs.rmSync(scriptPath, { force: true });
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code ?? 0);
    }
  });
}

function runCommand(command, commandArgs, password) {
  if (password && hasCommand("expect")) {
    runWithExpect(command, commandArgs, password);
    return;
  }

  if (password) {
    console.warn("Temporary SSH password was found, but /usr/bin/expect is not available. Falling back to manual password entry.");
  }

  const child = spawn(command, commandArgs, { stdio: "inherit" });
  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code ?? 0);
    }
  });
}

module.exports = {
  buildRsyncArgs,
  buildScpArgs,
  buildSshArgs,
  quoteCommand,
  runCommand,
};
