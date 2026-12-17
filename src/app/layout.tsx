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

const description =
  "A free, unofficial collection tracker and team builder for Another Eden. Record your characters, plan teams and share them with other players.";
const cardTitle =
  "EdenForge · Another Eden collection tracker and team builder";

export const metadata: Metadata = {
  // Absolute address for the card image. A preview build links to its own address, production to the public one.
  metadataBase: new URL(
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "https://edenforge.vercel.app",
  ),
  title: "EdenForge · Character Collection",
  description,
  openGraph: {
    type: "website",
    siteName: "EdenForge",
    title: cardTitle,
    description,
    locale: "en_US",
  },
  twitter: { card: "summary_large_image", title: cardTitle, description },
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
