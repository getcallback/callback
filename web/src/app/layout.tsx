import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { AppShell } from "@/components/app-shell";
import { RouteProgressHost } from "@/components/route-progress-host";
import { FollowTheme } from "@/components/theme";
import { LogoProvider } from "@/components/ui/tile";
import { readLogos } from "@/lib/agent/server";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Callback", template: "%s | Callback" },
  description: "Your talent agent for software and AI jobs.",
  appleWebApp: { capable: true, title: "Callback" },
  // Dark Reader rewrites styles before React starts, which breaks the first paint. The app has its own dark theme.
  other: { "darkreader-lock": "1" },
};

export const viewport: Viewport = {
  // globals.css keeps what is pressed or read clear of a phone's camera and of the line at its foot (env(safe-area-inset-*)).
  viewportFit: "cover",
  // THEME_SCRIPT puts the real theme's color here before the first paint.
  themeColor: "#f2f4f2",
};

// Before the first paint: the theme, and the same color for the browser's own bars.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('callback:theme');var s=t==='light'||t==='dark'?t:null;var d=s==='dark'||(!s&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d)document.documentElement.classList.add('dark');var m=document.querySelector('meta[name="theme-color"]');if(!m){m=document.createElement('meta');m.setAttribute('name','theme-color');document.head.appendChild(m);}m.setAttribute('content',d?'#0b0e0d':'#f2f4f2');}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans">
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <RouteProgressHost />
        <FollowTheme />
        <LogoProvider value={await readLogos()}><AppShell>{children}</AppShell></LogoProvider>
      </body>
    </html>
  );
}
