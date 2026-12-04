import { useState } from 'react';
import { Check, Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { isAndroidAppEnvironment } from '../android/androidApiShim';

interface PWAInstallButtonProps {
  variant?: 'icon' | 'button';
}

export function PWAInstallButton({ variant = 'button' }: PWAInstallButtonProps) {
  const { canNativeInstall, isInstalled, platform, promptInstall } =
    usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled || isAndroidAppEnvironment()) {
    if (variant === 'icon') return null;
    return (
      <span className="inline-flex h-9 items-center gap-1.5 rounded-full bg-md-primary-container/70 px-3.5 text-xs font-medium text-md-on-primary-container">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Installed as App</span>
      </span>
    );
  }

  const handleClick = async () => {
    if (canNativeInstall) {
      const outcome = await promptInstall();
      if (outcome !== 'unavailable') return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      {variant === 'icon' ? (
        <button
          type="button"
          data-testid="pwa-install-header-button"
          onClick={handleClick}
          aria-label="Install Kurobooru app on phone"
          title="Install as phone app"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-md-outline-variant/60 bg-md-surface-container text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary transition-colors sm:h-10 sm:w-10"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          data-testid="pwa-install-button"
          onClick={handleClick}
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-md-primary px-4 text-xs font-semibold text-md-on-primary hover:bg-md-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary transition-colors"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>{canNativeInstall ? 'Install App' : 'Install on Phone'}</span>
        </button>
      )}

      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install Kurobooru on your phone"
          onClick={() => setGuideOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[28px] border border-md-outline-variant/60 bg-md-surface-container p-5 text-md-on-surface shadow-[0_24px_64px_rgba(0,0,0,0.75)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-md-primary-container text-md-on-primary-container">
                  <Smartphone className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-display text-base font-semibold">
                    Install Kurobooru App
                  </h2>
                  <p className="text-xs text-md-on-surface-variant">
                    Full-screen home screen app with no browser bar
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Close install instructions"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-md-on-surface-variant">
              {platform === 'ios' ? (
                <div className="rounded-2xl border border-md-outline-variant/45 bg-md-surface-low p-3.5">
                  <p className="mb-1.5 flex items-center gap-1.5 font-semibold text-md-on-surface">
                    <Share className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                    <span>iPhone / iPad (Safari)</span>
                  </p>
                  <ol className="list-decimal space-y-1 pl-4">
                    <li>Open the app URL directly in Safari (not inside a preview frame).</li>
                    <li>Tap the <strong>Share</strong> button at the bottom of Safari.</li>
                    <li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
                  </ol>
                </div>
              ) : (
                <div className="rounded-2xl border border-md-outline-variant/45 bg-md-surface-low p-3.5">
                  <p className="mb-1.5 font-semibold text-md-on-surface">
                    Android (Chrome / Edge / Brave)
                  </p>
                  <ol className="list-decimal space-y-1 pl-4">
                    <li>Open the app&apos;s standalone URL in Chrome on your Android phone.</li>
                    <li>Tap the <strong>⋮</strong> menu in the top-right corner.</li>
                    <li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>) and confirm.</li>
                  </ol>
                </div>
              )}

              <p className="text-[11px] text-md-outline">
                Once added, Kurobooru opens directly from your home screen with its Lush Green Material 3 icon, full-screen playback, and saved favourites &amp; settings.
              </p>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="rounded-full bg-md-primary-container px-4 py-2 text-xs font-semibold text-md-on-primary-container hover:bg-md-primary-container-hover"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
