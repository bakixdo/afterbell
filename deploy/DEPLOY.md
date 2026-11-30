# Deploy AFTERBELL for $0

One free Oracle Cloud VM runs everything: the website, the worker, the six Hermes agents and the SQLite database (a file on the VM's disk). Caddy adds free HTTPS. No paid database, no paid domain.

**What still costs money:** the Anthropic API, per six-agent analysis. Hosting is $0.

## 1. Create the free server (about 10 minutes)

1. Sign up at [cloud.oracle.com](https://cloud.oracle.com) and pick a home region close to your users. Oracle asks for a card to verify your identity; **Always Free** resources are never charged.
2. **Compute → Instances → Create instance**:
   - Image: **Ubuntu 24.04**
   - Shape: **Ampere → VM.Standard.A1.Flex**, **2 OCPU, 12 GB memory**. This shows an "Always Free-eligible" label. If Oracle says it is "out of capacity", try another availability domain or try again later.
   - SSH keys: upload your public key (`~/.ssh/id_ed25519.pub`), or let Oracle generate a pair and download it.
3. When it is running, copy its **public IP address**.
4. Open the web ports: **Instance → Subnet → Default security list → Add ingress rules**: source `0.0.0.0/0`, TCP, destination port `80`; then the same for `443`.

Your free HTTPS address is the IP with dashes plus `.sslip.io`. For example, IP `203.0.113.7` becomes **`https://203-0-113-7.sslip.io`**. You can switch to a real domain later.

## 2. Put the code on the server

```bash
ssh ubuntu@<public-ip>
git clone https://github.com/bakixdo/afterbell.git
cd afterbell
```

The repo is private, so either make it public first (this also lets code scanners read it), or clone with a read-only GitHub token: `git clone https://<token>@github.com/bakixdo/afterbell.git`.

## 3. Settings

```bash
cp deploy/env.production.example .env.local
nano .env.local
```

- `APP_ORIGIN`: your `https://…sslip.io` address from step 1.
- Privy values: copy `NEXT_PUBLIC_PRIVY_APP_ID`, `PRIVY_VERIFICATION_KEY` and `PRIVY_APP_SECRET` from your Mac's `.env.local`.
- Leave the payment lines as they are. The contract address and price come from `data/deployments/robinhood-mainnet.json` in the repo.

Never put the deploy wallet's private key on the server. The app does not need it.

## 4. Run the setup (about 10 minutes)

```bash
bash deploy/setup.sh
```

It installs Node 24, Caddy and Hermes, builds the app, opens the firewall, starts the web app and worker as services that restart on crash and reboot, turns on HTTPS, and schedules a nightly database backup.

Then add the Anthropic key, the same key that is in `~/.hermes/profiles/afterbell/.env` on your Mac:

```bash
echo 'ANTHROPIC_API_KEY=sk-ant-…' >> ~/.hermes/profiles/afterbell/.env
chmod 600 ~/.hermes/profiles/afterbell/.env
sudo systemctl restart afterbell-worker afterbell-web
```

## 5. Privy

In the Privy dashboard, go to **Configuration → App settings → Allowed domains** and add your `https://…sslip.io` address. Login does not work on the live site until you do.

## 6. Check it

- Open your address: the homepage should show the live block and the "Verify it yourself" strip.
- `curl -s https://<your-address>/api/status`: `worker.alive` and `hermes.available` should both be `true`.
- Log in at `/app` and run one analysis.

## Updating later

```bash
cd ~/afterbell && git pull && bash deploy/setup.sh
```

## Day-to-day commands

| What | Command |
|---|---|
| Web app logs | `journalctl -u afterbell-web -f` |
| Worker / agent logs | `journalctl -u afterbell-worker -f` |
| Restart everything | `sudo systemctl restart afterbell-web afterbell-worker` |
| Backups | `ls var/backups/` (one per night, 14 days kept) |
| Copy a backup to your Mac | `scp ubuntu@<ip>:afterbell/var/backups/afterbell-YYYY-MM-DD.db .` |

## Notes

- **Use a real domain later (optional):** point an A record at the VM's IP, change `APP_ORIGIN` and add the domain in Privy, then re-run `bash deploy/setup.sh`.
- **Oracle may reclaim "idle" Always Free VMs.** On free-tier accounts, a VM whose CPU stays under about 20% for 7 days can be stopped, and a lightly used site will be below that. The fix that keeps it at $0: upgrade the account to **Pay-As-You-Go**. Always Free resources stay free, and the idle reclaim no longer applies. Set a $1 budget alert in **Billing → Budgets** for peace of mind.
