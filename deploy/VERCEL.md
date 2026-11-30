# Public site on Vercel, engine on your Mac

```
afterbellagents.xyz        → Vercel (free)           the public site: always up
app.afterbellagents.xyz    → Cloudflare tunnel → Mac  login, analysis, watches, payments, six agents
```

- The public pages get their live data (latest run, six-agent proof, run count, status) from the engine at `app.afterbellagents.xyz/api/public/state`.
- If the Mac is off, the site keeps working: it shows the last verified state from `data/site-snapshot.json` and says the engine is offline.
- `/app` links on the public site send visitors to `app.afterbellagents.xyz`. Market data and the replay work on Vercel directly.

## 1. Domain DNS in Cloudflare (once)

Follow steps 1–2 of `deploy/mac/README.md`: add `afterbellagents.xyz` to a free Cloudflare account and switch the nameservers at your registrar. The Mac's tunnel needs Cloudflare DNS; Vercel works fine with it.

## 2. Engine at app.afterbellagents.xyz (once, on the Mac)

Step 3 of `deploy/mac/README.md` creates the tunnel and routes `app.afterbellagents.xyz` to the Mac. Check it:

```bash
curl -s https://app.afterbellagents.xyz/api/public/state | head -c 200
```

## 3. Vercel project (once)

1. Sign in at [vercel.com](https://vercel.com) with GitHub, choose **Add New → Project**, and import `bakixdo/afterbell`. Allow Vercel's GitHub app to access the repo.
2. Framework: Next.js (detected). Leave the build settings at their defaults.
3. **Environment variables** (Production):

   | Name | Value |
   |---|---|
   | `AFTERBELL_ENGINE_URL` | `https://app.afterbellagents.xyz` |
   | `NEXT_PUBLIC_APP_URL` | `https://app.afterbellagents.xyz` |
   | `NEXT_PUBLIC_X_URL` | `https://x.com/afterbellagents` |
   | `NEXT_PUBLIC_GITHUB_URL` | *(only if the repo is public)* `https://github.com/bakixdo/afterbell` |

   Do **not** add the Privy secret, the Anthropic key or any wallet key. The public site needs none of them.
4. **Deploy**.

## 4. Point the domain at Vercel

1. In the Vercel project, go to **Settings → Domains** and add `afterbellagents.xyz`, then `www.afterbellagents.xyz`. Vercel shows the DNS records it wants.
2. In Cloudflare, go to **DNS → Records** and add them with the proxy set to **DNS only** (grey cloud), as Vercel recommends:

   | Type | Name | Content |
   |---|---|---|
   | A | `@` | `76.76.21.21` (or the value Vercel shows) |
   | CNAME | `www` | `cname.vercel-dns.com` |

   Leave the `app` record the tunnel created as it is (orange cloud).
3. Wait for Vercel to show the domain as **Valid**. It issues the HTTPS certificate itself.

## 5. Check

- `https://afterbellagents.xyz` shows the "Verify it yourself" strip with live numbers.
- **Launch app** opens `https://app.afterbellagents.xyz/app`, and login works. Privy must list `https://app.afterbellagents.xyz` under Allowed domains.
- Turn the Mac off (or run `bash deploy/mac/uninstall.sh`): the site stays up and says the engine is offline.

## Keeping the offline snapshot fresh

The fallback is whatever `data/site-snapshot.json` holds in the last deploy. After notable runs:

```bash
npm run site:snapshot && git add data/site-snapshot.json && git commit -m "Refresh site snapshot" && git push
```

Vercel redeploys automatically on every push.
