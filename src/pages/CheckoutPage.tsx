import React, { useState } from 'react';
import { useCart } from '../context/CartContext';
import { storageService } from '../services/storageService';
import { Order, PaymentMethod, SiteSettings } from '../types';
import { formatPKR } from '../utils/format';
import { getPrimaryProductImage } from '../utils/media';
import {
  Lock,
  Copy,
  Check,
  AlertCircle,
  ShoppingBag,
  ChevronDown,
  HelpCircle
} from 'lucide-react';

interface CheckoutPageProps {
  onOrderPlaced: (order: Order) => void;
  onNavigate: (page: string, data?: any) => void;
  siteSettings?: SiteSettings;
}

const PAKISTANI_CITIES = [
  'Lahore',
  'Karachi',
  'Islamabad',
  'Rawalpindi',
  'Faisalabad',
  'Multan',
  'Peshawar',
  'Quetta',
  'Sialkot',
  'Gujranwala',
  'Hyderabad',
  'Abbottabad',
  'Bahawalpur',
  'Other City'
];

const PAKISTANI_PROVINCES = [
  'Punjab',
  'Sindh',
  'Khyber Pakhtunkhwa (KPK)',
  'Balochistan',
  'Islamabad Capital Territory',
  'Azad Jammu & Kashmir (AJK)',
  'Gilgit-Baltistan'
];

export const CheckoutPage: React.FC<CheckoutPageProps> = ({ onOrderPlaced, onNavigate, siteSettings: initialSettings }) => {
  const { items, subtotal, giftCharges, clearCart, setIsCartDrawerOpen } = useCart();

  const activeSettings = initialSettings || storageService.getSiteSettings();
  const isCodEnabled = activeSettings?.codEnabled !== false;

  const [formData, setFormData] = useState({
    fullName: '',
    phone: '',
    email: '',
    address: '',
    city: 'Lahore',
    province: 'Punjab',
    orderNotes: '',
    paymentMethod: (isCodEnabled ? 'cod' : 'bank_transfer') as PaymentMethod
  });

  // UI-only visual toggles matching Shopify checkout checkboxes
  const [marketingOptIn, setMarketingOptIn] = useState(true);
  const [saveInfoForNextTime, setSaveInfoForNextTime] = useState(false);
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);

  // Ensure formData paymentMethod switches to bank_transfer if COD is disabled in Admin
  React.useEffect(() => {
    if (!isCodEnabled && formData.paymentMethod === 'cod') {
      setFormData(prev => ({ ...prev, paymentMethod: 'bank_transfer' }));
    }
  }, [isCodEnabled]);

  const [discountCodeInput, setDiscountCodeInput] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState<{
    code: string;
    percentage: number;
    discountAmount: number;
  } | null>(null);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [isValidatingDiscount, setIsValidatingDiscount] = useState(false);

  const codDeliveryFee = typeof activeSettings?.codShippingFee === 'number' && !isNaN(activeSettings.codShippingFee) && activeSettings.codShippingFee >= 0
    ? activeSettings.codShippingFee
    : 260;
  const isBankTransfer = formData.paymentMethod === 'bank_transfer';
  const shippingFee = isBankTransfer ? 0 : codDeliveryFee;
  const discountAmount = appliedDiscount
    ? Math.round((subtotal * appliedDiscount.percentage) / 100)
    : 0;
  const finalTotal = Math.max(0, subtotal - discountAmount) + (giftCharges || 0) + shippingFee;

  const handleApplyDiscount = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanCode = discountCodeInput.trim().toUpperCase();
    if (!cleanCode) {
      setDiscountError('Please enter a discount code.');
      return;
    }
    setDiscountError(null);
    setIsValidatingDiscount(true);
    try {
      const res = await storageService.validateDiscount(cleanCode, subtotal);
      if (res.valid && res.percentage) {
        setAppliedDiscount({
          code: res.code || cleanCode,
          percentage: res.percentage,
          discountAmount: res.discountAmount || Math.round((subtotal * res.percentage) / 100)
        });
        setDiscountError(null);
        setDiscountCodeInput('');
      } else {
        setDiscountError(res.error || 'Invalid or expired discount code.');
        setAppliedDiscount(null);
      }
    } catch (err: any) {
      setDiscountError(err?.message || 'Could not apply discount.');
    } finally {
      setIsValidatingDiscount(false);
    }
  };

  const handleRemoveDiscount = () => {
    setAppliedDiscount(null);
    setDiscountError(null);
    setDiscountCodeInput('');
  };

  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedIban, setCopiedIban] = useState(false);

  const handleCopyIban = (iban: string) => {
    navigator.clipboard.writeText(iban);
    setCopiedIban(true);
    setTimeout(() => setCopiedIban(false), 2500);
  };

  const renderCheckoutHeader = () => (
    <header className="w-full bg-white border-b border-[#e5e5e5]">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[72px] flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="cursor-pointer focus:outline-none"
          aria-label="SOFYRA Home"
        >
          <span className="font-editorial text-2xl sm:text-[28px] tracking-[0.22em] font-normal text-black uppercase leading-none">
            SOFYRA
          </span>
        </button>

        <button
          type="button"
          onClick={() => setIsCartDrawerOpen(true)}
          className="p-2 -mr-2 text-[#1773B0] hover:text-[#125d8f] transition-colors cursor-pointer"
          aria-label="Open shopping bag"
        >
          <ShoppingBag className="w-5 h-5 stroke-[1.75]" />
        </button>
      </div>
    </header>
  );

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-white flex flex-col">
        {renderCheckoutHeader()}
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-white">
          <h2 className="text-2xl font-semibold tracking-tight text-black mb-2">
            Your Bag is Empty
          </h2>
          <p className="text-sm text-[#707070] max-w-sm mb-6">
            Please add fine jewellery pieces to your bag before proceeding to checkout.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('shop')}
            className="px-7 py-3.5 bg-[#1773B0] text-white text-sm font-semibold rounded-md hover:bg-[#125d8f] transition-colors cursor-pointer"
          >
            Continue shopping
          </button>
        </div>
      </div>
    );
  }

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing) return;
    setErrorMsg(null);

    // Form validation
    if (!formData.fullName.trim() || !formData.phone.trim() || !formData.address.trim()) {
      setErrorMsg('Please fill in all required shipping fields.');
      return;
    }

    setIsProcessing(true);

    // Re-verify applied discount code right before placing order so expired/inactive sale codes cannot be redeemed
    if (appliedDiscount) {
      try {
        const recheck = await storageService.validateDiscount(appliedDiscount.code, subtotal);
        if (!recheck.valid) {
          setAppliedDiscount(null);
          setDiscountError(recheck.error || 'This promo code has expired or is no longer active.');
          setErrorMsg(recheck.error || 'The applied promo code has expired. Please review your order total before placing your order.');
          setIsProcessing(false);
          return;
        }
      } catch {
        // Proceed to server verification fallback
      }
    }

    const hasAnyGiftWrap = items.some(item => item.giftOptions?.hasGiftWrap);
    const combinedGiftNotes = items
      .filter(item => item.giftOptions?.hasPersonalNote && item.giftOptions?.personalNote)
      .map(item => item.giftOptions!.personalNote!)
      .join('\n');

    setTimeout(() => {
      try {
        const effectivePaymentMethod: PaymentMethod = !isCodEnabled ? 'bank_transfer' : formData.paymentMethod;
        const effectiveShippingFee = effectivePaymentMethod === 'bank_transfer' ? 0 : codDeliveryFee;
        const effectiveTotal = Math.max(0, subtotal - discountAmount) + (giftCharges || 0) + effectiveShippingFee;

        const newOrder = storageService.saveOrder({
          customerName: formData.fullName,
          phone: formData.phone,
          email: formData.email,
          address: formData.address,
          city: formData.city,
          province: formData.province,
          orderNotes: formData.orderNotes,
          items: [...items],
          subtotal,
          shippingFee: effectiveShippingFee,
          discountAmount: discountAmount > 0 ? discountAmount : undefined,
          discountCode: appliedDiscount?.code,
          discountPercent: appliedDiscount?.percentage,
          giftCharges: giftCharges > 0 ? giftCharges : undefined,
          giftNote: combinedGiftNotes || undefined,
          hasGiftWrap: hasAnyGiftWrap || undefined,
          total: effectiveTotal,
          paymentMethod: effectivePaymentMethod
        });

        clearCart();
        setIsProcessing(false);
        onOrderPlaced(newOrder);
      } catch (err) {
        console.error(err);
        setIsProcessing(false);
        setErrorMsg('An error occurred while creating your order. Please try again.');
      }
    }, 800);
  };

  const renderOrderSummaryItemsAndDiscount = (idSuffix: string) => (
    <>
      {/* Line items with Shopify circular quantity badge */}
      <div className="space-y-4 max-h-80 overflow-y-auto pt-2 pr-1">
        {items.map(item => {
          const isRingItem =
            (item.product.category || '').toLowerCase().trim() === 'rings' ||
            (item.product.category || '').toLowerCase().trim() === 'ring';
          const entries = Object.entries(item.selectedVariantOptions || {});
          const sizeEntry = entries.find(([k]) => k.toLowerCase().includes('size'));
          const nonSizeEntries = entries.filter(([k]) => !k.toLowerCase().includes('size'));

          return (
            <div key={item.id} className="flex items-center justify-between gap-3.5 text-sm">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="relative shrink-0">
                  <img
                    src={getPrimaryProductImage(item.product.images)}
                    alt={item.product.name}
                    className="w-16 h-16 object-cover rounded-lg border border-[#e5e5e5] bg-white"
                  />
                  <span className="absolute -top-2 -right-2 min-w-[20px] h-5 px-1 rounded-full bg-[#666666] text-white text-[11px] font-semibold flex items-center justify-center leading-none tabular-nums">
                    {item.quantity}
                  </span>
                </div>

                <div className="min-w-0">
                  <h4 className="text-sm font-normal text-black truncate">
                    {item.product.name}
                  </h4>
                  <div className="text-xs text-[#707070] space-y-0.5 mt-0.5">
                    {nonSizeEntries.map(([k, v]) => (
                      <span key={k} className="block">
                        {v}
                      </span>
                    ))}
                    {isRingItem ? (
                      <span className="block">Adjustable — One Size</span>
                    ) : (
                      sizeEntry && <span className="block">{sizeEntry[1]}</span>
                    )}
                    {item.giftOptions?.hasPersonalNote && (
                      <span className="block italic">
                        Note: "{item.giftOptions.personalNote || 'Personal Note'}" (+Rs. 350)
                      </span>
                    )}
                    {item.giftOptions?.hasGiftWrap && (
                      <span className="block">Gift Wrap (+Rs. 520)</span>
                    )}
                  </div>
                </div>
              </div>

              <span className="text-sm font-normal text-black tabular-nums shrink-0">
                {formatPKR(item.unitPrice * item.quantity)}
              </span>
            </div>
          );
        })}
      </div>

      {/* Discount code input matching Shopify */}
      <div className="pt-4">
        {appliedDiscount ? (
          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-md border border-[#d9d9d9] bg-[#f5f5f5] text-sm">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-black uppercase tracking-wide">
                {appliedDiscount.code}
              </span>
              <span className="text-xs text-[#707070]">
                ({appliedDiscount.percentage}% OFF)
              </span>
            </div>
            <button
              type="button"
              onClick={handleRemoveDiscount}
              className="text-xs text-[#1773B0] hover:underline font-medium cursor-pointer"
            >
              Remove
            </button>
          </div>
        ) : (
          <div>
            <div className="flex gap-2.5">
              <input
                type="text"
                id={`checkout-discount-input-${idSuffix}`}
                value={discountCodeInput}
                onChange={(e) => {
                  setDiscountCodeInput(e.target.value.toUpperCase());
                  if (discountError) setDiscountError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleApplyDiscount();
                  }
                }}
                placeholder="Discount code"
                className="flex-1 min-w-0 px-3.5 py-3 text-sm bg-white border border-[#d9d9d9] rounded-md text-black placeholder:text-[#707070] focus:outline-none focus:border-[#1773B0] focus:ring-1 focus:ring-[#1773B0]"
              />
              <button
                type="button"
                id={`btn-apply-discount-${idSuffix}`}
                disabled={isValidatingDiscount || !discountCodeInput.trim()}
                onClick={() => handleApplyDiscount()}
                className={`px-4 py-3 rounded-md border text-sm font-medium transition-colors cursor-pointer shrink-0 ${
                  discountCodeInput.trim()
                    ? 'bg-[#1773B0] border-[#1773B0] text-white hover:bg-[#125d8f]'
                    : 'bg-[#f5f5f5] border-[#d9d9d9] text-[#a3a3a3] cursor-not-allowed'
                }`}
              >
                {isValidatingDiscount ? 'Applying...' : 'Apply'}
              </button>
            </div>
            {discountError && (
              <p className="text-xs text-red-600 mt-1.5">{discountError}</p>
            )}
          </div>
        )}
      </div>

      {/* Subtotal / Discount / Gift / Shipping / Total */}
      <div className="pt-4 space-y-2.5 text-sm text-black">
        <div className="flex justify-between items-center">
          <span className="text-[#333333]">Subtotal</span>
          <span className="tabular-nums">{formatPKR(subtotal)}</span>
        </div>

        {appliedDiscount && discountAmount > 0 && (
          <div className="flex justify-between items-center text-[#1773B0]">
            <span>Discount ({appliedDiscount.code} &bull; {appliedDiscount.percentage}%)</span>
            <span className="tabular-nums">-{formatPKR(discountAmount)}</span>
          </div>
        )}

        {giftCharges > 0 && (
          <div className="flex justify-between items-center">
            <span className="text-[#333333]">Gift Options</span>
            <span className="tabular-nums">+{formatPKR(giftCharges)}</span>
          </div>
        )}

        <div className="flex justify-between items-center">
          <span className="inline-flex items-center gap-1.5 text-[#333333]">
            <span>Shipping</span>
            <HelpCircle className="w-3.5 h-3.5 text-[#707070]" />
          </span>
          <span className="tabular-nums">
            {isBankTransfer ? (
              <span className="text-emerald-700 font-medium">FREE SHIPPING</span>
            ) : (
              formatPKR(codDeliveryFee)
            )}
          </span>
        </div>

        <div className="pt-3 flex justify-between items-baseline">
          <span className="text-[17px] font-semibold text-black">Total</span>
          <div className="flex items-baseline gap-2">
            <span className="text-xs text-[#707070] uppercase">PKR</span>
            <span className="text-[19px] font-semibold text-black tabular-nums">
              {formatPKR(finalTotal)}
            </span>
          </div>
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-white text-black">
      {/* 1. Top Checkout Header with SOFYRA logo left & blue bag icon right */}
      {renderCheckoutHeader()}

      {/* 2. Mobile Expandable Order Summary Strip (Matches Outfitters Screenshot 1) */}
      <div className="lg:hidden bg-[#f5f5f5] border-b border-[#e5e5e5]">
        <button
          type="button"
          onClick={() => setMobileSummaryOpen(prev => !prev)}
          className="w-full px-4 sm:px-6 py-4 flex items-center justify-between cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 text-sm text-[#1773B0] font-normal">
            <span>{mobileSummaryOpen ? 'Hide order summary' : 'Order summary'}</span>
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-200 ${
                mobileSummaryOpen ? 'rotate-180' : ''
              }`}
            />
          </span>
          <span className="text-base font-semibold text-black tabular-nums">
            {formatPKR(finalTotal)}
          </span>
        </button>

        {mobileSummaryOpen && (
          <div className="px-4 sm:px-6 pb-5 pt-2 border-t border-[#e5e5e5] bg-white space-y-4">
            {renderOrderSummaryItemsAndDiscount('mobile-top')}
          </div>
        )}
      </div>

      {/* 3. Main Responsive Two-Column Checkout Grid */}
      <form onSubmit={handleSubmitOrder}>
        <div className="max-w-[1100px] mx-auto grid grid-cols-1 lg:grid-cols-12">

          {/* LEFT COLUMN: Contact, Delivery, Shipping method, Payment, Billing address */}
          <div className="lg:col-span-7 px-4 sm:px-6 lg:pl-8 lg:pr-12 py-6 lg:py-10 space-y-7 bg-white">

            {errorMsg && (
              <div className="p-3.5 rounded-md border border-red-300 bg-red-50 text-red-700 text-xs">
                {errorMsg}
              </div>
            )}

            {/* Contact Section */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[21px] font-semibold text-black tracking-tight">
                  Contact
                </h2>
              </div>

              <div className="relative">
                <input
                  type="email"
                  value={formData.email}
                  onChange={e => setFormData({ ...formData, email: e.target.value })}
                  placeholder="Email (for order receipt)"
                  className="w-full bg-white border border-[#d9d9d9] rounded-md px-3.5 py-3 pr-10 text-sm text-black placeholder:text-[#707070] focus:border-[#1773B0] focus:ring-1 focus:ring-[#1773B0] focus:outline-none transition-colors"
                />
                <HelpCircle
                  className="w-4 h-4 text-[#707070] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
              </div>

              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none pt-0.5">
                <span
                  className={`w-[18px] h-[18px] rounded flex items-center justify-center border transition-colors ${
                    marketingOptIn
                      ? 'bg-[#1773B0] border-[#1773B0] text-white'
                      : 'bg-white border-[#d9d9d9]'
                  }`}
                >
                  {marketingOptIn && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <input
                  type="checkbox"
                  checked={marketingOptIn}
                  onChange={e => setMarketingOptIn(e.target.checked)}
                  className="sr-only"
                />
                <span className="text-sm text-black">Email me with news and offers</span>
              </label>
            </section>

            {/* Delivery Section */}
            <section className="space-y-3">
              <h2 className="text-[21px] font-semibold text-black tracking-tight">
                Delivery
              </h2>

              <div className="space-y-3">
                {/* City dropdown (Shopify stacked floating-label style) */}
                <div className="relative border border-[#d9d9d9] rounded-md bg-white px-3.5 pt-5 pb-2 focus-within:border-[#1773B0] focus-within:ring-1 focus-within:ring-[#1773B0]">
                  <label className="text-[11px] text-[#707070] absolute top-1.5 left-3.5 pointer-events-none">
                    City
                  </label>
                  <select
                    value={formData.city}
                    onChange={e => setFormData({ ...formData, city: e.target.value })}
                    className="w-full text-sm text-black bg-transparent focus:outline-none appearance-none pr-6 cursor-pointer"
                  >
                    {PAKISTANI_CITIES.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-[#707070] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>

                {/* Province dropdown (Shopify stacked floating-label style) */}
                <div className="relative border border-[#d9d9d9] rounded-md bg-white px-3.5 pt-5 pb-2 focus-within:border-[#1773B0] focus-within:ring-1 focus-within:ring-[#1773B0]">
                  <label className="text-[11px] text-[#707070] absolute top-1.5 left-3.5 pointer-events-none">
                    Province
                  </label>
                  <select
                    value={formData.province}
                    onChange={e => setFormData({ ...formData, province: e.target.value })}
                    className="w-full text-sm text-black bg-transparent focus:outline-none appearance-none pr-6 cursor-pointer"
                  >
                    {PAKISTANI_PROVINCES.map(p => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-[#707070] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>

                {/* Full Name */}
                <input
                  type="text"
                  required
                  value={formData.fullName}
                  onChange={e => setFormData({ ...formData, fullName: e.target.value })}
                  placeholder="Full name"
                  className="w-full bg-white border border-[#d9d9d9] rounded-md px-3.5 py-3 text-sm text-black placeholder:text-[#707070] focus:border-[#1773B0] focus:ring-1 focus:ring-[#1773B0] focus:outline-none transition-colors"
                />

                {/* Street Address */}
                <input
                  type="text"
                  required
                  value={formData.address}
                  onChange={e => setFormData({ ...formData, address: e.target.value })}
                  placeholder="Address"
                  className="w-full bg-white border border-[#d9d9d9] rounded-md px-3.5 py-3 text-sm text-black placeholder:text-[#707070] focus:border-[#1773B0] focus:ring-1 focus:ring-[#1773B0] focus:outline-none transition-colors"
                />

                {/* Order Delivery Notes */}
                <input
                  type="text"
                  value={formData.orderNotes}
                  onChange={e => setFormData({ ...formData, orderNotes: e.target.value })}
                  placeholder="Apartment, landmark, or delivery notes (optional)"
                  className="w-full bg-white border border-[#d9d9d9] rounded-md px-3.5 py-3 text-sm text-black placeholder:text-[#707070] focus:border-[#1773B0] focus:ring-1 focus:ring-[#1773B0] focus:outline-none transition-colors"
                />

                {/* Phone */}
                <div className="relative">
                  <input
                    type="tel"
                    required
                    value={formData.phone}
                    onChange={e => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="Phone"
                    className="w-full bg-white border border-[#d9d9d9] rounded-md px-3.5 py-3 pr-10 text-sm text-black placeholder:text-[#707070] focus:border-[#1773B0] focus:ring-1 focus:ring-[#1773B0] focus:outline-none transition-colors"
                  />
                  <HelpCircle
                    className="w-4 h-4 text-[#707070] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>

                <label className="inline-flex items-center gap-2.5 cursor-pointer select-none pt-0.5">
                  <span
                    className={`w-[18px] h-[18px] rounded flex items-center justify-center border transition-colors ${
                      saveInfoForNextTime
                        ? 'bg-[#1773B0] border-[#1773B0] text-white'
                        : 'bg-white border-[#d9d9d9]'
                    }`}
                  >
                    {saveInfoForNextTime && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                  <input
                    type="checkbox"
                    checked={saveInfoForNextTime}
                    onChange={e => setSaveInfoForNextTime(e.target.checked)}
                    className="sr-only"
                  />
                  <span className="text-sm text-black">Save this information for next time</span>
                </label>
              </div>
            </section>

            {/* Shipping method section (Matches Outfitters Screenshot 2) */}
            <section className="space-y-3">
              <h2 className="text-[21px] font-semibold text-black tracking-tight">
                Shipping method
              </h2>

              <div className="rounded-md border border-[#d9d9d9] overflow-hidden divide-y divide-[#d9d9d9]">
                {isCodEnabled && (
                  <label
                    className={`flex items-start justify-between gap-3 p-4 cursor-pointer transition-colors ${
                      formData.paymentMethod === 'cod'
                        ? 'bg-[#f0f5ff] ring-1 ring-inset ring-[#1773B0]'
                        : 'bg-white hover:bg-[#fafafa]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center transition-colors ${
                          formData.paymentMethod === 'cod'
                            ? 'border-[5.5px] border-[#1773B0] bg-white'
                            : 'border border-[#d9d9d9] bg-white'
                        }`}
                      />
                      <input
                        type="radio"
                        name="shippingMethodOption"
                        value="cod"
                        checked={formData.paymentMethod === 'cod'}
                        onChange={() => setFormData({ ...formData, paymentMethod: 'cod' })}
                        className="sr-only"
                      />
                      <div>
                        <div className="text-sm font-medium text-black">
                          STANDARD NATIONWIDE DELIVERY
                        </div>
                        <div className="text-[13px] text-[#555555] mt-0.5">
                          Cash on Delivery (COD)
                        </div>
                      </div>
                    </div>
                    <span className="text-sm font-medium text-black tabular-nums shrink-0">
                      Rs. {codDeliveryFee}
                    </span>
                  </label>
                )}

                <label
                  className={`flex items-start justify-between gap-3 p-4 cursor-pointer transition-colors ${
                    formData.paymentMethod === 'bank_transfer'
                      ? 'bg-[#f0f5ff] ring-1 ring-inset ring-[#1773B0]'
                      : 'bg-white hover:bg-[#fafafa]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`mt-0.5 w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center transition-colors ${
                        formData.paymentMethod === 'bank_transfer'
                          ? 'border-[5.5px] border-[#1773B0] bg-white'
                          : 'border border-[#d9d9d9] bg-white'
                      }`}
                    />
                    <input
                      type="radio"
                      name="shippingMethodOption"
                      value="bank_transfer"
                      checked={formData.paymentMethod === 'bank_transfer'}
                      onChange={() => setFormData({ ...formData, paymentMethod: 'bank_transfer' })}
                      className="sr-only"
                    />
                    <div>
                      <div className="text-sm font-medium text-black">
                        FREE SHIPPING
                      </div>
                      <div className="text-[13px] text-[#555555] mt-0.5">
                        Bank Transfer
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {codDeliveryFee > 0 && (
                      <span className="text-xs text-[#707070] line-through block tabular-nums">
                        Rs. {codDeliveryFee}
                      </span>
                    )}
                    <span className="text-sm font-medium text-emerald-700">
                      FREE SHIPPING
                    </span>
                  </div>
                </label>
              </div>
            </section>

            {/* Payment section (Matches Outfitters Screenshots 2 & 3) */}
            <section className="space-y-3">
              <div>
                <h2 className="text-[21px] font-semibold text-black tracking-tight">
                  Payment
                </h2>
                <p className="text-[13px] text-[#707070] mt-1">
                  All transactions are secure and encrypted.
                </p>
              </div>

              {!isCodEnabled && (
                <div className="p-3.5 rounded-md bg-[#f5f5f5] border border-[#d9d9d9] text-xs text-[#555555] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-[#707070] shrink-0" />
                  <span>
                    Cash on Delivery is currently unavailable. Please complete your order securely via Direct Bank Transfer below.
                  </span>
                </div>
              )}

              <div className="rounded-md border border-[#d9d9d9] overflow-hidden divide-y divide-[#d9d9d9]">
                {/* Bank Transfer Payment Option */}
                <div>
                  <label
                    className={`flex items-center justify-between gap-3 px-4 py-3.5 cursor-pointer transition-colors ${
                      formData.paymentMethod === 'bank_transfer'
                        ? 'bg-[#f0f5ff] ring-1 ring-inset ring-[#1773B0]'
                        : 'bg-white hover:bg-[#fafafa]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center transition-colors ${
                          formData.paymentMethod === 'bank_transfer'
                            ? 'border-[5.5px] border-[#1773B0] bg-white'
                            : 'border border-[#d9d9d9] bg-white'
                        }`}
                      />
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="bank_transfer"
                        checked={formData.paymentMethod === 'bank_transfer'}
                        onChange={() => setFormData({ ...formData, paymentMethod: 'bank_transfer' })}
                        className="sr-only"
                      />
                      <span className="text-sm font-medium text-black">
                        Bank Transfer
                      </span>
                    </div>
                    <span className="text-xs font-semibold text-emerald-700 tracking-wide">
                      FREE SHIPPING
                    </span>
                  </label>

                  {formData.paymentMethod === 'bank_transfer' && (
                    <div className="bg-[#f5f5f5] border-t border-[#d9d9d9] p-4 space-y-2.5 text-sm">
                      <div className="bg-white border border-[#d9d9d9] rounded-md px-3.5 py-2.5 flex items-center justify-between">
                        <span className="text-xs text-[#707070]">Bank Name</span>
                        <span className="text-sm font-medium text-black">Habib Bank Limited (HBL)</span>
                      </div>

                      <div className="bg-white border border-[#d9d9d9] rounded-md px-3.5 py-2.5 flex items-center justify-between">
                        <span className="text-xs text-[#707070]">Account Number</span>
                        <span className="font-mono text-sm font-medium text-black">0053727000158003</span>
                      </div>

                      <div className="bg-white border border-[#d9d9d9] rounded-md px-3.5 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-[11px] text-[#707070] block">HBL IBAN</span>
                          <span className="font-mono text-sm font-semibold text-black break-all">
                            PK12HABB0053727000158003
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyIban('PK12HABB0053727000158003')}
                          className="px-3 py-1.5 text-xs font-medium rounded border border-[#d9d9d9] bg-white text-black hover:border-black transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          {copiedIban ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy IBAN</span>
                            </>
                          )}
                        </button>
                      </div>

                      <p className="text-xs text-[#555555] pt-0.5 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-[#707070] shrink-0" />
                        <span>
                          Please share transaction confirmation receipt or screenshot on WhatsApp after placing order.
                        </span>
                      </p>
                    </div>
                  )}
                </div>

                {/* Cash on Delivery Payment Option */}
                {isCodEnabled && (
                  <div>
                    <label
                      className={`flex items-center justify-between gap-3 px-4 py-3.5 cursor-pointer transition-colors ${
                        formData.paymentMethod === 'cod'
                          ? 'bg-[#f0f5ff] ring-1 ring-inset ring-[#1773B0]'
                          : 'bg-white hover:bg-[#fafafa]'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className={`w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center transition-colors ${
                            formData.paymentMethod === 'cod'
                              ? 'border-[5.5px] border-[#1773B0] bg-white'
                              : 'border border-[#d9d9d9] bg-white'
                          }`}
                        />
                        <input
                          type="radio"
                          name="paymentMethod"
                          value="cod"
                          checked={formData.paymentMethod === 'cod'}
                          onChange={() => setFormData({ ...formData, paymentMethod: 'cod' })}
                          className="sr-only"
                        />
                        <span className="text-sm font-medium text-black">
                          Cash on Delivery (COD)
                        </span>
                      </div>
                      <span className="text-sm font-medium text-black tabular-nums">
                        Rs. {codDeliveryFee}
                      </span>
                    </label>

                    {formData.paymentMethod === 'cod' && (
                      <div className="bg-[#f5f5f5] border-t border-[#d9d9d9] px-4 py-3 text-xs text-[#555555]">
                        Shipping fee: Rs. {codDeliveryFee} &bull; Pay in cash upon delivery to your doorstep anywhere in Pakistan.
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Mobile Order Summary & Full-Width Blue Submit Button (Matches Outfitters Screenshot 4) */}
            <div className="lg:hidden pt-6 border-t border-[#e5e5e5] space-y-4">
              <h2 className="text-[21px] font-semibold text-black tracking-tight">
                Order summary
              </h2>

              {renderOrderSummaryItemsAndDiscount('mobile-bottom')}

              <div className="pt-3 space-y-4">
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="w-full py-4 rounded-md bg-[#1773B0] hover:bg-[#125d8f] disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-white text-base font-semibold cursor-pointer"
                >
                  {isProcessing ? 'Confirming order...' : 'Complete order'}
                </button>

                <div className="pt-2 border-t border-[#e5e5e5]">
                  <button
                    type="button"
                    onClick={() => onNavigate('policies')}
                    className="text-xs text-[#1773B0] underline hover:text-[#125d8f] cursor-pointer"
                  >
                    Terms and policies
                  </button>
                </div>
              </div>
            </div>

          </div>

          {/* RIGHT COLUMN (Desktop): Sticky Order Summary & Submit Button */}
          <div className="hidden lg:block lg:col-span-5 lg:border-l lg:border-[#e5e5e5] bg-white lg:pl-10 lg:pr-8 py-10">
            <div className="lg:sticky lg:top-8 space-y-4">
              <h2 className="text-[21px] font-semibold text-black tracking-tight">
                Order summary
              </h2>

              {renderOrderSummaryItemsAndDiscount('desktop')}

              <div className="pt-4 space-y-4">
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="w-full py-4 rounded-md bg-[#1773B0] hover:bg-[#125d8f] disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-white text-base font-semibold cursor-pointer"
                >
                  {isProcessing ? 'Confirming order...' : 'Complete order'}
                </button>

                <div className="pt-3 border-t border-[#e5e5e5]">
                  <button
                    type="button"
                    onClick={() => onNavigate('policies')}
                    className="text-xs text-[#1773B0] underline hover:text-[#125d8f] cursor-pointer"
                  >
                    Terms and policies
                  </button>
                </div>
              </div>
            </div>
          </div>

        </div>
      </form>
    </div>
  );
};
