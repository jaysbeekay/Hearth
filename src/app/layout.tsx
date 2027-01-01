import type { Metadata, Viewport } from "next";
// #953 — Fraunces for the wordmark and page titles, bundled with the app
// (no Google Fonts request), so it works offline and under the CSP.
import "@fontsource-variable/fraunces";
import "./globals.css";
import { PhoneTextSize } from "@/components/PhoneTextSize";
import { bannerClass } from "@/lib/ui";

export const metadata: Metadata = {
  title: { default: "Hearth", template: "%s · Hearth" },
  description: "Household management: contracts, warranties, travel, properties, and more.",
  manifest: "/manifest.json",
  icons: {
    icon: "/icon.svg",
    apple: "/icon.svg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Hearth",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // iOS only reports the safe-area insets the layout pads for with this (#783).
  viewportFit: "cover",
  // Browser/OS chrome matches the page background in each theme (#408).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f4" },
    { media: "(prefers-color-scheme: dark)", color: "#141414" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        {/* Form buttons stay disabled until the page's script runs (#609), so
            say why when it never will. */}
        <noscript>
          <p role="status" className={bannerClass("warning", "m-4")}>
            Hearth needs JavaScript. Turn it on to save changes; buttons stay disabled until you do.
          </p>
        </noscript>
        <PhoneTextSize />
        {children}
      </body>
    </html>
  );
}
