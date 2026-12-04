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
    durationMs = Math.round(9 + ratio * 12); // 10..21ms firm confirmation
    amplitude = Math.round(85 + ratio * 170); // 102..255
  } else if (kind === 'toggle') {
    durationMs = Math.round(7 + ratio * 10); // 8..17ms snappy switch
    amplitude = Math.round(75 + ratio * 180); // 93..255
  } else if (kind === 'swipe') {
    durationMs = Math.round(6 + ratio * 8); // 7..14ms light tick
    amplitude = Math.round(55 + ratio * 175); // 72..230
  } else {
    // 'tap': crisp Gboard-like short click (~11ms at default 55%)
    durationMs = Math.round(6 + ratio * 10); // 7..16ms
    amplitude = Math.round(65 + ratio * 190); // 84..255
  }

  try {
    const nativeVibrate = window.KurobooruNative?.vibrate;
    if (typeof nativeVibrate === 'function') {
      nativeVibrate(durationMs, amplitude);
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
  'button, [role="switch"], [role="tab"], [role="menuitem"], [role="option"], a[href], summary';

/**
 * Installs a single lightweight delegated listener so every interactive control
 * in the app responds with a crisp haptic tap without vibrating on scroll or empty space.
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
      interactive.dataset.noHaptic === 'true'
    ) {
      return;
    }
    const role = interactive.getAttribute('role');
    triggerHaptic(role === 'switch' ? 'toggle' : 'tap');
  };

  document.addEventListener('click', onClick, { capture: true, passive: true });
  return () => {
    document.removeEventListener('click', onClick, { capture: true });
  };
}
