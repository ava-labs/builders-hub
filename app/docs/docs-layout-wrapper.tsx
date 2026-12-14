'use client';

import { DocsLayout, type DocsLayoutProps } from 'fumadocs-ui/layouts/notebook';
import { FrameworkProvider, type Framework } from 'fumadocs-core/framework';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { DocsSubNav } from '@/components/navigation/docs-subnav';
import { DocsNavbarToggle } from '@/components/navigation/docs-navbar-toggle';
import { ForceMobileSidebar } from '@/components/navigation/force-mobile-sidebar';
import { NavbarDropdownInjector } from '@/components/navigation/navbar-dropdown-injector';
import { SidebarActive } from '@/components/docs-book/sidebar-active';
import { useIsMobile } from '@/hooks/use-mobile';
import { toMainDocsPath } from '@/lib/docs/fuji-route';
import {
  documentationOptions,
  apiReferenceOptions,
  nodesOptions,
  toolingOptions,
} from '@/components/navigation/docs-nav-config';

// fumadocs reads the URL to pick the part of the tree that the sidebar shows, its active row and the page footer. A Fuji
// copy's URL is in no page tree, so on a copy fumadocs gets its Mainnet page's URL.
function useMainDocsPathname(): string {
  return toMainDocsPath(usePathname());
}

function MainDocsFramework({ children }: { children: ReactNode }) {
  return (
    <FrameworkProvider
      usePathname={useMainDocsPathname}
      useRouter={useRouter}
      useParams={useParams}
      // fumadocs' own NextProvider (fumadocs-core/framework/next) passes these same components.
      Link={Link as Framework['Link']}
      Image={Image as Framework['Image']}
    >
      {children}
    </FrameworkProvider>
  );
}

interface DocsLayoutWrapperProps {
  children: ReactNode;
  documentationTree: any;
  apiReferenceTree: any;
  rpcsTree: any;
  toolingTree: any;
  acpsTree: any;
}

export function DocsLayoutWrapper({
  children,
  documentationTree,
  apiReferenceTree,
  rpcsTree,
  toolingTree,
  acpsTree,
}: DocsLayoutWrapperProps) {
  const pathname = usePathname();
  const isMobile = useIsMobile();
  // A Fuji copy (/docs/fuji/...) gets the docs section and page tree of its Mainnet page.
  const sectionPath = toMainDocsPath(pathname);
  const isFujiCopy = sectionPath !== pathname;

  // Add data attribute to body for CSS targeting
  useEffect(() => {
    // Set layout attribute for scoping styles
    if (pathname.startsWith('/docs')) {
      document.body.setAttribute('data-layout', 'docs');
    } else {
      document.body.removeAttribute('data-layout');
    }

    if (sectionPath.startsWith('/docs/tooling')) {
      document.body.setAttribute('data-docs-section', 'tooling');
    } else if (sectionPath.startsWith('/docs/acps')) {
      document.body.setAttribute('data-docs-section', 'acps');
    } else if (sectionPath.startsWith('/docs/api-reference')) {
      document.body.setAttribute('data-docs-section', 'api-reference');
    } else if (sectionPath.startsWith('/docs/rpcs') || sectionPath.startsWith('/docs/nodes')) {
      document.body.setAttribute('data-docs-section', 'nodes');
    } else if (sectionPath.startsWith('/docs')) {
      document.body.setAttribute('data-docs-section', 'documentation');
    }

    return () => {
      document.body.removeAttribute('data-docs-section');
      document.body.removeAttribute('data-layout');
    };
  }, [pathname]);

  // Determine which section we're in and get the appropriate tree
  let pageTree;
  let sidebarOptions: any = {};

  if (sectionPath.startsWith('/docs/api-reference')) {
    pageTree = apiReferenceTree;
    sidebarOptions = {
      tabs: apiReferenceOptions,
    };
  } else if (sectionPath.startsWith('/docs/rpcs') || sectionPath.startsWith('/docs/nodes')) {
    pageTree = rpcsTree;
    sidebarOptions = {
      tabs: nodesOptions,
    };
  } else if (sectionPath.startsWith('/docs/tooling')) {
    pageTree = toolingTree;
    sidebarOptions = {
      tabs: toolingOptions,
    };
  } else if (sectionPath.startsWith('/docs/acps')) {
    pageTree = acpsTree;
    // No hamburger menu for ACPs - explicitly disable tabs
    sidebarOptions = {
      tabs: false,
    };
  } else {
    pageTree = documentationTree;
    sidebarOptions = {
      tabs: documentationOptions,
    };
  }

  const docsOptions: DocsLayoutProps = {
    tree: pageTree,
    nav: {
      enabled: false,
    },
    // Disable fumadocs search toggle - we use our own search in the main header
    searchToggle: {
      enabled: false,
    },
    // Disable fumadocs theme switch - we use our own in the main header
    themeSwitch: {
      enabled: false,
    },
    sidebar: {
      tabs: isMobile ? sidebarOptions.tabs : false,
      side: 'left', // Open sidebar from left on mobile
    } as any,
  };

  const layout = (
    <DocsLayout {...docsOptions}>
      {children}
    </DocsLayout>
  );

  return (
    <div data-route-layout="docs">
      <NavbarDropdownInjector />
      <ForceMobileSidebar />
      <DocsNavbarToggle />
      <DocsSubNav />
      <SidebarActive />
      {isFujiCopy ? <MainDocsFramework>{layout}</MainDocsFramework> : layout}
    </div>
  );
}
