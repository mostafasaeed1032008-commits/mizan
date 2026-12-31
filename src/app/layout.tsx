import type { Metadata, Viewport } from "next";
import { Alexandria, Amiri, Amiri_Quran, Aref_Ruqaa, Tajawal } from "next/font/google";
import "./globals.css";
import "./mizan.css";
import "./soft-design.css";

const display = Alexandria({
  subsets: ["arabic", "latin"],
  weight: ["200", "300", "400", "500", "600", "700", "800", "900"],
  variable: "--font-cairo",
  display: "swap",
});

const tajawal = Tajawal({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700"],
  variable: "--font-tajawal",
  display: "swap",
});

const amiri = Amiri({
  subsets: ["arabic"],
  weight: ["400", "700"],
  variable: "--font-amiri",
  display: "swap",
});

const amiriQuran = Amiri_Quran({
  subsets: ["arabic"],
  weight: ["400"],
  variable: "--font-quran",
  display: "swap",
});

const arefRuqaa = Aref_Ruqaa({
  subsets: ["arabic"],
  weight: ["400", "700"],
  variable: "--font-aref",
  display: "swap",
});

export const metadata: Metadata = {
  title: "ميزان | نظام المذاكرة الفردية والانضباط اليومي",
  description:
    "تطبيق ميزان العربي لتنظيم البلوكات الخمسة المرتبطة بمواقيت الصلاة وتتبع ساعات المذاكرة الفردية والعادات اليومية.",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0C1714",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ar"
      dir="rtl"
      data-theme="dark"
      className={`${display.variable} ${tajawal.variable} ${amiri.variable} ${amiriQuran.variable} ${arefRuqaa.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {children}
      </body>
    </html>
  );
}
