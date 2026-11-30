import type { Metadata, Viewport } from "next";
import { Geist, IBM_Plex_Mono } from "next/font/google";
import { TopBar } from "@/components/TopBar";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const plex = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  title: "AFTERBELL — six agents, one verified exit",
  description: "Six Hermes agents track the stock, the pool, and the USDG you could actually exit for on Robinhood Chain.",
  twitter: { card: "summary_large_image", site: "@afterbellagents", creator: "@afterbellagents" },
};
export const viewport: Viewport = { themeColor: "#000000", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${plex.variable}`}>
      <body>
        <a href="#main" className="skip">Skip to content</a>
        <TopBar />
        <main id="main">{children}</main>
      </body>
    </html>
  );
}
