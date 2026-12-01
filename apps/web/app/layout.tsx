import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { StoreProvider } from "@/lib/store";
import { serverApi } from "@/lib/api";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { ConfirmProvider } from "@/components/ConfirmDialog";
import NavProgress from "@/components/NavProgress";

export const metadata: Metadata = {
  title: "Athleap | Branded sportswear and sneakers in the UAE",
  description: "Shop branded shoes, jackets and clothing from trusted sellers across the UAE.",
};

// The menus show live categories, so the layout is built per request.
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // If the API is down the pages still load; the category menus are just empty.
  const categories = await serverApi.catalog.categories().catch(() => []);
  const strips = (await serverApi.banners().catch(() => [])).filter((b) => b.placement === "STRIP");
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          <StoreProvider>
            <ConfirmProvider>
              <NavProgress />
              {strips[0] && (
                <div className="strip">
                  {strips[0].title}
                  {strips[0].linkUrl && <a href={strips[0].linkUrl}>{strips[0].linkLabel || "Shop now"}</a>}
                </div>
              )}
              <Header categories={categories} />
              <main>{children}</main>
              <Footer categories={categories} />
            </ConfirmProvider>
          </StoreProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
