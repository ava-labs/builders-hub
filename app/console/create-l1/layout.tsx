import type { ReactNode } from 'react';
import { Room } from '@/components/toolbox/console/create-l1/room/Room';

/** The control room is the layout, so its window and desk stay in place from stage to stage. The pages are empty. */
export default function Layout({ children }: { children: ReactNode }) {
  return <Room>{children}</Room>;
}
