/** Public site configuration (safe for the browser). */
export const SITE = {
  name: "AFTERBELL",
  xUrl: process.env.NEXT_PUBLIC_X_URL || "https://x.com/afterbellagents",
  /** Public source repository; leave unset while the repo is private so the site never links a 404. */
  githubUrl: process.env.NEXT_PUBLIC_GITHUB_URL || "",
  /** Community token. Shown with a copy button in the header and footer. */
  token: {
    ticker: "$AFTERBELL",
    ca: process.env.NEXT_PUBLIC_TOKEN_CA || "0x182bceb4b81a004b3b1283c1cc058ac44dc3b3dc",
  },
  hermesUrl: "https://hermes-agent.nousresearch.com/docs",
  explorer: "https://robinhoodchain.blockscout.com",
};
