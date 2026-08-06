# ws-shell

CLI for activating Websupport Shell and using `ssh`, `scp`, and `rsync` from a local terminal.

Requires Google Chrome. `ws-shell` uses the installed browser in an isolated session and does not download a separate Chromium build.

## Install

```sh
npm install -g @samochreno/ws-shell
```

## Config

Create `websupport.shell.json` in the repo:

```json
{
  "sites": {
    "demo-site": {
      "url": "https://admin.websupport.sk/sk/assignment/123456/shell/select",
      "remoteRoot": "~/example.com/apps/demo-site"
    }
  }
}
```

The CLI reads only `--config <path>` or the nearest upward `websupport.shell.json`.
Credentials are never stored in config.

## Login

```sh
ws-shell login
```

The command opens Chrome for an interactive Websupport login, including CAPTCHA or MFA, and saves only browser session state in `~/.config/ws-shell/storage-state.json`. Run it again when the saved session expires.

## SSH

```sh
ws-shell ssh demo-site
ws-shell demo-site
```

When `remoteRoot` is configured, interactive SSH starts there.

Run a command on the server:

```sh
ws-shell ssh demo-site -- php artisan migrate --force
ws-shell ssh demo-site -- php artisan config:clear
```

## Copy Files

Relative remote paths expand against `remoteRoot`:

```sh
ws-shell rsync -av --delete ./app/ demo-site:app/
ws-shell scp ./file.zip demo-site:releases/file.zip
```

Literal remote paths stay literal:

```sh
ws-shell rsync -av ./app/ demo-site:~/other/path/app/
ws-shell rsync -av ./app/ demo-site:/absolute/path/app/
```

Use `--print` to inspect the generated command without running it:

```sh
ws-shell rsync --print -av --delete ./app/ demo-site:app/
```
