import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { localStorageComp } from '@/components/toolbox/stores/utils';

/** The open tool, for the help menu of the header: its name and its source file. */
interface OpenTool {
  title: string;
  githubUrl?: string;
}
export const useOpenTool = create<{ tool: OpenTool | null }>()(() => ({ tool: null }));

/** "Under the hood": the code beside a tool. Closed until the user asks for it, then remembered. */
export const useCodePanel = create<{ open: boolean; toggle: () => void }>()(
  persist((set) => ({ open: false, toggle: () => set((s) => ({ open: !s.open })) }), {
    name: 'console-code-panel',
    storage: createJSONStorage(localStorageComp),
  }),
);
