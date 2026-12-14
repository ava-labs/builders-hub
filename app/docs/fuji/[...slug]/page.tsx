import { renderDocsPage } from "@/app/docs/render-docs-page";
import { fujiDocumentation } from "@/lib/source";
import { createMetadata } from "@/utils/metadata";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { type ReactElement } from "react";

export const dynamicParams = true;
export const revalidate = false;

// A Fuji copy exists only while the Fuji pin differs from Mainnet (utils/remote-content/pinned.mts). Without one, the
// URL opens the Mainnet page, so a Fuji link shared during a window still works afterwards.
function getFujiPage(slug: string[]) {
  const page = fujiDocumentation.getPage(slug);
  if (!page) redirect(`/docs/${slug.join("/")}`);
  return page;
}

export default async function Page(props: {
  params: Promise<{ slug: string[] }>;
}): Promise<ReactElement> {
  const params = await props.params;
  return renderDocsPage(getFujiPage(params.slug));
}

export async function generateStaticParams() {
  return fujiDocumentation.getPages().map((page) => ({
    slug: page.slugs,
  }));
}

export async function generateMetadata(props: {
  params: Promise<{ slug: string[] }>;
}): Promise<Metadata> {
  const params = await props.params;
  const page = getFujiPage(params.slug);

  const description =
    page.data.description ??
    "Developer documentation for everything related to the Avalanche ecosystem.";

  const imageParams = new URLSearchParams();
  imageParams.set("title", page.data.title || "Untitled");
  imageParams.set("description", description);

  const image = {
    alt: "Banner",
    url: `/api/og/docs/${params.slug[0]}?${imageParams.toString()}&v=2`,
    width: 1200,
    height: 630,
  };

  return createMetadata({
    title: page.data.title || "Untitled",
    description,
    // Search engines index the Mainnet page; the copy lives only during a Fuji window.
    robots: { index: false, follow: true },
    openGraph: {
      url: page.url,
      images: image,
    },
    twitter: {
      images: image,
    },
  });
}
