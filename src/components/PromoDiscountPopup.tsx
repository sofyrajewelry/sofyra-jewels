import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, X } from 'lucide-react';
import { useCart } from '../context/CartContext';

interface PromoDiscountPopupProps {
  isOpen: boolean;
  onClose: () => void;
  discountCode: string;
  discountPercentage: number;
}

export const PromoDiscountPopup: React.FC<PromoDiscountPopupProps> = ({
  isOpen,
  onClose,
  discountCode,
  discountPercentage
}) => {
  const { setIsCartDrawerOpen } = useCart();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      setCopied(false);
      setIsCartDrawerOpen(false);
    }
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [isOpen, discountCode, setIsCartDrawerOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleCopyCode = async () => {
    if (!discountCode) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(discountCode);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      const tempInput = document.createElement('input');
      tempInput.value = discountCode;
      tempInput.setAttribute('readonly', '');
      tempInput.style.position = 'absolute';
      tempInput.style.left = '-9999px';
      document.body.appendChild(tempInput);
      tempInput.select();
      document.execCommand('copy');
      document.body.removeChild(tempInput);
    }

    setCopied(true);
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  const shouldShow = isOpen && Boolean(discountCode);

  return (
    <AnimatePresence>
      {shouldShow && (
        <div
          className="fixed top-3.5 sm:top-6 inset-x-0 z-[70] flex justify-center px-3.5 sm:px-4 pointer-events-none"
          role="dialog"
          aria-modal="false"
          aria-labelledby="sofyra-promo-popup-heading"
        >
          {/* Floating white card matching existing design without full-screen overlay */}
          <motion.div
            initial={{ opacity: 0, y: -14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-auto relative w-full max-w-[430px] sm:max-w-[490px] bg-white text-black rounded-2xl border border-neutral-200/80 shadow-[0_14px_40px_rgba(0,0,0,0.14),0_2px_10px_rgba(0,0,0,0.06)] px-4 py-4 sm:px-5 sm:py-4.5"
          >
            {/* Close (X) icon in top-right corner */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close promotion popup"
              className="absolute top-3 right-3 w-7 h-7 rounded-full flex items-center justify-center text-black/75 hover:text-black hover:bg-neutral-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4 stroke-[2]" />
            </button>

            <div className="flex items-center gap-3.5 sm:gap-4">
              {/* Small SOFYRA branding on the left side */}
              <div className="shrink-0">
                <span className="text-[11px] sm:text-xs font-bold tracking-[0.14em] uppercase text-black">
                  SOFYRA
                </span>
              </div>

              {/* Right content column */}
              <div className="flex-1 min-w-0">
                <h3
                  id="sofyra-promo-popup-heading"
                  className="text-[13px] sm:text-[14px] font-bold tracking-[0.02em] uppercase text-black leading-snug pr-6"
                >
                  A LITTLE SOMETHING FOR YOU ♡
                </h3>

                <p className="mt-1 text-[12px] sm:text-[12.5px] text-neutral-800 leading-snug pr-2">
                  Enjoy {discountPercentage}% OFF your order. Use the code below at checkout.
                </p>

                {/* Dashed-outline code box with COPY CODE button */}
                <div className="mt-3.5 flex items-center justify-between gap-2.5 flex-wrap">
                  <div className="inline-flex items-center gap-2.5 border-[1.5px] border-dashed border-neutral-700 rounded-md px-3 py-2 bg-white max-w-full">
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="text-[11px] font-semibold tracking-[0.06em] uppercase text-neutral-600 hover:text-black transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1"
                    >
                      {copied ? (
                        <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                          <Check className="w-3 h-3" />
                          <span>COPIED!</span>
                        </span>
                      ) : (
                        <span>COPY CODE</span>
                      )}
                    </button>
                    <span className="text-[13px] font-bold tracking-[0.06em] uppercase text-black select-all">
                      {discountCode}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
