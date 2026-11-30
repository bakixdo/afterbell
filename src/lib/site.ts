/** Public site configuration (safe for the browser). */
export const SITE = {
  name: "AFTERBELL",
  xUrl: process.env.NEXT_PUBLIC_X_URL || "https://x.com/afterbellagents",
  /** Public source repository; leave unset while the repo is private so the site never links a 404. */
  githubUrl: process.env.NEXT_PUBLIC_GITHUB_URL || "",
  hermesUrl: "https://hermes-agent.nousresearch.com/docs",
  explorer: "https://robinhoodchain.blockscout.com",
};
