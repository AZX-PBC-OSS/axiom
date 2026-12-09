import { createContext } from 'react';
import type { Context } from 'react';
import type { OptionPageSize } from './store/option-pages.js';

/**
 * Narrow context carrying `SessionProps.optionPageSize`, stored off `DisplayOptions`.
 *
 * Changing `optionPageSize` wakes only `useAsyncOptions` consumers rather than re-deriving field
 * snapshots across the form.
 */
export const OptionPageSizeContext: Context<OptionPageSize | undefined> = createContext<
  OptionPageSize | undefined
>(undefined);
