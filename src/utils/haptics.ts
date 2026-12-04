export type HapticKind = 'tap' | 'toggle' | 'confirm' | 'swipe';

let hapticEnabled = true;
let hapticStrength = 55; // 10..100 (55 = firm, crisp Gboard-style tap)
let lastHapticAt = 0;

export function setHapticsConfig(enabled: boolean, strength: number): void {
  hapticEnabled = Boolean(enabled);
  const clamped = Number.isFinite(strength)
    ? Math.min(100, Math.max(10, Math.round(strength)))
    : 55;
  hapticStrength = clamped;
}

export function getHapticsConfig(): { enabled: boolean; strength: number } {
  return { enabled: hapticEnabled, strength: hapticStrength };
}

/**
 * Fires a crisp, short Gboard-style tactile click.
 * Uses Android native VibrationEffect.createOneShot(ms, amplitude) when available,
 * with graceful navigator.vibrate fallback on mobile web browsers.
 */
export function triggerHaptic(
  kind: HapticKind = 'tap',
  overrideStrength?: number
): void {
  if (typeof window === 'undefined') return;
  if (!hapticEnabled && overrideStrength === undefined) return;

  const now = performance.now();
  if (overrideStrength === undefined && now - lastHapticAt < 35) return;
  lastHapticAt = now;

  const strength =
    overrideStrength !== undefined
      ? Math.min(100, Math.max(10, Math.round(overrideStrength)))
      : hapticStrength;
  const ratio = strength / 100;

  let durationMs: number;
  let amplitude: number;
  if (kind === 'confirm') {
    durationMs = Math.round(14 + ratio * 16); // 16..30ms
    amplitude = Math.round(85 + ratio * 170); // 102..255
  } else if (kind === 'toggle') {
    durationMs = Math.round(12 + ratio * 14); // 13..26ms
    amplitude = Math.round(75 + ratio * 180); // 93..255
  } else if (kind === 'swipe') {
    durationMs = Math.round(10 + ratio * 10); // 11..20ms
    amplitude = Math.round(55 + ratio * 175); // 72..230
  } else {
    // 'tap': crisp Gboard-like short click (PRIMITIVE_CLICK on Android 11+, short kick on older motors)
    durationMs = Math.round(12 + ratio * 14); // 13..26ms
    amplitude = Math.round(60 + ratio * 195); // 80..255
  }

  try {
    // IMPORTANT: Call directly on window.KurobooruNative (never detach the method,
    // or Android WebView's Gin Java bridge throws TypeError: Illegal invocation!)
    if (
      window.KurobooruNative &&
      typeof window.KurobooruNative.vibrate === 'function'
    ) {
      window.KurobooruNative.vibrate(durationMs, amplitude);
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(durationMs);
    }
  } catch {
    // Ignore environments where vibration is blocked or unsupported
  }
}

const INTERACTIVE_SELECTOR =
  'button, [role="button"], [role="switch"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="option"], a[href], summary, select';

/**
 * Installs a single lightweight delegated listener so every interactive control
 * in the app responds with a crisp haptic tap (except elements marked data-no-haptic="true",
 * such as opening videos into fullscreen).
 */
export function installGlobalInteractionHaptics(): () => void {
  if (typeof document === 'undefined') return () => undefined;

  const onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const interactive = target.closest(INTERACTIVE_SELECTOR) as HTMLElement | null;
    if (!interactive) return;
    if (
      interactive.hasAttribute('disabled') ||
      interactive.getAttribute('aria-disabled') === 'true' ||
      interactive.dataset.noHaptic === 'true' ||
      Boolean(target.closest('[data-no-haptic="true"]'))
    ) {
      return;
    }
    const role = interactive.getAttribute('role');
    triggerHaptic(role === 'switch' ? 'toggle' : 'tap');
  };

  const onChange = (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.tagName === 'SELECT' && !target.closest('[data-no-haptic="true"]')) {
      triggerHaptic('toggle');
    }
  };

  document.addEventListener('click', onClick, { capture: true, passive: true });
  document.addEventListener('change', onChange, { capture: true, passive: true });
  return () => {
    document.removeEventListener('click', onClick, { capture: true });
    document.removeEventListener('change', onChange, { capture: true });
  };
}
