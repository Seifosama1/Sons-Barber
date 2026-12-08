import { useEffect, useState } from 'react';

/**
 * Returns true when the fixed top navbar should be hidden (scrolling down)
 * and false when it should be visible (scrolling up or near the top).
 * Uses a capture-phase scroll listener so it works for both window scrolling
 * and inner scroll containers (e.g. .admin-main, .client-main).
 */
export function useHideOnScroll(resetKey) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setHidden(false);
  }, [resetKey]);

  useEffect(() => {
    const lastYByTarget = new WeakMap();

    const handleScroll = (e) => {
      const target = e.target;
      const isDoc =
        target === document ||
        target === document.documentElement ||
        target === document.body;

      let currentY = 0;
      if (isDoc) {
        currentY = window.scrollY || document.documentElement.scrollTop || 0;
      } else if (target instanceof Element) {
        // Ignore small inner scrollables (dropdowns, horizontal carousels, etc.)
        if (target.clientHeight < 200 || target.scrollHeight <= target.clientHeight + 40) {
          return;
        }
        currentY = target.scrollTop;
      } else {
        return;
      }

      const key = isDoc ? document : target;
      const prevY = lastYByTarget.get(key) ?? currentY;
      const delta = currentY - prevY;
      lastYByTarget.set(key, currentY);

      if (currentY <= 10) {
        setHidden(false);
      } else if (delta > 6 && currentY > 40) {
        setHidden(true);
      } else if (delta < -4) {
        setHidden(false);
      }
    };

    window.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll, { capture: true });
    };
  }, []);

  return hidden;
}
