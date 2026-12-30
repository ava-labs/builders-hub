'use client';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import dynamic from 'next/dynamic';
import { Fragment } from 'react';
import { useBreadcrumbs } from '@/hooks/use-breadcrumbs';
import { pathToBreadcrumb } from './breadcrumbs-mapping';
import { HelpCircle, Gamepad2, Book, Bug, Code2, FileCode, MessageCircle, RotateCcw } from 'lucide-react';
import { usePathname } from 'next/navigation';
import newGithubIssueUrl from 'new-github-issue-url';
import Link from 'next/link';
import { ConsoleNotificationPanel } from './notification-panel';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useCodePanel, useOpenTool } from './tool-chrome';
import { useOnboardingTour } from '@/hooks/useOnboardingTour';
import { resetAllStores } from '@/components/toolbox/stores/reset';

const TestnetMainnetSwitch = dynamic(
  () =>
    import('@/components/toolbox/components/console-header/TestnetMainnetSwitch').then((m) => m.TestnetMainnetSwitch),
  { ssr: false },
);
const WalletPChain = dynamic(
  () => import('@/components/toolbox/components/console-header/pchain-wallet').then((m) => m.WalletPChain),
  { ssr: false },
);
const ConsoleWalletSwitch = dynamic(
  () => import('@/components/console-wallets/ConsoleWalletSwitch').then((m) => m.ConsoleWalletSwitch),
  { ssr: false },
);
const EvmNetworkWallet = dynamic(
  () =>
    import('@/components/toolbox/components/console-header/evm-network-wallet/index').then((m) => m.EvmNetworkWallet),
  { ssr: false },
);

/** The issue form, filled in with the open tool and its page. */
function issueUrl(tool: string | undefined, pathname: string) {
  const page = `https://build.avax.network${pathname}`;
  return newGithubIssueUrl({
    user: 'ava-labs',
    repo: 'builders-hub',
    title: tool ? `Issue with ${tool}` : `Issue on "${page}"`,
    body: `**Tool:** ${tool ?? 'Unknown'}\n**Page URL:** ${page}\n\n<!-- Please describe the issue you encountered below -->`,
    labels: ['Console'],
  });
}

export function SiteHeader() {
  const breadcrumbs = useBreadcrumbs(pathToBreadcrumb);
  const { startTour, resetTour } = useOnboardingTour();
  const pathname = usePathname();
  const tool = useOpenTool((s) => s.tool);
  const code = useCodePanel();

  const handleRestartTour = () => {
    resetTour();
    // Small delay to let the reset propagate
    setTimeout(() => {
      startTour();
    }, 100);
  };

  return (
    <header className="console-header sticky top-0 z-30 flex h-(--header-height) shrink-0 items-center gap-2 border-b backdrop-blur  transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height) overflow-x-hidden min-w-0">
      <div className="flex w-full items-center gap-1 lg:gap-2 min-w-0">
        {/* Pulls the icon, not its hit area, onto the page's left edge. */}
        <SidebarTrigger className="-ml-1.5" />
        <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4 sm:mr-2" />
        <Breadcrumb className="nav-plain overflow-hidden min-w-0">
          <BreadcrumbList className="flex-nowrap min-w-0">
            {breadcrumbs.map((breadcrumb, index) => (
              <Fragment key={`${breadcrumb.href}-${index}`}>
                {/* Phones show only the page you're on; the trail returns from sm up. */}
                <BreadcrumbItem
                  key={`${breadcrumb.href}-${index}`}
                  className={breadcrumb.isCurrentPage ? 'min-w-0' : 'hidden whitespace-nowrap sm:inline-flex'}
                >
                  {breadcrumb.isCurrentPage ? (
                    <BreadcrumbPage className="block truncate">{breadcrumb.label}</BreadcrumbPage>
                  ) : breadcrumb.href === '#' ? (
                    <span className="text-muted-foreground">{breadcrumb.label}</span>
                  ) : (
                    <BreadcrumbLink href={breadcrumb.href}>{breadcrumb.label}</BreadcrumbLink>
                  )}
                </BreadcrumbItem>
                {index < breadcrumbs.length - 1 && (
                  <BreadcrumbSeparator key={`breadcrumb-separator-${index}`} className="hidden sm:block" />
                )}
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <Button
            data-code-toggle
            variant="outline"
            size="sm"
            aria-pressed={code.open}
            onClick={code.toggle}
            className="hidden h-8 gap-2 rounded-none text-[13px] lg:inline-flex"
          >
            <Code2 className="h-4 w-4" />
            {code.open ? 'Hide the code' : 'Under the hood'}
          </Button>
          <div data-tour="network-switch">
            <TestnetMainnetSwitch />
          </div>
          <div data-tour="wallet-connect" className="flex items-center gap-1 sm:gap-2">
            <ConsoleWalletSwitch />
            {/* C-Chain and P-Chain share one bordered group: neighbours overlap a hairline, the hovered one on top. */}
            <div className="flex [&>*+*]:-ml-px [&>*:hover]:z-10 [&>*]:relative">
              <EvmNetworkWallet />
              <WalletPChain />
            </div>
          </div>
          <Separator orientation="vertical" className="hidden h-4! sm:block" />
          <ConsoleNotificationPanel />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" title="Help & Resources" className="h-8 w-8 sm:h-9 sm:w-9">
                <HelpCircle className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={handleRestartTour} className="cursor-pointer">
                <Gamepad2 className="mr-2 h-4 w-4" />
                Restart Tour
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/docs" className="cursor-pointer">
                  <Book className="mr-2 h-4 w-4" />
                  Documentation
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href="https://discord.gg/avax" target="_blank" rel="noopener noreferrer" className="cursor-pointer">
                  <MessageCircle className="mr-2 h-4 w-4" />
                  Discord Support
                </a>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {tool?.githubUrl && (
                <DropdownMenuItem asChild>
                  <a href={tool.githubUrl} target="_blank" rel="noopener noreferrer" className="cursor-pointer">
                    <FileCode className="mr-2 h-4 w-4" />
                    Edit on GitHub
                  </a>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem asChild>
                <a
                  href={issueUrl(tool?.title, pathname)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cursor-pointer"
                >
                  <Bug className="mr-2 h-4 w-4" />
                  Report an issue
                </a>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  try {
                    resetAllStores();
                  } catch {
                    throw new Error('Reset failed');
                  }
                }}
                className="cursor-pointer text-red-600 focus:text-red-700"
              >
                <RotateCcw className="mr-2 h-4 w-4" />
                Reset Console State
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
