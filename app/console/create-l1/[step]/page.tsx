import { redirect } from 'next/navigation';
import { consoleToolMetadata } from '@/components/console/tool-metadata';
import { STAGE_NAME } from '@/components/toolbox/console/create-l1/room/model';

export const metadata = consoleToolMetadata('/console/create-l1', 'Create L1');

const SCREENS = new Set([...Object.keys(STAGE_NAME), 'genesis', 'done']);

/** The layout draws the screen. A step of the old flow opens the start page, which offers to resume. */
export default async function Page({ params }: { params: Promise<{ step: string }> }) {
  const { step } = await params;
  if (!SCREENS.has(step)) redirect('/console/create-l1');
  return null;
}
