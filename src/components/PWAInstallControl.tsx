import { Download, Share, WifiOff, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallControl() {
  const { canPromptInstall, isInstalled, isIOS, isSafari, isOnline, promptInstall } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  const handleClick = async () => {
    if (canPromptInstall) {
      await promptInstall();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {!isInstalled && (
        <button
          type="button"
          data-testid="pwa-install-btn"
          onClick={handleClick}
          className="ctrl-btn focus-ring inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold whitespace-nowrap text-[#00f3ff] border-[#00f3ff]/45 bg-[#00f3ff]/10 hover:bg-[#00f3ff]/20 hover:border-[#00f3ff]"
        >
          <Download size={14} aria-hidden="true" />
          <span>تثبيت التطبيق</span>
        </button>
      )}

      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-4 z-40 inline-flex items-center gap-2 rounded-xl border border-[#ffdd00]/55 bg-[#090a16]/95 px-3.5 py-2 text-xs font-bold text-[#ffdd00] shadow-lg"
        >
          <WifiOff size={14} aria-hidden="true" />
          <span>وضع عدم الاتصال — اللعب ضد الذكاء متاح</span>
        </div>
      )}

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#05060f]/82 p-4"
        >
          <div className="cyber-card modal-enter w-full max-w-sm rounded-[26px] p-6 text-right">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2
                id="pwa-guide-title"
                className="text-lg font-black text-[#00f3ff]"
              >
                إضافة التطبيق للشاشة الرئيسية
              </h2>
              <button
                type="button"
                aria-label="إغلاق نافذة التثبيت"
                onClick={() => setShowGuide(false)}
                className="focus-ring flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white hover:border-[#ff007f]"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            {isIOS || isSafari ? (
              <ol className="space-y-2.5 text-sm leading-relaxed text-[#d6dbff]">
                <li className="flex items-start gap-2">
                  <span className="font-black text-[#00f3ff]">1.</span>
                  <span className="inline-flex flex-wrap items-center gap-1">
                    اضغط على زر المشاركة
                    <Share size={15} className="inline text-[#00f3ff]" aria-hidden="true" />
                    في شريط Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-black text-[#00f3ff]">2.</span>
                  <span>
                    مرّر للأسفل واختر <strong className="text-white">إضافة إلى الشاشة الرئيسية</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-black text-[#00f3ff]">3.</span>
                  <span>
                    اضغط <strong className="text-white">إضافة</strong> وسيظهر التطبيق مباشرة بدون متجر.
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-sm leading-relaxed text-[#d6dbff]">
                <li className="flex items-start gap-2">
                  <span className="font-black text-[#00f3ff]">1.</span>
                  <span>افتح قائمة المتصفح (⋮) في الأعلى.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-black text-[#00f3ff]">2.</span>
                  <span>
                    اختر <strong className="text-white">تثبيت التطبيق</strong> أو{' '}
                    <strong className="text-white">إضافة إلى الشاشة الرئيسية</strong>.
                  </span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="btn-create focus-ring mt-5 min-h-11 w-full cursor-pointer rounded-2xl px-4 py-2.5 text-sm font-extrabold text-white"
            >
              فهمت
            </button>
          </div>
        </div>
      )}
    </>
  );
}
