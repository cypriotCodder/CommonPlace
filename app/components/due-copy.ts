/** Shared wording for due cards outside the current Study selection, so Review, the badge and the switcher agree. */
export function describeOtherDue(otherDue: number, hiddenStarterDue: number): string {
  if (otherDue <= 0) return '';
  if (hiddenStarterDue >= otherDue) return `${otherDue} more in the hidden starter lesson`;
  if (hiddenStarterDue === 0) return `${otherDue} more in other books`;
  return `${otherDue} more in other books and the hidden starter lesson`;
}
