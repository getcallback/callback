import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { preload } from "react-dom";
import { AppShell } from "@/components/app-shell";
import { RouteProgressHost } from "@/components/route-progress-host";
import { FollowTheme } from "@/components/theme";
import { LogoProvider } from "@/components/ui/tile";
import { Keys } from "@/components/window/keys";
import { MacWindow } from "@/components/window/window";
import { readLogos } from "@/lib/agent/server";
import { isWindow } from "@/lib/commands.mjs";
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
  themeColor: "#efece7",
};

// Before the first paint: the theme, and the same color for the browser's own bars.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('callback:theme');var s=t==='light'||t==='dark'?t:null;var d=s==='dark'||(!s&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d)document.documentElement.classList.add('dark');var m=document.querySelector('meta[name="theme-color"]');if(!m){m=document.createElement('meta');m.setAttribute('name','theme-color');document.head.appendChild(m);}m.setAttribute('content',d?'#22201e':'#efece7');}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const inWindow = isWindow((await headers()).get("user-agent"));
  // The same addresses as in globals.css, or a font is loaded twice.
  for (const weight of [400, 500, 600]) preload(`/api/cv-page/fonts/barlow-screen-${weight}.woff2?1`, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  return (
    <html lang="en" data-window={inWindow ? "mac" : undefined} suppressHydrationWarning>
      <body className="font-sans">
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <RouteProgressHost />
        <FollowTheme />
        <Keys />
        {inWindow && <MacWindow />}
        <LogoProvider value={await readLogos()}><AppShell inWindow={inWindow}>{children}</AppShell></LogoProvider>
      </body>
    </html>
  );
}
