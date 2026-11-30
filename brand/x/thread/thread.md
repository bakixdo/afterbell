# AFTERBELL launch thread

Post 1 carries `post-1.png`; post 7 carries `post-end.png`. No price figures, by design.

---

**1/** [image: post-1.png]

Your wallet shows what your Robinhood Chain token is worth.

The market pays something else.

Fees, price impact and stale marks sit in between, and no wallet shows you that gap.

So we built AFTERBELL. 🧵

---

**2/**

Paste a Robinhood Chain token (or its pool) and your size.

AFTERBELL pins one mainnet block, reads the pool, the paired Stock Token and its Chainlink feed, quotes every route into USDG, and simulates the sale against the real pools.

You get one answer: the real exit.

---

**3/**

Six AI agents do the work, each one its own Hermes Agent process on Claude Opus 5.5:

Pair: finds the pool
Stock: reads the stock
Flow: tracks what moved
Exit: simulates the sell
Replay: rebuilds the week
Verifier: checks every number

---

**4/**

The agents never do the math.

Prices, routes and arithmetic are deterministic code. Every factual sentence has to cite on-chain evidence, and the Verifier re-checks identity, timestamps, simulation and arithmetic before anything is published.

---

**5/**

Don't trust us. Check us.

Every report links its pinned block, the contracts it read and the transactions behind it. Open any of them on the Robinhood Chain explorer and verify the result yourself.

---

**6/**

Want to know when your exit drops?

A watch re-quotes your exit every few minutes and alerts you below your floor.

Payments go through a contract whose source is published and verified as an exact match. It can only take the listed price, once.

---

**7/** [image: post-end.png]

Paste a token. Get the real exit.

afterbellagents.xyz

Not financial advice: a verified estimate at a specific block, not a guarantee.
