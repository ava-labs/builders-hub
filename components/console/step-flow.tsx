'use client';

import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { AlertTriangle, ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FlowCompletionModal, type FlowCompletionAction } from './flow-completion-modal';
import { getFlowMetadata, type FlowMetadata } from '@/components/console/console-flows';
import { StepErrorBoundary } from '@/components/toolbox/components/StepErrorBoundary';
import { ChainGate } from '@/components/toolbox/components/ChainGate';
import { sectionContainer, sectionItem } from '@/components/console/motion';

/**
 * Chain requirement for a step. StepFlow checks the wallet's active chain
 * and shows an inline switch prompt if wrong.
 * - 'any': no chain requirement (default)
 * - 'p-chain': P-Chain tx via Core Wallet (no EVM switch needed)
 * - 'c-chain': must be on C-Chain (43114 mainnet / 43113 fuji)
 * - 'l1': must be on the user's L1 (created L1 list entry, genesis chainId, then createChainStore fallback)
 */
export type RequiredChain = 'any' | 'p-chain' | 'c-chain' | 'l1';

type SingleStep = {
  type: 'single';
  key: string;
  title: string;
  optional?: boolean;
  component: React.ComponentType;
  requiredChain?: RequiredChain;
  /** True once the step's work is really done (its tx landed, its ID is saved), whatever button the user left by. */
  isComplete?: () => boolean;
};

type BranchOption = {
  key: string;
  label: string;
  component: React.ComponentType;
};

type BranchStep = {
  type: 'branch';
  key: string;
  title: string;
  optional?: boolean;
  options: BranchOption[];
  requiredChain?: RequiredChain;
  isComplete?: () => boolean;
};

export type StepDefinition = SingleStep | BranchStep;

/* A step counts as done once the user leaves it with Next (or Finish), not merely because a later step is open:
   jumping ahead from the step list leaves the steps in between undone. Kept per flow in localStorage. */
const progressKey = (basePath: string) => `step-flow:done:${basePath}`;

function readProgress(basePath: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(progressKey(basePath)) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function writeProgress(basePath: string, done: Set<string>) {
  try {
    localStorage.setItem(progressKey(basePath), JSON.stringify([...done]));
  } catch {
    /* storage disabled: progress lasts for this page only */
  }
}

/** Forget which steps of a flow were completed, for a fresh run of it. */
export function clearStepFlowProgress(basePath: string) {
  try {
    localStorage.removeItem(progressKey(basePath));
  } catch {
    /* ignore */
  }
}

type StepFlowProps = {
  steps: StepDefinition[];
  className?: string;
  /**
   * Callback when flow finishes. If not provided and showCompletionModal is true,
   * the modal will be shown automatically.
   */
  onFinish?: () => void;
  basePath: string;
  currentStepKey: string;
  /**
   * Whether to show the built-in completion modal when the flow finishes.
   * If true and the flow has metadata in console-flows.ts, the modal will be shown.
   * If false or no metadata exists, navigates to /console as fallback.
   * Default: true
   */
  showCompletionModal?: boolean;
  /**
   * Custom metadata for the completion modal. If not provided,
   * metadata will be looked up from console-flows.ts based on basePath.
   */
  completionMetadata?: FlowMetadata & { accomplishments: string[] };
  /**
   * Transaction hash to display in the completion modal
   */
  transactionHash?: string;
  /**
   * Block explorer URL for the transaction
   */
  explorerUrl?: string;
  /**
   * Custom actions for the completion modal footer
   */
  completionActions?: FlowCompletionAction[];
  /** Label for the final-step action. Defaults to "Finish". */
  finishLabel?: string;
  /**
   * When provided, navigate via callback instead of URL <Link>.
   * Enables in-memory step navigation for inline chat rendering.
   */
  onNavigate?: (stepKey: string) => void;
  /**
   * Compact mode: tighter spacing for embedding in chat messages.
   */
  compact?: boolean;
  /**
   * Optional content rendered between the step nav and the active step body.
   * Useful for persistent context (e.g. ICTT chain cards) that should always
   * be visible regardless of which step is active.
   */
  aboveBody?: React.ReactNode;
  /**
   * Optional content rendered at the right edge of the step nav row.
   * Useful for utility actions (e.g. an "Activity" peek button) that should
   * sit at the same vertical line as the step pills.
   */
  navTrailing?: React.ReactNode;
};

export default function StepFlow({
  steps,
  className,
  onFinish,
  basePath,
  currentStepKey,
  showCompletionModal = true,
  completionMetadata,
  transactionHash,
  explorerUrl,
  completionActions,
  finishLabel = 'Finish',
  onNavigate,
  compact,
  aboveBody,
  navTrailing,
}: StepFlowProps) {
  const router = useRouter();
  const [isCompletionModalOpen, setIsCompletionModalOpen] = useState(false);
  const stepListRef = useRef<HTMLOListElement>(null);
  const [done, setDone] = useState<Set<string>>(() => new Set());
  // Progress and isComplete read browser storage, so both wait for mount: the server and first client render agree.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setDone(readProgress(basePath));
    setMounted(true);
  }, [basePath]);
  // Keep the current step visible in the sideways-scrolling step list.
  useEffect(() => {
    const list = stepListRef.current;
    const active = list?.querySelector<HTMLElement>('[data-active]');
    if (!list || !active) return;
    const left = active.offsetLeft - list.offsetLeft;
    if (left < list.scrollLeft || left + active.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = left - 4;
    }
  }, [currentStepKey]);
  const markDone = useCallback(
    (key: string) => {
      setDone((prev) => {
        if (prev.has(key)) return prev;
        const next = new Set(prev).add(key);
        writeProgress(basePath, next);
        return next;
      });
    },
    [basePath],
  );

  // Get flow metadata for completion modal
  const flowMetadata = useMemo(() => {
    if (completionMetadata) return completionMetadata;
    return getFlowMetadata(basePath, steps);
  }, [basePath, steps, completionMetadata]);

  // Defer `onFinish` until AFTER the completion modal has been shown.
  // Calling it here would unmount parent components (e.g. a parent that
  // reads a flow store reset by `onFinish`) before the modal can render.
  const handleFinish = useCallback(() => {
    // When onNavigate is provided (inline chat mode), skip URL navigation
    // and fire onFinish immediately. There is no modal to wait for.
    if (onNavigate) {
      if (onFinish) onFinish();
      return;
    }
    if (showCompletionModal && flowMetadata) {
      setIsCompletionModalOpen(true);
    } else {
      // Fallback: navigate to console home if no modal configured.
      if (onFinish) {
        onFinish();
        return;
      }
      router.push('/console');
    }
  }, [onFinish, onNavigate, showCompletionModal, flowMetadata, router]);

  const handleCompletionModalChange = useCallback(
    (open: boolean) => {
      setIsCompletionModalOpen(open);
      // Fire onFinish only when the modal transitions from open → closed.
      // Guards against running onFinish on programmatic re-open.
      if (!open && onFinish) onFinish();
    },
    [onFinish],
  );

  // Find which step we're on - could be a single step or a branch option
  const { currentIndex, currentStep, selectedBranchOption } = useMemo(() => {
    // First check if it's a single step
    const singleStepIndex = steps.findIndex((s) => s.type === 'single' && s.key === currentStepKey);
    if (singleStepIndex !== -1) {
      return {
        currentIndex: singleStepIndex,
        currentStep: steps[singleStepIndex],
        selectedBranchOption: undefined,
      };
    }

    // Check if it's a branch option
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (step.type === 'branch') {
        const option = step.options.find((opt) => opt.key === currentStepKey);
        if (option) {
          return {
            currentIndex: i,
            currentStep: step,
            selectedBranchOption: option,
          };
        }
      }
    }

    return { currentIndex: -1, currentStep: undefined, selectedBranchOption: undefined };
  }, [currentStepKey, steps]);

  const totalSteps = steps.length;
  const atFirst = currentIndex <= 0;
  const atLast = currentIndex >= totalSteps - 1;

  const CurrentComponent = useMemo(() => {
    if (!currentStep) return undefined;
    if (currentStep.type === 'single') return currentStep.component;
    // For branch steps, use the selected option's component
    return selectedBranchOption?.component || currentStep.options[0].component;
  }, [currentStep, selectedBranchOption]);

  const prevLink = useMemo(() => {
    if (atFirst) return null;
    const prevStep = steps[currentIndex - 1];

    // When navigating back from any step, we need to determine the appropriate destination
    if (prevStep.type === 'single') {
      return `${basePath}/${prevStep.key}`;
    } else {
      // For branch steps, we should go to the first option by default
      // The user can then select a different option if they want
      return `${basePath}/${prevStep.options[0].key}`;
    }
  }, [atFirst, currentIndex, steps, basePath]);

  const nextLink = useMemo(() => {
    if (atLast || currentIndex < 0) return null;
    const nextStep = steps[currentIndex + 1];

    // When navigating forward, determine the appropriate destination
    if (nextStep.type === 'single') {
      return `${basePath}/${nextStep.key}`;
    } else {
      // For branch steps, go to the first option by default
      return `${basePath}/${nextStep.options[0].key}`;
    }
  }, [atLast, currentIndex, steps, basePath]);

  // Helper: renders Link or button depending on onNavigate mode
  const NavEl = useMemo(() => {
    type NavElProps = { stepKey: string; className?: string; current?: boolean; children: React.ReactNode };
    if (onNavigate) {
      return ({ stepKey, className: cls, current, children }: NavElProps) => (
        <button
          type="button"
          onClick={() => onNavigate(stepKey)}
          className={cls}
          aria-current={current ? 'step' : undefined}
        >
          {children}
        </button>
      );
    }
    return ({ stepKey, className: cls, current, children }: NavElProps) => (
      <Link href={`${basePath}/${stepKey}`} className={cls} aria-current={current ? 'step' : undefined}>
        {children}
      </Link>
    );
  }, [onNavigate, basePath]);

  // After every hook: the rules of hooks forbid an earlier return
  if (currentIndex < 0 || !currentStep || !CurrentComponent) {
    return <div>Step &quot;{currentStepKey}&quot; not found.</div>;
  }

  // Extract step key for navigation (handles branch steps)
  const getStepNavKey = (step: StepDefinition): string => {
    return step.type === 'single' ? step.key : step.options[0].key;
  };

  const nextStep = atLast ? null : steps[currentIndex + 1];
  const nextTitle = nextStep ? (nextStep.type === 'single' ? nextStep.title : nextStep.options[0].label) : null;
  const goTo = (step: StepDefinition) => onNavigate?.(getStepNavKey(step));

  type Status = 'done' | 'active' | 'skipped' | 'upcoming';
  const statusOf = (s: StepDefinition, i: number): Status =>
    i === currentIndex
      ? 'active'
      : done.has(s.key) || (mounted && s.isComplete?.())
        ? 'done'
        : i < currentIndex && !s.optional
          ? 'skipped'
          : 'upcoming';
  const SKIPPED_TITLE = 'Not completed yet: you moved past this step before finishing it.';
  const leaveWithNext = () => markDone(currentStep.key);

  const BTN =
    'inline-flex min-h-11 items-center gap-2.5 border px-4 sm:px-5 font-mono text-[12px] font-bold uppercase tracking-[0.08em] transition-colors';
  const BTN_GHOST =
    'border-zinc-300 text-zinc-700 hover:border-zinc-900 hover:text-zinc-900 dark:border-zinc-700 dark:text-zinc-200 dark:hover:border-zinc-100 dark:hover:text-zinc-50';
  const BTN_INK =
    'border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700 dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300';

  return (
    <motion.div className={className} variants={sectionContainer} initial="hidden" animate="visible" data-console-flow>
      <motion.nav
        aria-label="Steps"
        className={cn('nav-plain flex flex-col', compact ? 'mb-5 gap-2' : 'mb-8 gap-3')}
        variants={sectionItem}
      >
        {!compact && currentStep.type === 'branch' && (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 sm:hidden">
            {currentStep.options.map((o, i) => (
              <React.Fragment key={o.key}>
                {i > 0 && <span className="text-[12px] text-zinc-400">or</span>}
                <span>
                  <NavEl
                    stepKey={o.key}
                    current={selectedBranchOption?.key === o.key}
                    className={cn(
                      'text-[12.5px] underline-offset-4',
                      selectedBranchOption?.key === o.key
                        ? 'font-medium text-zinc-900 underline decoration-[#E6212F] dark:text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-50',
                    )}
                  >
                    {o.label}
                  </NavEl>
                </span>
              </React.Fragment>
            ))}
          </div>
        )}

        <div className="flex items-center gap-4 border-b border-zinc-200 dark:border-zinc-800">
          <ol
            ref={stepListRef}
            className={cn('flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]', compact ? 'gap-5' : 'gap-7')}
          >
            {steps.map((s, stepIdx) => {
              const status = statusOf(s, stepIdx);
              const isActiveStep = status === 'active';
              const items =
                s.type === 'single'
                  ? [{ key: s.key, label: s.title }]
                  : s.options.map((o) => ({ key: o.key, label: o.label }));
              return (
                <li
                  key={s.key}
                  data-active={isActiveStep || undefined}
                  className={cn(
                    '-mb-px flex h-11 shrink-0 items-center gap-1.5 border-b-2',
                    isActiveStep ? 'border-[#e6212f]' : 'border-transparent',
                  )}
                  title={status === 'skipped' ? SKIPPED_TITLE : undefined}
                >
                  {status === 'done' && (
                    <Check className="h-3.5 w-3.5 text-zinc-700 dark:text-zinc-300" aria-label="Completed" />
                  )}
                  {status === 'skipped' && (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500" aria-label="Not completed" />
                  )}
                  {items.map((it, i) => {
                    const on = isActiveStep && (s.type === 'single' || selectedBranchOption?.key === it.key);
                    return (
                      <React.Fragment key={it.key}>
                        {i > 0 && <span className="text-[13px] text-zinc-400">or</span>}
                        {/* The span keeps the link out of the global `nav li > a` hover colour, so its own applies. */}
                        <span>
                          <NavEl
                            stepKey={it.key}
                            current={on}
                            className={cn(
                              'whitespace-nowrap text-[14px] transition-colors',
                              on
                                ? 'font-medium text-zinc-900 dark:text-zinc-50'
                                : status === 'done'
                                  ? 'text-zinc-700 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-50'
                                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-50',
                            )}
                          >
                            {it.label}
                          </NavEl>
                        </span>
                      </React.Fragment>
                    );
                  })}
                  {s.optional && <span className="text-[13px] text-zinc-400 dark:text-zinc-500">optional</span>}
                </li>
              );
            })}
          </ol>
          {navTrailing && <div className="shrink-0">{navTrailing}</div>}
        </div>
      </motion.nav>

      {aboveBody && (
        <motion.div
          className={compact ? 'pb-4' : 'pb-6'}
          variants={sectionItem}
        >
          {aboveBody}
        </motion.div>
      )}

      <motion.div variants={sectionItem}>
        <div className={compact ? 'min-h-[150px]' : 'min-h-[200px]'}>
          <StepErrorBoundary>
            <ChainGate requiredChain={currentStep.requiredChain}>
              <CurrentComponent />
            </ChainGate>
          </StepErrorBoundary>
        </div>

        <div
          className={cn(
            'flex items-center justify-between gap-3 border-t border-zinc-200 dark:border-zinc-800',
            compact ? 'mt-4 pt-4' : 'mt-10 pt-6',
          )}
        >
          {prevLink ? (
            onNavigate ? (
              <button type="button" onClick={() => goTo(steps[currentIndex - 1])} className={cn(BTN, BTN_GHOST)}>
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
            ) : (
              <Link href={prevLink} className={cn(BTN, BTN_GHOST)}>
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </Link>
            )
          ) : (
            <span />
          )}

          <div className="flex min-w-0 items-center gap-2">
            {'optional' in currentStep &&
              currentStep.optional &&
              nextLink &&
              (onNavigate ? (
                <button type="button" onClick={() => goTo(steps[currentIndex + 1])} className={cn(BTN, BTN_GHOST)}>
                  Skip
                </button>
              ) : (
                <Link href={nextLink} className={cn(BTN, BTN_GHOST)}>
                  Skip
                </Link>
              ))}
            {atLast ? (
              <button
                type="button"
                onClick={() => {
                  leaveWithNext();
                  handleFinish();
                }}
                className={cn(BTN, BTN_INK)}
              >
                {finishLabel} <Check className="h-3.5 w-3.5" />
              </button>
            ) : (
              nextLink &&
              (onNavigate ? (
                <button
                  type="button"
                  onClick={() => {
                    leaveWithNext();
                    goTo(steps[currentIndex + 1]);
                  }}
                  className={cn(BTN, BTN_INK, 'min-w-0')}
                >
                  <span className="truncate">
                    Next{nextTitle && !compact && <span className="hidden sm:inline">: {nextTitle}</span>}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              ) : (
                <Link href={nextLink} onClick={leaveWithNext} className={cn(BTN, BTN_INK, 'min-w-0')}>
                  <span className="truncate">
                    Next{nextTitle && !compact && <span className="hidden sm:inline">: {nextTitle}</span>}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </Link>
              ))
            )}
          </div>
        </div>
      </motion.div>

      {/* Completion Modal */}
      {showCompletionModal && flowMetadata && (
        <FlowCompletionModal
          open={isCompletionModalOpen}
          onOpenChange={handleCompletionModalChange}
          metadata={flowMetadata}
          transactionHash={transactionHash}
          explorerUrl={explorerUrl}
          customActions={completionActions}
        />
      )}
    </motion.div>
  );
}
