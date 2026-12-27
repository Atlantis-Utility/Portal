import type { Metadata } from "next";
import { ToastProvider } from "@/lib/toast";
import { ConfirmProvider } from "@/lib/confirm";
import { Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { ThemeProvider } from "@/lib/theme-context";
import TooltipLayer from "@/components/ui/TooltipLayer";
import NativeAuthReturn from "@/components/native/NativeAuthReturn";

// The website's type (atlantisutility.com): Manrope for text, LINE Seed for
// headings and the wordmark. Self-hosted Latin subsets in ./fonts.
const manrope = localFont({
  variable: "--font-manrope",
  src: "./fonts/manrope-variable-latin.woff2",
  weight: "200 800",
  display: "swap",
});
const lineSeed = localFont({
  variable: "--font-line-seed",
  src: [
    { path: "./fonts/line-seed-jp-400-latin.woff2", weight: "400", style: "normal" },
    { path: "./fonts/line-seed-jp-700-latin.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
});
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Atlantis Portal",
  description: "Your business phone service in one place: calls, texts, voicemail, contacts and your team.",
};

// Runs before React hydrates to prevent flash of wrong theme
const themeScript = `(function(){try{var t=localStorage.getItem('theme');if(t==='dark')document.documentElement.classList.add('dark');}catch(e){}})();`;

// Inside the phone app (mobile/): draw edge to edge and let globals.css keep
// the pages clear of the notch and system bars. Does nothing in a browser.
const nativeScript = `(function(){try{var c=window.Capacitor;if(!c||!c.isNativePlatform||!c.isNativePlatform())return;var d=document.documentElement;d.classList.add('native-app');var m=document.querySelector('meta[name=viewport]');if(m&&m.content.indexOf('viewport-fit')<0)m.content+=', viewport-fit=cover';}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${manrope.variable} ${lineSeed.variable} ${geistMono.variable}`}>
      <body className="bg-canvas text-fg antialiased">
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: nativeScript }} />
        <ThemeProvider>
          <AuthProvider>
            <ToastProvider>
              <ConfirmProvider>{children}</ConfirmProvider>
              {/* Draws every data-tip in the app. Outside the pages on
                  purpose: one bubble, positioned against the window, so a
                  label can't be clipped by whatever scrolls around it. */}
              <TooltipLayer />
              <NativeAuthReturn />
            </ToastProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
