import { useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  Boxes,
  CheckCircle2,
  Layers,
  PackageCheck,
  Route,
} from 'lucide-react';
import { StoreOrder, WarehouseCode } from '../types/catalog';

interface InventoryFulfillmentPageProps {
  orders: StoreOrder[];
  onScanOrderBarcode: (orderId: string, barcode: string) => Promise<{ ok: boolean; message: string }>;
  onCompleteOrderPacking: (orderId: string) => Promise<{ ok: boolean; message: string }>;
  onAssignSmartWarehouse: (orderId: string, warehouse: WarehouseCode) => Promise<{ ok: boolean; message: string }>;
}

export function InventoryFulfillmentPage({
  orders,
  onScanOrderBarcode,
  onCompleteOrderPacking,
  onAssignSmartWarehouse,
}: InventoryFulfillmentPageProps) {
  const [mode, setMode] = useState<'scanner' | 'batch' | 'routing'>('scanner');
  const activeQueue = orders.filter((o) => o.status === 'Pending' || o.status === 'Processing');
  const [selectedOrderId, setSelectedOrderId] = useState<string>(activeQueue[0]?.id ?? orders[0]?.id ?? '');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [scanResult, setScanResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [routingResult, setRoutingResult] = useState<{ ok: boolean; message: string } | null>(null);

  const activeOrder = orders.find((o) => o.id === selectedOrderId) ?? activeQueue[0] ?? orders[0];

  const handleScanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || !barcodeInput.trim()) return;
    const res = await onScanOrderBarcode(activeOrder.id, barcodeInput.trim());
    setScanResult(res);
    if (res.ok) setBarcodeInput('');
  };

  // Batch Picking aggregation
  const batchMap = new Map<
    string,
    { sku: string; barcode: string; modelName: string; warehouse: WarehouseCode; totalQty: number; pickedQty: number; orderIds: string[] }
  >();
  activeQueue.forEach((ord) => {
    ord.items.forEach((it) => {
      const key = `${it.warehouse}-${it.sku}`;
      const prev = batchMap.get(key);
      if (prev) {
        prev.totalQty += it.qty;
        prev.pickedQty += it.pickedQty;
        if (!prev.orderIds.includes(ord.id)) prev.orderIds.push(ord.id);
      } else {
        batchMap.set(key, {
          sku: it.sku,
          barcode: it.barcode,
          modelName: `${it.modelName} (${it.colorName} / ${it.size})`,
          warehouse: it.warehouse,
          totalQty: it.qty,
          pickedQty: it.pickedQty,
          orderIds: [ord.id],
        });
      }
    });
  });
  const batchList = Array.from(batchMap.values());

  const suggestWarehouseForCity = (city: string): WarehouseCode => {
    if (city.includes('جدة') || city.includes('مكة')) return 'JED';
    if (city.includes('الدمام') || city.includes('الخبر')) return 'DMM';
    return 'RUH';
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Boxes className="w-4 h-4 text-teal-700" />
            المستودعات والتجهيز (Inventory & Fulfillment)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            مسح الباركود، تجميع الطلبات (Batch Picking)، والتوزيع الذكي بين مستودعات الرياض وجدة والدمام
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setMode('scanner')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              mode === 'scanner' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            مسح الباركود
          </button>
          <button
            type="button"
            onClick={() => setMode('batch')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              mode === 'batch' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            تجميع الطلبات (Batch)
          </button>
          <button
            type="button"
            onClick={() => setMode('routing')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              mode === 'routing' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            التوزيع الذكي للمستودعات
          </button>
        </div>
      </section>

      {mode === 'scanner' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">
              الطلبات النشطة للتجهيز ({activeQueue.length})
            </h3>
            {activeQueue.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">لا توجد طلبات بانتظار التجهيز حالياً.</p>
            ) : (
              activeQueue.map((ord) => {
                const total = ord.items.reduce((s, i) => s + i.qty, 0);
                const picked = ord.items.reduce((s, i) => s + i.pickedQty, 0);
                return (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => {
                      setSelectedOrderId(ord.id);
                      setScanResult(null);
                    }}
                    className={`w-full text-right p-3 rounded-lg border flex items-center justify-between text-xs cursor-pointer ${
                      activeOrder?.id === ord.id
                        ? 'border-teal-600 bg-teal-50/30'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="font-mono font-bold text-slate-900">{ord.id}</div>
                      <div className="text-slate-500 mt-0.5">
                        {ord.city} · {ord.carrier}
                      </div>
                    </div>
                    <div className="font-mono font-bold tabular-nums text-slate-900">
                      {picked}/{total}
                    </div>
                  </button>
                );
              })
            )}
          </section>

          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            {activeOrder ? (
              <>
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <div>
                    <span className="font-mono text-xs text-slate-500">{activeOrder.id}</span>
                    <h3 className="text-base font-bold text-slate-900">محطة التحقق بالباركود</h3>
                  </div>
                  {activeOrder.items.every((i) => i.pickedQty >= i.qty) &&
                    activeOrder.status !== 'Shipped' &&
                    activeOrder.status !== 'Completed' && (
                      <button
                        type="button"
                        onClick={() => void onCompleteOrderPacking(activeOrder.id).then(setScanResult)}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 flex items-center gap-1.5 cursor-pointer"
                      >
                        <PackageCheck className="w-4 h-4" />
                        <span>اعتماد الشحن وإصدار البوليصة</span>
                      </button>
                    )}
                </div>

                <form onSubmit={handleScanSubmit} className="space-y-2.5">
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Barcode className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={barcodeInput}
                        onChange={(e) => setBarcodeInput(e.target.value)}
                        placeholder="امسح أو أدخل باركود الصنف (628100...)"
                        className="w-full pr-9 pl-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg"
                      />
                    </div>
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                    >
                      مسح
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-slate-500">باركود سريع:</span>
                    {activeOrder.items.map((it) => (
                      <button
                        key={it.sku}
                        type="button"
                        onClick={() => setBarcodeInput(it.barcode)}
                        className="px-2 py-1 font-mono text-[11px] bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 cursor-pointer"
                      >
                        {it.barcode} ({it.sku})
                      </button>
                    ))}
                  </div>
                </form>

                {scanResult && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                      scanResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {scanResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{scanResult.message}</span>
                  </div>
                )}

                <table className="w-full text-right border-collapse text-xs border border-slate-200 rounded-lg overflow-hidden">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                      <th className="py-2 px-3">SKU / الباركود</th>
                      <th className="py-2 px-3">الصنف</th>
                      <th className="py-2 px-3">المستودع</th>
                      <th className="py-2 px-3">الممسوح</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {activeOrder.items.map((it) => (
                      <tr key={it.sku}>
                        <td className="py-2 px-3 font-mono">
                          <div className="font-bold text-slate-900">{it.sku}</div>
                          <div className="text-[11px] text-slate-500">{it.barcode}</div>
                        </td>
                        <td className="py-2 px-3 text-slate-800">
                          {it.modelName} · {it.colorName} · {it.size}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-700">{it.warehouse}</td>
                        <td className="py-2 px-3 font-mono tabular-nums font-bold text-slate-900">
                          {it.pickedQty} / {it.qty}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}
          </section>
        </div>
      )}

      {mode === 'batch' && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Layers className="w-4 h-4 text-teal-700" />
            قائمة التجميع الموجي (Batch Picking) للطلبات المعلقة
          </h3>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                  <th className="py-2.5 px-3">المستودع</th>
                  <th className="py-2.5 px-3">SKU / الباركود</th>
                  <th className="py-2.5 px-3">الموديل والمقاس</th>
                  <th className="py-2.5 px-3">الكمية المجمعة</th>
                  <th className="py-2.5 px-3">الطلبات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {batchList.map((row) => (
                  <tr key={`${row.warehouse}-${row.sku}`}>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900">{row.warehouse}</td>
                    <td className="py-2.5 px-3 font-mono">
                      <div>{row.sku}</div>
                      <div className="text-[11px] text-slate-500">{row.barcode}</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-800">{row.modelName}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-bold">
                      {row.pickedQty} / {row.totalQty}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                      {row.orderIds.join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {mode === 'routing' && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Route className="w-4 h-4 text-teal-700" />
            توجيه الطلبات الذكي لأقرب مستودع متاح (الرياض RUH · جدة JED · الدمام DMM)
          </h3>
          {routingResult && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                routingResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {routingResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{routingResult.message}</span>
            </div>
          )}
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                  <th className="py-2.5 px-3">الطلب</th>
                  <th className="py-2.5 px-3">مدينة العميل</th>
                  <th className="py-2.5 px-3">المستودع الحالي</th>
                  <th className="py-2.5 px-3">الموصى به جغرافياً</th>
                  <th className="py-2.5 px-3">تطبيق التوجيه</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {orders.map((ord) => {
                  const recWh = suggestWarehouseForCity(ord.city);
                  const currentWh = ord.items[0]?.warehouse ?? 'RUH';
                  return (
                    <tr key={ord.id}>
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900">{ord.id}</td>
                      <td className="py-2.5 px-3 text-slate-700">{ord.city}</td>
                      <td className="py-2.5 px-3 font-mono font-semibold">{currentWh}</td>
                      <td className="py-2.5 px-3 font-mono font-bold text-teal-800">{recWh}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          {(['RUH', 'JED', 'DMM'] as const).map((wh) => (
                            <button
                              key={wh}
                              type="button"
                              onClick={() => void onAssignSmartWarehouse(ord.id, wh).then(setRoutingResult)}
                              className={`px-2 py-1 font-mono rounded border cursor-pointer ${
                                currentWh === wh
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {wh}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
