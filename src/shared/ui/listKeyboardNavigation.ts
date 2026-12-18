export function getListNavigationIndex(
  event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">,
  currentIndex: number,
  count: number,
): number | undefined {
  if (currentIndex < 0 || !count || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  switch (event.key) {
    case "ArrowUp": return Math.max(0, currentIndex - 1);
    case "ArrowDown": return Math.min(count - 1, currentIndex + 1);
    case "Home": return 0;
    case "End": return count - 1;
  }
}
