# Set up a demo server from scratch

Takes a new Ubuntu server to a running public demo with one command. The demo
itself, its sample data and its logins are described in [demo.md](demo.md).

`docker/demo/setup-ubuntu.sh` does the work:

1. installs updates, and turns on automatic security updates, with a restart
   at 04:00 when one needs it (Docker and Claude Code are kept up to date too);
2. installs Docker from Docker's own repository;
3. adds 2 GB of swap if the server has under 2 GB of memory and no swap;
4. turns on the firewall: SSH, 80 and 443 in, nothing else;
5. installs the demo in `/opt/hearth-demo`;
6. downloads and starts the demo image, and resets it every night at 02:30 server time;
7. waits for the Let's Encrypt certificate and checks it;
8. with `--claude`, installs Claude Code so you can look after the server from
   the Claude app.

## Before you start

- **A server** with Ubuntu 22.04, 24.04 or 26.04, nothing else on it, and
  your SSH key. It needs an x86 (amd64) processor, 1 GB of memory and 20 GB
  of disk. With `--claude` it needs 4 GB of memory, which is Claude Code's own
  requirement, and the script stops if there is less.
- **The demo image**, built and public on GitHub, with its nightly build turned
  on: steps 1, 5 and 6 under "One-time setup" in [demo.md](demo.md).
- **A name** such as `demo.example.com`, with a DNS `A` record pointing at the
  server's address. If you add an `AAAA` record, it must be right too.
- **Ports 22, 80 and 443** open in your provider's firewall, if it has one.

## Run it

Sign in to the server over SSH and run, with your own name:

```bash
curl -fsSL https://raw.githubusercontent.com/jaysbeekay/Hearth/main/docker/demo/setup-ubuntu.sh \
  | sudo bash -s -- demo.example.com --claude
```

Leave out `--claude` if you don't want Claude on the server. For a server on
your home network with no public name, use `--lan` in place of the name: the
demo is then on `http://<server address>:3000`, without HTTPS.

It ends with `Done: https://demo.example.com`. Visitors sign in as
`demo@example.com` / `hearth-demo`.

To sign in as the maintainer, `admin@example.com`, get a link that sets a
password. The password lasts until the next reset:

```bash
sudo docker exec hearth-demo node scripts/reset-password.mjs admin@example.com
```

### With no SSH at all

Most providers let you paste "user data" (cloud-init) when you create a
server. This sets it up at first boot:

```bash
#!/bin/bash
curl -fsSL https://raw.githubusercontent.com/jaysbeekay/Hearth/main/docker/demo/setup-ubuntu.sh \
  | bash -s -- demo.example.com --claude
```

Point the DNS record at the new address as soon as you know it. Caddy keeps
trying for the certificate until it works. The log is
`/var/log/cloud-init-output.log`.

## Connect Claude

With `--claude`, the script installs Claude Code under its own user, `claude`.
Signing in needs you, once. It takes a Claude subscription; an API key won't do.

```bash
sudo -iu claude
cd /opt/hearth-demo && claude auth login
claude remote-control
```

`auth login` shows a link: open it on any device, and paste back the code it
gives you. `remote-control` asks whether to trust the folder and turn on
Remote Control: answer `y`, and press Ctrl+C once it shows a link. Then hand it
over to systemd, which keeps it running and starts it after a reboot:

```bash
exit
sudo systemctl enable --now hearth-demo-claude
```

"Hearth demo server" is now in the Claude app under Code, and at
claude.ai/code. Ask it things like "did last night's reset work?" or "reset
the demo now".

**What this gives Claude.** The `claude` user has `sudo`, so it has full
control of this server, and so does anyone who gets into your Claude account.
The script turns off the modes in which Claude runs commands without asking
(auto and bypass permissions), in `/etc/claude-code/managed-settings.json`. Keep
them off, and read what you approve: visitors can type anything into the demo,
and Claude may read it in logs. Don't keep anything else of value on the server. Remote Control
only makes outbound connections, so no port is opened for it.

To disconnect it: `sudo systemctl disable --now hearth-demo-claude`, then
`sudo rm /etc/sudoers.d/hearth-demo-claude`.

## Look after it

| To | Run |
|---|---|
| Reset the demo now | `sudo systemctl start hearth-demo-refresh` |
| See how the last resets went | `sudo journalctl -u hearth-demo-refresh` |
| See when the next one is | `systemctl list-timers hearth-demo-refresh` |
| Read the demo's log | `sudo docker logs hearth-demo` |
| Read the certificate's log | `sudo docker logs hearth-demo-caddy` |
| Change a setting | edit `/opt/hearth-demo/.env`, then reset |
| Change the name, or get newer demo files | run the setup command again |

Each reset downloads the newest image, which GitHub builds every night from
the latest Hearth release. The server builds nothing itself. Running the setup
command again is safe: it keeps the settings in `.env` and replaces
`docker-compose.yml` and `refresh.sh`.

The demo has no data worth a backup. To move it or start over, run the command
on a new server, point the DNS record there, and delete the old one.

## If something goes wrong

- **"has no valid certificate yet"**: the demo is fine, but Let's Encrypt
  couldn't reach it. Check the DNS record and the provider's firewall.
  Caddy tries again by itself.
- **"Port 80 is already in use"**: another web server is running. Remove it,
  or use it as the proxy as [demo.md](demo.md) describes.
- **"The demo didn't start"**: the log is printed above the message. Fix the
  cause and run the command again.
- **"denied" or "unauthorized" for `ghcr.io/jaysbeekay/hearth-demo`**: the
  image hasn't been built yet or isn't public. See step 1 in [demo.md](demo.md).
- **The dates in the demo are old**: the log warns when the image is more than
  two days old. Check the "Demo deploy" runs on GitHub.
- **Claude isn't in the app**: `sudo journalctl -u hearth-demo-claude` says
  why. If it says you must be logged in, sign in again as above and run
  `sudo systemctl restart hearth-demo-claude`.

The firewall leaves SSH open on whichever port it uses. If your provider
created the server with a password instead of a key, switch to a key and turn
passwords off; the script doesn't change SSH settings.
