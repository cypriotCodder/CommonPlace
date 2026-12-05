import type { KeyboardEvent } from 'react';

/**
 * WAI-ARIA tabs keyboard model (automatic activation): Left/Right move between tabs,
 * Home/End jump to the ends. Activation follows focus.
 */
export function handleTabListKeyDown<T extends string>(
  event: KeyboardEvent<HTMLElement>,
  ids: readonly T[],
  current: T,
  select: (id: T) => void,
) {
  const index = ids.indexOf(current);
  if (index < 0) return;
  let next = -1;
  if (event.key === 'ArrowRight') next = (index + 1) % ids.length;
  else if (event.key === 'ArrowLeft') next = (index - 1 + ids.length) % ids.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = ids.length - 1;
  if (next < 0) return;
  event.preventDefault();
  select(ids[next]);
  const list = event.currentTarget;
  requestAnimationFrame(() => {
    list.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  });
}
