import type { Specialist } from "@/lib/agents/types";

type P = { className?: string; size?: number };
const S = ({ children, size = 18, className }: P & { children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    {children}
  </svg>
);

/* specialists */
export const IconPair = (p: P) => <S {...p}><circle cx="7" cy="12" r="3.5" /><circle cx="17" cy="12" r="3.5" /><path d="M10.5 12h3" /></S>;
export const IconStock = (p: P) => <S {...p}><path d="M6 4v16M12 7v12M18 3v14" /><rect x="4.5" y="8" width="3" height="7" rx=".6" /><rect x="10.5" y="10" width="3" height="5" rx=".6" /><rect x="16.5" y="6" width="3" height="6" rx=".6" /></S>;
export const IconFlow = (p: P) => <S {...p}><path d="M3 8h13l-3-3M21 16H8l3 3" /></S>;
export const IconExit = (p: P) => <S {...p}><path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5" /><path d="M14 8l4 4-4 4M18 12H9" /></S>;
export const IconReplay = (p: P) => <S {...p}><path d="M4 12a8 8 0 1 0 2.5-5.8" /><path d="M4 4v4h4" /><path d="M12 8v4l3 2" /></S>;
export const IconVerifier = (p: P) => <S {...p}><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z" /><path d="M9 12l2 2 4-4" /></S>;

export const SPECIALIST_ICON: Record<Specialist, (p: P) => React.ReactElement> = {
  pair: IconPair, stock: IconStock, flow: IconFlow, exit: IconExit, replay: IconReplay, verifier: IconVerifier,
};
export const SPECIALIST_COLOR: Record<Specialist, string> = {
  pair: "#8fb7ff", stock: "#7ee2b8", flow: "#c9a7ff", exit: "#d8b66e", replay: "#7fd6e8", verifier: "#f0f0f2",
};

/* navigation */
export const IconDashboard = (p: P) => <S {...p}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="4.5" rx="1.5" /><rect x="13.5" y="11" width="7" height="9.5" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /></S>;
export const IconAnalyze = (p: P) => <S {...p}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2M8 11h6M11 8v6" /></S>;
export const IconMarkets = (p: P) => <S {...p}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></S>;
export const IconRuns = (p: P) => <S {...p}><path d="M4 6h10M4 12h16M4 18h7" /><circle cx="18" cy="6" r="2" /><circle cx="15" cy="18" r="2" /></S>;
export const IconAgents = (p: P) => <S {...p}><circle cx="12" cy="5" r="2.2" /><circle cx="5" cy="18" r="2.2" /><circle cx="19" cy="18" r="2.2" /><path d="M12 7.2v4.3M12 11.5L6.6 16.3M12 11.5l5.4 4.8" /></S>;
export const IconWatch = (p: P) => <S {...p}><path d="M6 15V10a6 6 0 0 1 12 0v5l2 2.5H4L6 15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></S>;
export const IconInbox = (p: P) => <S {...p}><path d="M3 13l2.5-8h13L21 13v6H3v-6z" /><path d="M3 13h5l1.5 2.5h5L16 13h5" /></S>;
export const IconBook = (p: P) => <S {...p}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15z" /><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5" /></S>;
export const IconBolt = (p: P) => <S {...p}><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" /></S>;
export const IconLock = (p: P) => <S {...p}><rect x="4.5" y="10.5" width="15" height="10" rx="2" /><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" /></S>;
export const IconClock = (p: P) => <S {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></S>;
export const IconChain = (p: P) => <S {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L12 6.3" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></S>;
export const IconLogout = (p: P) => <S {...p}><path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10" /></S>;

/** X (formerly Twitter) logo, from Simple Icons (CC0). */
export const XLogo = ({ size = 15 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
    <path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
  </svg>
);
