import type { z } from 'zod';
import type { SidebarSchema } from '../schema';

/** Input type for a Sidebar: fields with `.default()` (onMissing, exact, defaultOpen) are optional. */
export type SidebarInput = z.input<typeof SidebarSchema>;
