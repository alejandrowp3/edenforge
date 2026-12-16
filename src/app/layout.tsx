import type { Metadata, Viewport } from "next";
import { Marcellus, Source_Sans_3 } from "next/font/google";
import { Providers } from "../components/providers";
import { viewAttributeScript } from "../features/collection/view-attribute";
import "./globals.css";

// Marcellus has a single regular weight: hierarchy comes from size, colour and spacing, never synthetic bold.
const serif = Marcellus({
  subsets: ["latin"],
  weight: "400",
  display: "swap",
  variable: "--font-ef-serif",
});
const sans = Source_Sans_3({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-ef-sans",
});

export const metadata: Metadata = {
  title: "EdenForge · Character Collection",
  description: "Track and share your Another Eden character collection.",
  manifest: "/brand/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: "/brand/apple-touch-icon-180.png",
  },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFEFB" },
    { media: "(prefers-color-scheme: dark)", color: "#142636" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${serif.variable} ${sans.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Before the first paint: the Collection placeholder takes the reader's saved view (view-attribute.ts). */}
        <script dangerouslySetInnerHTML={{ __html: viewAttributeScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
