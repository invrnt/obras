import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist, Literata } from "next/font/google";

import { AppBoot } from "@/components/public/app/app-boot";
import { APP_NAME } from "@/lib/constants";

import "./globals.css";
import "./ensayo.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const display = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["600", "700", "800"],
});

const script = Literata({
  variable: "--font-script",
  subsets: ["latin"],
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  applicationName: APP_NAME,
  title: APP_NAME,
  description: "Guiones internos para actores y panel simple de administración.",
  manifest: "/manifest.webmanifest",
  formatDetection: {
    telephone: false,
  },
  icons: {
    shortcut: "/favicon.ico",
    apple: "/apple-icon",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: APP_NAME,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#6f1d1b",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`${geistSans.variable} ${display.variable} ${script.variable}`}>
      <body>
        {children}
        <AppBoot />
      </body>
    </html>
  );
}
