'use client';

import { useEffect, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { sectionContainer, sectionItem } from '@/components/console/motion';
import { useOpenTool } from '@/components/console/tool-chrome';

interface ContainerProps {
  title: string;
  children: ReactNode;
  description?: ReactNode;
  githubUrl?: string;
}

/**
 * The frame of every console tool: its name, one line about it, and the tool. The help menu of the console header
 * holds the links to its source and to the issue form.
 */
export function Container({ title, children, description, githubUrl }: ContainerProps) {
  useEffect(() => {
    const tool = { title, githubUrl };
    useOpenTool.setState({ tool });
    return () => {
      if (useOpenTool.getState().tool === tool) useOpenTool.setState({ tool: null });
    };
  }, [title, githubUrl]);
  return (
    <motion.div variants={sectionContainer} initial="hidden" animate="visible" data-console-tool={title}>
      <motion.header variants={sectionItem} className="flex min-w-0 flex-col gap-1.5">
        <h1 className="text-[28px] leading-[1.1] tracking-[-0.01em] text-zinc-900 dark:text-zinc-50">{title}</h1>
        {description && (
          <p className="max-w-2xl text-[14.5px] leading-relaxed text-zinc-500 dark:text-zinc-400 [&_a]:text-zinc-900 [&_a]:underline [&_a]:decoration-zinc-300 [&_a]:underline-offset-4 hover:[&_a]:decoration-zinc-900 dark:[&_a]:text-zinc-100 dark:[&_a]:decoration-zinc-700 dark:hover:[&_a]:decoration-zinc-100">
            {description}
          </p>
        )}
      </motion.header>
      <motion.div className="mt-7 space-y-6" variants={sectionItem}>
        {children}
      </motion.div>
    </motion.div>
  );
}
