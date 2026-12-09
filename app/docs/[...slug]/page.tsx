import { renderDocsPage } from "@/app/docs/render-docs-page";
import { documentation } from "@/lib/source";
import { createMetadata } from "@/utils/metadata";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { type ReactElement } from "react";

export const dynamicParams = true;
export const revalidate = false;

export default async function Page(props: {
  params: Promise<{ slug: string[] }>;
}): Promise<ReactElement> {
  const params = await props.params;
  const page = documentation.getPage(params.slug);

  if (!page) notFound();

  return renderDocsPage(page);
}

export async function generateStaticParams() {
  return documentation.getPages().map((page) => ({
    slug: page.slugs,
  }));
}

export async function generateMetadata(props: {
  params: Promise<{ slug: string[] }>;
}): Promise<Metadata> {
  const params = await props.params;
  const page = documentation.getPage(params.slug);

  if (!page) notFound();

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
    openGraph: {
      url: `/docs/${page.slugs.join("/")}`,
      images: image,
    },
    twitter: {
      images: image,
    },
  });
}
