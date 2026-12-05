import { useEffect, useState } from 'react';
import { Delete, Fingerprint, Lock } from 'lucide-react';
import { isAndroidAppEnvironment } from '../android/androidApiShim';
import { triggerHaptic } from '../utils/haptics';

interface AppLockScreenProps {
  expectedPin: string;
  onUnlock: () => void;
}

export function AppLockScreen({ expectedPin, onUnlock }: AppLockScreenProps) {
  const [entered, setEntered] = useState('');
  const [error, setError] = useState(false);
  const isAndroid = isAndroidAppEnvironment();

  useEffect(() => {
    window.__kurobooruOnDeviceUnlocked = (ok: boolean) => {
      if (ok) {
        triggerHaptic('confirm');
        onUnlock();
      }
    };
    return () => {
      delete window.__kurobooruOnDeviceUnlocked;
    };
  }, [onUnlock]);

  const handleDigit = (digit: string) => {
    if (entered.length >= 6) return;
    triggerHaptic('tap');
    const next = entered + digit;
    setEntered(next);
    setError(false);
    if (next === expectedPin) {
      triggerHaptic('confirm');
      onUnlock();
    } else if (next.length >= expectedPin.length && expectedPin.length >= 4) {
      setError(true);
      triggerHaptic('tap');
      window.setTimeout(() => {
        setEntered('');
        setError(false);
      }, 450);
    }
  };

  const handleBackspace = () => {
    if (!entered) return;
    triggerHaptic('tap');
    setEntered((prev) => prev.slice(0, -1));
    setError(false);
  };

  const handleBiometric = () => {
    triggerHaptic('tap');
    window.KurobooruNative?.authenticateDevice?.();
  };

  const dotCount = Math.max(4, expectedPin.length);

  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-md-surface px-6 text-md-on-surface">
      <div className="flex w-full max-w-xs flex-col items-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-md-primary-container text-md-on-primary-container shadow-lg">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="font-display text-xl font-bold">Kurobooru Locked</h1>
        <p className="mt-1 text-xs text-md-on-surface-variant">
          {error ? 'Incorrect PIN, try again' : 'Enter your PIN to continue'}
        </p>

        {/* PIN Dots */}
        <div className="my-6 flex items-center gap-3">
          {Array.from({ length: dotCount }).map((_, idx) => (
            <span
              key={idx}
              className={`h-3.5 w-3.5 rounded-full border transition-all ${
                error
                  ? 'border-md-error bg-md-error'
                  : idx < entered.length
                    ? 'scale-110 border-md-primary bg-md-primary'
                    : 'border-md-outline bg-transparent'
              }`}
            />
          ))}
        </div>

        {/* Numeric Keypad */}
        <div className="grid w-full grid-cols-3 gap-3">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => handleDigit(d)}
              className="flex h-14 items-center justify-center rounded-2xl bg-md-surface-container text-lg font-semibold text-md-on-surface hover:bg-md-surface-high active:scale-95 transition-all"
            >
              {d}
            </button>
          ))}
          {isAndroid ? (
            <button
              type="button"
              onClick={handleBiometric}
              aria-label="Unlock with device biometrics"
              className="flex h-14 items-center justify-center rounded-2xl bg-md-surface-low text-md-primary hover:bg-md-surface-high active:scale-95 transition-all"
            >
              <Fingerprint className="h-6 w-6" aria-hidden="true" />
            </button>
          ) : (
            <div />
          )}
          <button
            type="button"
            onClick={() => handleDigit('0')}
            className="flex h-14 items-center justify-center rounded-2xl bg-md-surface-container text-lg font-semibold text-md-on-surface hover:bg-md-surface-high active:scale-95 transition-all"
          >
            0
          </button>
          <button
            type="button"
            onClick={handleBackspace}
            aria-label="Backspace"
            className="flex h-14 items-center justify-center rounded-2xl bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high active:scale-95 transition-all"
          >
            <Delete className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
