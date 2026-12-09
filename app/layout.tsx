import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "APC Studio", template: "%s · APC Studio" },
  description: "Agenda, novias, cotizaciones y pagos de APC Studio",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-MX">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
