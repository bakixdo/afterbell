# Host AFTERBELL on this Mac ($0)

The Mac runs the site, the worker and the six agents, and a free Cloudflare quick tunnel gives it a public HTTPS address. You don't need an account or a domain.

## Two commands, one time

```bash
# 1. Cloudflare's tunnel program (official release)
mkdir -p ~/.afterbell/bin && curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz | tar -xz -C ~/.afterbell/bin && ~/.afterbell/bin/cloudflared --version

# 2. Start everything as background services (start at login, restart on crash)
cd ~/Desktop/projects/NewProjects/AFTERBELL && bash deploy/mac/install.sh
```

About 30 seconds later, a macOS notification titled **"AFTERBELL is live"** shows your public address. You can also print it with `cat var/public-url.txt`.

## Use your own domain: the app at app.afterbellagents.xyz (the public site runs on Vercel, see deploy/VERCEL.md)

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com), choose **Add a domain**, enter `afterbellagents.xyz`, pick the **Free** plan.
2. Cloudflare shows two nameservers. At the registrar where you bought the domain, replace its nameservers with those two. It usually goes live within an hour, sometimes up to 24 hours.
3. On this Mac:
   ```bash
   ~/.afterbell/bin/cloudflared tunnel login          # opens the browser: pick afterbellagents.xyz
   ~/.afterbell/bin/cloudflared tunnel create afterbell
   ~/.afterbell/bin/cloudflared tunnel route dns afterbell app.afterbellagents.xyz
   cd ~/Desktop/projects/NewProjects/AFTERBELL
   printf 'AFTERBELL_TUNNEL=afterbell\nAFTERBELL_PUBLIC_URL=https://app.afterbellagents.xyz\nAFTERBELL_SITE_URL=https://afterbellagents.xyz\n' >> .env.local
   bash deploy/mac/install.sh
   ```
4. In the Privy dashboard, go to **Configuration → App settings → Allowed domains** and add `https://app.afterbellagents.xyz`.

From then on the app is always at **https://app.afterbellagents.xyz**, including after reboots.

## Good to know

- **Keep the lid open and the Mac on power.** `caffeinate` stops it from sleeping, but closing the lid still puts it to sleep.
- **The address changes whenever the tunnel restarts,** for example after a reboot or a network drop. The tunnel updates the site's settings automatically, but any link you shared, such as your X bio, would need updating. A permanent address needs a free Cloudflare account plus a domain (about $10 a year).
- **Logs** are in `var/logs/` (`web.log`, `worker.log`, `tunnel.log`).
- **Backups:** every night at 03:15 to `var/backups/`, keeping 14 days.
- **After pulling new code,** run `bash deploy/mac/install.sh` again.
- **To stop hosting,** run `bash deploy/mac/uninstall.sh`. Your data in `var/` is kept.
