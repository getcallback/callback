import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { AppShell } from "@/components/app-shell";
import { RouteProgressHost } from "@/components/route-progress-host";
import { ThemeProvider } from "@/components/theme-provider";
import { LogoProvider } from "@/components/ui/tile";
import { readLogos } from "@/lib/agent/server";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Callback", template: "%s | Callback" },
  description: "Your talent agent for software and AI jobs.",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Callback" },
  // Dark Reader rewrites styles before React starts, which breaks the first paint. The app has its own dark theme.
  other: { "darkreader-lock": "1" },
};

export const viewport: Viewport = {
  // viewport-fit=cover → env(safe-area-inset-*) become non-zero so the header can
  // sit flush under the notch / Dynamic Island.
  viewportFit: "cover",
  // Default (corrected to the real theme before paint by THEME_SCRIPT, then kept
  // in sync by the theme toggle). Dark flows seamlessly into the black island.
  themeColor: "#f2f4f2",
};

// Before paint: set the theme class AND tint the browser chrome (theme-color) to
// match — so Safari's status bar / URL bar unify with the header instead of a
// jarring light seam.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('callback:theme');var s=t==='light'||t==='dark'?t:null;var d=s==='dark'||(!s&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d)document.documentElement.classList.add('dark');var m=document.querySelector('meta[name="theme-color"]');if(!m){m=document.createElement('meta');m.setAttribute('name','theme-color');document.head.appendChild(m);}m.setAttribute('content',d?'#0b0e0d':'#f2f4f2');}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans">
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <RouteProgressHost />
        <ThemeProvider>
          <LogoProvider value={await readLogos()}><AppShell>{children}</AppShell></LogoProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
