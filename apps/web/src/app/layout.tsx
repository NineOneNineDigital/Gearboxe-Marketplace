import { ToastContainer } from "@/components/ui/toast-container";
import { ConvexClientProvider } from "@/lib/convex-provider";
import { ClerkProvider } from "@clerk/nextjs";
import "@workspace/design-tokens/css";
import type { Metadata } from "next";
import { Azeret_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { absoluteUrl, appOrigin } from "@/lib/seo";
import "./global.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

const azeret = Azeret_Mono({
  subsets: ["latin"],
  variable: "--font-azeret-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: appOrigin(),
  title: "Gearboxe Market",
  description:
    "Browse private-party vehicles across the U.S. Search by ZIP to see what's nearby. Availability varies by location.",
  openGraph: {
    title: "Gearboxe Market", description: "Browse private-party vehicles across the U.S. Search by ZIP to see what's nearby. Availability varies by location.",
    type: "website", siteName: "Gearboxe", url: absoluteUrl("/"),
    images: [{ url: absoluteUrl("/opengraph-image"), width: 1200, height: 630 }],
  },
  twitter: { card: "summary_large_image", title: "Gearboxe Market", description: "Browse private-party vehicles across the U.S. Search by ZIP to see what's nearby. Availability varies by location.", images: [absoluteUrl("/opengraph-image")] },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider
      signInFallbackRedirectUrl="/myAccount"
      signUpFallbackRedirectUrl="/myAccount"
    >
      <html lang="en">
        <body className={`${jakarta.variable} ${azeret.variable} antialiased`}>
          <ConvexClientProvider>
            {children}
            <ToastContainer />
          </ConvexClientProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
