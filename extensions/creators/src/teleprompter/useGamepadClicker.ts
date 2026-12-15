import { useEffect, useRef } from 'react';

export interface GamepadClickerActions {
  togglePlayback: () => void;
  stepLine: (direction: 1 | -1) => void;
  markRetake: () => void;
}

const POLL_MS = 120;

/**
 * One action per press of the first gamepad (or a Bluetooth clicker that reports as one).
 * Actions are read through a ref so a press that re-renders the prompter does not restart
 * the poll, which would read the still-held button as a second press.
 */
export function useGamepadClicker(enabled: boolean, actions: GamepadClickerActions) {
  const latest = useRef(actions);
  latest.current = actions;

  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const buttons = [0, 1, 13, 2, 12, 3];
    const pressedByGamepad = new Map<number, number[]>();
    const poll = window.setInterval(() => {
      try {
        const gamepads = navigator.getGamepads();
        let action: number | undefined;
        for (const [index, pad] of gamepads.entries()) {
          if (!pad) {
            pressedByGamepad.delete(index);
            continue;
          }
          const previouslyPressed = pressedByGamepad.get(index) ?? [];
          const pressed = buttons.filter((button) => pad.buttons[button]?.pressed);
          action ??= pressed.find((button) => !previouslyPressed.includes(button));
          pressedByGamepad.set(index, pressed);
        }
        const { togglePlayback, stepLine, markRetake } = latest.current;
        if (action === 0) togglePlayback();
        else if (action === 1 || action === 13) stepLine(1);
        else if (action === 2 || action === 12) stepLine(-1);
        else if (action === 3) markRetake();
      } catch {
        // Ignore gamepad permissions
      }
    }, POLL_MS);
    return () => window.clearInterval(poll);
  }, [enabled]);
}
