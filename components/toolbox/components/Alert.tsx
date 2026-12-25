import { cn } from '../lib/utils';

interface AlertProps {
  children: React.ReactNode;
  variant?: 'error' | 'warning' | 'info' | 'success';
  className?: string;
}

const RULE = {
  error: 'border-[#e6212f]',
  warning: 'border-amber-600 dark:border-amber-400',
  info: 'border-zinc-900 dark:border-zinc-100',
  success: 'border-[#35c56d]',
} as const;

/** A message beside the thing it is about: one coloured rule on the left. */
export const Alert = ({ children, variant = 'info', className }: AlertProps) => (
  <div
    role={variant === 'error' ? 'alert' : 'status'}
    className={cn(
      'max-h-48 overflow-y-auto break-words border-l-2 py-0.5 pl-3.5 text-[13.5px] leading-relaxed text-zinc-700 dark:text-zinc-200',
      RULE[variant],
      className,
    )}
  >
    {children}
  </div>
);
