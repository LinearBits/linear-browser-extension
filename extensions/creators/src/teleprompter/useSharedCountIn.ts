import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { onCountIn } from './teleprompterSettings';
import type { TeleprompterSettings } from './types';

/** A setup picked in the dock changes the count-in of a prompter that is already open. */
export function useSharedCountIn(setSettings: Dispatch<SetStateAction<TeleprompterSettings>>) {
  useEffect(
    () => onCountIn((countInSeconds) => setSettings((prev) => ({ ...prev, countInSeconds }))),
    [setSettings],
  );
}
