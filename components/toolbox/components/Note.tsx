import { cn } from '../lib/utils';
import { Alert } from './Alert';

interface NoteProps {
  children: React.ReactNode;
  variant?: 'default' | 'success' | 'destructive' | 'warning';
  className?: string;
}

const AS_ALERT = { default: 'info', success: 'success', destructive: 'error', warning: 'warning' } as const;

export const Note = ({ children, variant = 'default', className }: NoteProps) => (
  <Alert variant={AS_ALERT[variant]} className={cn('my-4', className)}>
    {children}
  </Alert>
);
