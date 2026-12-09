"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { ChevronDown } from "lucide-react";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import { useIsMobile } from "@/hooks/use-mobile";
import { toMainDocsPath } from "@/lib/docs/fuji-route";
import {
  documentationOptions,
  apiReferenceOptions,
  nodesOptions,
  toolingOptions,
  acpsOptions,
} from "./docs-nav-config";

const tabs = [
  {
    label: "Network",
    href: "/docs/primary-network",
    items: documentationOptions,
    pathMatch: (path: string) =>
      path === "/docs/primary-network" ||
      path === "/docs" ||
      (path.startsWith("/docs/") &&
        !path.startsWith("/docs/api-reference") &&
        !path.startsWith("/docs/rpcs") &&
        !path.startsWith("/docs/nodes") &&
        !path.startsWith("/docs/tooling") &&
        !path.startsWith("/docs/acps")),
  },
  {
    label: "Nodes",
    href: "/docs/nodes",
    items: nodesOptions,
    pathMatch: (path: string) => path.startsWith("/docs/rpcs") || path.startsWith("/docs/nodes"),
  },
  {
    label: "APIs",
    href: "/docs/api-reference/data-api",
    items: apiReferenceOptions,
    pathMatch: (path: string) => path.startsWith("/docs/api-reference"),
  },
  {
    label: "Tools",
    href: "/docs/tooling/avalanche-sdk",
    items: toolingOptions,
    pathMatch: (path: string) => path.startsWith("/docs/tooling"),
  },
  {
    label: "ACPs",
    href: "/docs/acps",
    items: acpsOptions,
    pathMatch: (path: string) => path.startsWith("/docs/acps"),
  },
];

export function DocsSubNav() {
  const pathname = usePathname();
  const isMobile = useIsMobile();

  return (
    <div
      className="fixed z-[30] w-full border-b border-zinc-200 bg-white/85 backdrop-blur-[12px] dark:border-zinc-800 dark:bg-zinc-950/85"
      id="docs-subnav"
      style={{ top: "calc(var(--fd-banner-height, 0px) + 3.5rem)" }}
    >
      <div className="flex h-12 items-center gap-1 lg:gap-2 overflow-x-auto relative pl-8 pr-4 md:pl-16 md:pr-4 justify-start">
        {tabs.map((tab) => {
          const isActive = tab.pathMatch(toMainDocsPath(pathname));
          const hasItems = tab.items && tab.items.length > 0;

          // Only show chevron if has items AND NOT mobile
          const showChevron = hasItems && !isMobile;

          const LinkContent = (
            <span className="flex items-center gap-1">
              {tab.label}
              {showChevron && (
                <ChevronDown className="h-3 w-3 transition-transform duration-200 group-data-[state=open]:rotate-180" />
              )}
            </span>
          );

          const LinkElement = (
            <Link
              key={tab.href}
              href={tab.href}
              data-active={isActive ? "true" : undefined}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "text-sm font-medium whitespace-nowrap px-3 py-2 transition-all docs-subnav-link group",
                isActive
                  ? "text-zinc-900 dark:text-zinc-50"
                  : "text-zinc-600 dark:text-zinc-300"
              )}
            >
              {LinkContent}
            </Link>
          );

          // If mobile, or no items, just render the link without hover card
          if (hasItems && !isMobile) {
            return (
              <HoverCard key={tab.href} openDelay={100} closeDelay={200}>
                <HoverCardTrigger asChild>{LinkElement}</HoverCardTrigger>
                <HoverCardContent
                  className="w-80 rounded-none border-zinc-200 bg-white shadow-[0_12px_24px_-12px_rgb(0_0_0_/_0.15)] dark:border-zinc-800 dark:bg-zinc-950"
                  align="start"
                >
                  <div className="grid gap-2">
                    {tab.items?.map((item) => (
                      <Link
                        key={item.url}
                        href={item.url}
                        className="flex items-start gap-2 rounded-none p-2 transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900"
                      >
                        <div className="mt-0.5 text-muted-foreground">
                          {item.icon}
                        </div>
                        <div className="grid gap-0.5">
                          <p className="text-sm font-medium leading-none flex items-center gap-1.5">
                            {item.title}
                            {item.badge && (
                              <span className={cn(
                                "inline-flex items-center rounded-sm px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wide text-white ring-1",
                                item.badge === 'Deprecated'
                                  ? "bg-zinc-500 shadow-[0_1px_3px_rgba(113,113,122,0.4)] ring-zinc-400/50"
                                  : "bg-red-500 shadow-[0_1px_3px_rgba(239,68,68,0.4)] ring-red-400/50"
                              )} style={{ fontStyle: 'italic', letterSpacing: '0.05em' }}>
                                {item.badge}
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground line-clamp-2">
                            {item.description}
                          </p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </HoverCardContent>
              </HoverCard>
            );
          }

          return LinkElement;
        })}
      </div>
    </div>
  );
}
