export function shouldShowDetailsScrollTop(scrollTop: number, height: number, wasVisible: boolean) {
  if (height <= 0) return false;
  const threshold = wasVisible ? Math.max(240, height * 0.75) : Math.max(320, height);
  return scrollTop >= threshold;
}
