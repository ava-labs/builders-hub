import { TransactionLifecycle } from "@/components/sae/TransactionLifecycle";
import { FirewoodPage } from "@/components/firewood/FirewoodPage";
import { ValidatorFlowExplainer } from "@/components/validator-flow/ValidatorFlowExplainer";
import { StaircaseFigure } from "@/components/epoched-view/StaircaseFigure";
import { HeightsRuler } from "@/components/epoched-view/HeightsRuler";
import StateGrowthChart from "@/components/content-design/state-growth-chart";
import { BackToTop } from "@/components/ui/back-to-top";
import { Feedback } from "@/components/ui/feedback";
import { SidebarActions } from "@/components/ui/sidebar-actions";
import { ApiDeprecationNotice } from "@/components/api/api-deprecation-notice";
import { CChainAPIPage, DataAPIPage, MetricsAPIPage, PChainAPIPage, VerificationAPIPage, XChainAPIPage } from "@/components/api/api-pages";
import AddNetworkButtonInline from "@/components/client/AddNetworkButtonInline";
import { getApiDeprecation } from "@/lib/api-deprecations";
import type { Page } from "@/lib/source";
import { sharedMDXComponents } from "@/components/mdx/shared-components";
import { DocsCallout } from "@/components/docs-book/callout";
import { ColorKeyToggle } from "@/components/docs-book/color-key-toggle";
import { Figure } from "@/components/docs-book/figure";
import { ReleaseSwitch } from "@/components/docs-book/release-switch";
import { RewardRoutesFigure } from "@/components/docs-book/reward-routes-figure";
import { docsFigures } from "@/components/docs-book/figures";
import { Term } from "@/components/docs-book/term";
import { File, Files, Folder } from "fumadocs-ui/components/files";
import { Tabs } from "fumadocs-ui/components/tabs";
import defaultComponents from "fumadocs-ui/mdx";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/page";
import type { MDXComponents } from "mdx/types";
import posthog from "posthog-js";
import { type ComponentProps, type ReactElement, type ReactNode } from "react";

/**
 * The body of a docs page, shared by the docs route and the route of the Fuji copies (app/docs/fuji), so a copy
 * shows the same page as its Mainnet page. The page actions and the feedback block use the page's own URL.
 */
export async function renderDocsPage(page: Page): Promise<ReactElement> {
  const { body: MDX, toc } = await page.data.load();
  const apiDeprecation = getApiDeprecation(page.slugs);
  // Use page.path which contains the actual file path relative to collection root
  // (e.g., "tooling/avalanche-sdk/index.mdx" for an index file)
  // This correctly handles both regular .mdx files and index.mdx files
  const path = `content/docs/${page.path}`;

  // Use custom edit URL if provided in frontmatter, otherwise use default path
  const editUrl =
    (page.data.edit_url as string) ||
    `https://github.com/ava-labs/builders-hub/edit/master/${path}`;

  return (
    <DocsPage
      toc={toc}
      full={page.data.full}
      tableOfContent={{
        style: "clerk",
        single: false,
        footer: (
          <>
        <SidebarActions
          editUrl={editUrl}
          title={(page.data.title as string) || "Untitled"}
          pagePath={page.url}
          pageType="docs"
        />
            <ColorKeyToggle />
            <BackToTop />
          </>
        ),
      }}
      // Below 1280px the TOC rail is hidden, so the popover carries the color key too. Only with headings:
      // a footer alone makes fumadocs show the popover bar on a page with no headings.
      tableOfContentPopover={toc.length > 0 ? { footer: <ColorKeyToggle /> } : undefined}
    >
      <DocsTitle>{page.data.title || "Untitled"}</DocsTitle>
      {page.data.description && (
        <DocsDescription>{page.data.description}</DocsDescription>
      )}
      {page.data.release && <ReleaseSwitch release={page.data.release} pageUrl={page.url} />}
      <DocsBody className="text-fd-foreground/80">
        {apiDeprecation && <ApiDeprecationNotice deprecation={apiDeprecation} />}
        <MDX
          components={{
            ...(() => {
              const { h1, h2, h3, h4, h5, h6, img, ...restComponents } = defaultComponents;
              return restComponents;
            })(),
            ...((await import("lucide-react")) as unknown as MDXComponents),
            ...sharedMDXComponents,
            Callout: DocsCallout,
            Figure,
            Term,
            RewardRoutesFigure,
            ...docsFigures,
            // Fix srcset -> srcSet for React 19 compatibility
            img: (props: any) => {
              const { srcset, ...imgProps } = props;
              // eslint-disable-next-line jsx-a11y/alt-text, @next/next/no-img-element
              return <img {...imgProps} {...(srcset && { srcSet: srcset })} />;
            },
            InstallTabs: ({
              items,
              children,
            }: {
              items: string[];
              children: ReactNode;
            }) => (
              <Tabs items={items} style={{ padding: '15px'}} id="package-manager">
                {children}
              </Tabs>
            ),
            StateGrowthChart,
            TransactionLifecycle,
            FirewoodPage,
            ValidatorFlowExplainer,
            StaircaseFigure,
            HeightsRuler,
            AddNetworkButtonInline,
            File,
            Folder,
            Files,
            APIPage: (props: any) => {
              // Determine which API instance to use based on document path
              const document = props.document || '';
              const isMetricsApi = document.includes('popsicle.json');
              const isPChainApi = document.includes('platformvm.yaml');
              const isCChainApi = document.includes('coreth.yaml');
              const isXChainApi = document.includes('xchain.yaml');
              const isVerificationApi = document.includes('verification.json');

              if (isPChainApi) {
                return <PChainAPIPage {...props} />;
              } else if (isCChainApi) {
                return <CChainAPIPage {...props} />;
              } else if (isXChainApi) {
                return <XChainAPIPage {...props} />;
              } else if (isMetricsApi) {
                return <MetricsAPIPage {...props} />;
              } else if (isVerificationApi) {
                return <VerificationAPIPage {...props} />;
              } else {
                return <DataAPIPage {...props} />;
              }
            },
            blockquote: (props: ComponentProps<"blockquote">) => (
              <DocsCallout art={false}>{props.children}</DocsCallout>
            ),
          }}
        />
      </DocsBody>
      <Feedback
        path={path}
        title={page.data.title || "Untitled"}
        pagePath={page.url}
        onRateAction={async (url, feedback) => {
          "use server";
          await posthog.capture("on_rate_document", feedback);
        }}
      />
    </DocsPage>
  );
}
