import { useMemo, useState } from 'react';
import { CheckCircle2, Layers, ShoppingBag, ShoppingCart, Trash2 } from 'lucide-react';
import { COLOR_OPTIONS, CONFIGURABLE_MODELS } from '../data/catalogSeeder';
import {
  AgeGroupType,
  CartItem,
  ColorCode,
  GenderType,
  PaymentMethod,
  ProductBundle,
  SimpleSku,
} from '../types/catalog';

interface VirtualStorefrontPageProps {
  skus: SimpleSku[];
  bundles?: ProductBundle[];
  onPlaceOrder: (payload: {
    customerName: string;
    phone: string;
    city: string;
    paymentMethod: PaymentMethod;
    cart: CartItem[];
  }) => Promise<{ ok: boolean; message: string; orderId?: string }>;
}

export function VirtualStorefrontPage({ skus, bundles = [], onPlaceOrder }: VirtualStorefrontPageProps) {
  const [genderFilter, setGenderFilter] = useState<'all' | GenderType>('all');
  const [ageFilter, setAgeFilter] = useState<'all' | AgeGroupType>('all');
  const [colorFilter, setColorFilter] = useState<'all' | ColorCode>('all');
  const [sizeFilter, setSizeFilter] = useState<string>('all');

  const [selectedModelId, setSelectedModelId] = useState<string>(CONFIGURABLE_MODELS[0].id);
  const [selectedColor, setSelectedColor] = useState<ColorCode>('BLK');
  const [selectedSize, setSelectedSize] = useState<string>('EU 42');

  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerName, setCustomerName] = useState('طارق بن عبدالله المنصور');
  const [phone, setPhone] = useState('+966509112233');
  const [city, setCity] = useState('الرياض');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('مدى');
  const [checkoutFeedback, setCheckoutFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const uniqueSizes = useMemo(() => Array.from(new Set(skus.map((s) => s.size))), [skus]);

  const filteredModels = useMemo(() => {
    return CONFIGURABLE_MODELS.filter((model) => {
      if (genderFilter !== 'all' && model.gender !== genderFilter) return false;
      const modelSkus = skus.filter((s) => s.modelId === model.id);
      return modelSkus.some((s) => {
        if (ageFilter !== 'all' && s.ageGroup !== ageFilter) return false;
        if (colorFilter !== 'all' && s.colorCode !== colorFilter) return false;
        if (sizeFilter !== 'all' && s.size !== sizeFilter) return false;
        return true;
      });
    });
  }, [skus, genderFilter, ageFilter, colorFilter, sizeFilter]);

  const activeModel =
    CONFIGURABLE_MODELS.find((m) => m.id === selectedModelId) ?? filteredModels[0] ?? CONFIGURABLE_MODELS[0];

  const modelColorSkus = useMemo(
    () => skus.filter((s) => s.modelId === activeModel.id && s.colorCode === selectedColor),
    [skus, activeModel.id, selectedColor]
  );

  const activeSku =
    modelColorSkus.find((s) => s.size === selectedSize) ?? modelColorSkus[0];

  const activeTotalStock = activeSku
    ? activeSku.stock.RUH + activeSku.stock.JED + activeSku.stock.DMM
    : 0;

  const handleSelectModel = (modelId: string) => {
    setSelectedModelId(modelId);
    const firstMatch = skus.find((s) => s.modelId === modelId && s.colorCode === selectedColor);
    if (firstMatch) setSelectedSize(firstMatch.size);
    setCheckoutFeedback(null);
  };

  const handleAddToCart = () => {
    if (!activeSku || activeTotalStock <= 0) return;
    setCart((prev) => {
      const existing = prev.find((c) => c.sku === activeSku.sku);
      if (existing) {
        if (existing.qty >= activeTotalStock) return prev;
        return prev.map((c) => (c.sku === activeSku.sku ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, { sku: activeSku.sku, qty: 1 }];
    });
    setCheckoutFeedback(null);
  };

  const bundleAvailableQty = (bundle: ProductBundle): number => {
    if (!bundle.active || bundle.components.length === 0) return 0;
    return Math.min(
      ...bundle.components.map((c) => {
        const s = skus.find((x) => x.sku === c.sku);
        if (!s || c.qty <= 0) return 0;
        const tot = s.stock.RUH + s.stock.JED + s.stock.DMM;
        return Math.floor(tot / c.qty);
      })
    );
  };

  const handleAddBundleToCart = (bundle: ProductBundle) => {
    const avail = bundleAvailableQty(bundle);
    if (avail <= 0) return;
    setCart((prev) => {
      const existing = prev.find((c) => c.sku === bundle.bundleSku);
      if (existing) {
        if (existing.qty >= avail) return prev;
        return prev.map((c) => (c.sku === bundle.bundleSku ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, { sku: bundle.bundleSku, qty: 1 }];
    });
    setCheckoutFeedback(null);
  };

  const cartDetails = cart
    .map((item) => {
      const bundleObj = bundles.find((b) => b.bundleSku === item.sku);
      if (bundleObj) {
        return {
          sku: item.sku,
          qty: item.qty,
          label: bundleObj.nameAr,
          sublabel: `حزمة (${bundleObj.components.map((c) => `${c.sku}×${c.qty}`).join(' + ')})`,
          unitPriceSar: bundleObj.bundlePriceSar,
        };
      }
      const skuObj = skus.find((s) => s.sku === item.sku);
      if (!skuObj) return null;
      return {
        sku: item.sku,
        qty: item.qty,
        label: skuObj.modelName,
        sublabel: `${skuObj.colorName} · ${skuObj.size}`,
        unitPriceSar: skuObj.priceSar,
      };
    })
    .filter((x): x is { sku: string; qty: number; label: string; sublabel: string; unitPriceSar: number } => x !== null);

  const cartTotalSar = cartDetails.reduce((sum, item) => sum + item.qty * item.unitPriceSar, 0);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) return;
    const res = await onPlaceOrder({
      customerName,
      phone,
      city,
      paymentMethod,
      cart,
    });
    setCheckoutFeedback(res);
    if (res.ok) {
      setCart([]);
    }
  };

  return (
    <div className="space-y-6">
      {/* Storefront Filter Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <p className="text-xs text-teal-700 font-medium">متصل لحظياً بمخزون الـ 1,000 SKU ونظام ERP</p>
            <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-teal-700" />
              تطبيق المبيعات الافتراضي — أزياء وأحذية الخليج
            </h2>
          </div>
          <div className="text-xs font-mono text-slate-700 tabular-nums">
            السلة: <strong>{cart.reduce((s, c) => s + c.qty, 0)}</strong> قطعة ·{' '}
            <strong>{cartTotalSar.toLocaleString()} ر.س</strong>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <select
            value={genderFilter}
            onChange={(e) => setGenderFilter(e.target.value as 'all' | GenderType)}
            className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          >
            <option value="all">الجنس: الكل</option>
            <option value="رجالي">رجالي</option>
            <option value="نسائي">نسائي</option>
            <option value="للجنسين">للجنسين</option>
          </select>

          <select
            value={ageFilter}
            onChange={(e) => setAgeFilter(e.target.value as 'all' | AgeGroupType)}
            className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          >
            <option value="all">الفئة العمرية: الكل</option>
            <option value="بالغون">بالغون</option>
            <option value="شباب">شباب</option>
            <option value="أطفال">أطفال</option>
          </select>

          <select
            value={colorFilter}
            onChange={(e) => setColorFilter(e.target.value as 'all' | ColorCode)}
            className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          >
            <option value="all">اللون: الكل</option>
            {COLOR_OPTIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={sizeFilter}
            onChange={(e) => setSizeFilter(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          >
            <option value="all">المقاس: الكل</option>
            {uniqueSizes.map((sz) => (
              <option key={sz} value={sz}>
                {sz}
              </option>
            ))}
          </select>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 10 Models Catalog Grid */}
        <section className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {filteredModels.map((model) => {
            const isSelected = activeModel.id === model.id;
            return (
              <button
                key={model.id}
                type="button"
                onClick={() => handleSelectModel(model.id)}
                className={`text-right bg-white rounded-xl border overflow-hidden transition-transform hover:-translate-y-0.5 cursor-pointer ${
                  isSelected ? 'border-teal-700 ring-1 ring-teal-700' : 'border-slate-200'
                }`}
              >
                <div className="aspect-4/3 bg-slate-100 relative overflow-hidden">
                  {model.imageUrl ? (
                    <img
                      src={model.imageUrl}
                      alt={model.nameAr}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                </div>
                <div className="p-3 space-y-1">
                  <div className="text-[11px] text-slate-500">
                    {model.category === 'footwear' ? 'أحذية' : 'ملابس'} · {model.gender}
                  </div>
                  <div className="text-xs font-bold text-slate-900 truncate">{model.nameAr}</div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-teal-800">
                    ابتداءً من {Math.round(model.basePriceSar * 0.7)} ر.س
                  </div>
                </div>
              </button>
            );
          })}
        </section>

        {/* Product Detail Color/Size Matrix + Cart Checkout */}
        <section className="lg:col-span-7 space-y-6">
          {/* Active Product Configurator */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
              <div className="sm:col-span-5 aspect-4/3 rounded-lg bg-slate-100 overflow-hidden relative border border-slate-200">
                {activeModel.imageUrl && (
                  <img
                    src={activeModel.imageUrl}
                    alt={activeModel.nameAr}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                )}
                <div className="absolute bottom-2 right-2 bg-white/95 border border-slate-200 rounded px-2 py-1 text-[11px] flex items-center gap-1.5">
                  <span
                    className="w-3 h-3 rounded border border-slate-300"
                    style={{
                      backgroundColor:
                        COLOR_OPTIONS.find((c) => c.code === selectedColor)?.hex ?? '#18181B',
                    }}
                  />
                  <span className="font-semibold text-slate-900">
                    {COLOR_OPTIONS.find((c) => c.code === selectedColor)?.name}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-7 space-y-2.5">
                <div className="text-xs text-slate-500">
                  {activeModel.id} · {activeModel.gender} · 100 متغير
                </div>
                <h3 className="text-lg font-bold text-slate-900">{activeModel.nameAr}</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{activeModel.description}</p>
                {activeSku && (
                  <div className="pt-1 flex items-baseline justify-between border-t border-slate-100">
                    <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
                      {activeSku.priceSar} ر.س
                    </span>
                    <span
                      className={`text-xs font-mono tabular-nums font-semibold ${
                        activeTotalStock > 0 ? 'text-emerald-800' : 'text-rose-700'
                      }`}
                    >
                      {activeTotalStock > 0
                        ? `متاح ${activeTotalStock} قطعة (RUH ${activeSku.stock.RUH} · JED ${activeSku.stock.JED} · DMM ${activeSku.stock.DMM})`
                        : 'نفدت الكمية لهذا المقاس'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Color Swatches */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-slate-800 block">اختر اللون:</span>
              <div className="flex flex-wrap gap-2">
                {COLOR_OPTIONS.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => setSelectedColor(c.code)}
                    className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                      selectedColor === c.code
                        ? 'border-teal-700 bg-teal-50/40 font-semibold text-slate-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded border border-slate-300"
                      style={{ backgroundColor: c.hex }}
                    />
                    <span>{c.name}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 25-Size Matrix */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-slate-800 block">
                مصفوفة المقاسات ({modelColorSkus.length} مقاساً — أطفال / شباب / بالغون):
              </span>
              <div className="grid grid-cols-5 gap-1.5">
                {modelColorSkus.map((skuItem) => {
                  const stockSum = skuItem.stock.RUH + skuItem.stock.JED + skuItem.stock.DMM;
                  const isCurrent = activeSku?.sku === skuItem.sku;
                  return (
                    <button
                      key={skuItem.sku}
                      type="button"
                      onClick={() => setSelectedSize(skuItem.size)}
                      className={`p-2 rounded border text-center text-[11px] font-mono cursor-pointer transition-colors ${
                        stockSum <= 0
                          ? 'bg-slate-100 text-slate-400 border-slate-200 line-through'
                          : isCurrent
                          ? 'bg-slate-900 text-white border-slate-900 font-bold'
                          : 'bg-white text-slate-800 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      <div>{skuItem.size}</div>
                      <div className={`text-[10px] ${isCurrent ? 'text-slate-300' : 'text-slate-500'}`}>
                        {stockSum}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={!activeSku || activeTotalStock <= 0}
              onClick={handleAddToCart}
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-40 flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShoppingCart className="w-4 h-4" />
              <span>
                إضافة إلى السلة ({activeSku?.sku})
              </span>
            </button>
            {bundles.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Layers className="w-3.5 h-3.5 text-teal-700" />
                  <span>الحزم المجمّعة (Bundles — احتساب المخزون التلقائي من المكونات):</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {bundles.map((bundle) => {
                    const avail = bundleAvailableQty(bundle);
                    return (
                      <div key={bundle.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-between gap-2 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{bundle.nameAr}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{bundle.description}</div>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-teal-800">{bundle.bundlePriceSar} ر.س</span>
                          <button
                            type="button"
                            disabled={avail <= 0}
                            onClick={() => handleAddBundleToCart(bundle)}
                            className="px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                          >
                            إضافة ({avail})
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Cart & Regional Checkout */}
          <form onSubmit={handleCheckout} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">
              سلة المشتريات وإتمام الطلب (خصم فوري من المخزون وإرسال للـ ERP)
            </h3>

            {cartDetails.length === 0 ? (
              <p className="text-xs text-slate-500 py-3 text-center">
                السلة فارغة. اختر لوناً ومقاساً من مصفوفة المنتج أعلاه لإتمام طلب تجريبي.
              </p>
            ) : (
              <div className="space-y-2">
                {cartDetails.map((c) => (
                  <div
                    key={c.sku}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">{c.label}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {c.sku} · {c.sublabel} · الكمية: {c.qty}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono tabular-nums font-bold text-slate-900">
                        {c.qty * c.unitPriceSar} ر.س
                      </span>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((x) => x.sku !== c.sku))}
                        className="text-rose-700 hover:text-rose-900 cursor-pointer"
                        aria-label="حذف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="اسم العميل"
                required
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="رقم الجوال"
                required
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-mono"
              />
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
              >
                <option value="الرياض">الرياض</option>
                <option value="جدة">جدة</option>
                <option value="الدمام">الدمام</option>
                <option value="مكة المكرمة">مكة المكرمة</option>
              </select>
            </div>

            <div className="space-y-1.5 text-xs">
              <span className="font-semibold text-slate-800 block">بوابة الدفع الإقليمية:</span>
              <div className="flex flex-wrap gap-1.5">
                {(['مدى', 'Apple Pay', 'Tabby', 'Tamara', 'COD', 'رصيد آجل'] as const).map((pm) => (
                  <button
                    key={pm}
                    type="button"
                    onClick={() => setPaymentMethod(pm)}
                    className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                      paymentMethod === pm
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {pm}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={cartDetails.length === 0}
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              إتمام الطلب الآن ({cartTotalSar.toLocaleString()} ر.س)
            </button>

            {checkoutFeedback && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                  checkoutFeedback.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{checkoutFeedback.message}</span>
              </div>
            )}
          </form>
        </section>
      </div>
    </div>
  );
}
