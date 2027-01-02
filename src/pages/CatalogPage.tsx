import { useMemo, useState } from 'react';
import { ArrowUpDown, CheckCircle2, Download, FileDown, Layers, Search } from 'lucide-react';
import { COLOR_OPTIONS, CONFIGURABLE_MODELS } from '../data/catalogSeeder';
import { AgeGroupType, ColorCode, GenderType, SimpleSku, WarehouseCode } from '../types/catalog';
import { downloadCsvFile, downloadJsonFile } from '../utils/exportCsvJson';
import { downloadPdfReport } from '../utils/exportPdf';

interface CatalogPageProps {
  skus: SimpleSku[];
  onBulkUpdateSkus: (
    skuIds: string[],
    patch: { priceDeltaPct?: number; newPriceSar?: number; addStock?: number; warehouse?: WarehouseCode }
  ) => Promise<{ ok: boolean; message: string }>;
}

export function CatalogPage({ skus, onBulkUpdateSkus }: CatalogPageProps) {
  const [search, setSearch] = useState('');
  const [modelFilter, setModelFilter] = useState<string>('all');
  const [colorFilter, setColorFilter] = useState<'all' | ColorCode>('all');
  const [genderFilter, setGenderFilter] = useState<'all' | GenderType>('all');
  const [ageFilter, setAgeFilter] = useState<'all' | AgeGroupType>('all');
  const [sizeFilter, setSizeFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'sku' | 'priceSar' | 'totalStock'>('sku');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(1);
  const [selectedSkus, setSelectedSkus] = useState<string[]>([]);

  // Bulk Edit Controls
  const [bulkPriceSar, setBulkPriceSar] = useState('');
  const [bulkAddStock, setBulkAddStock] = useState('10');
  const [bulkWarehouse, setBulkWarehouse] = useState<WarehouseCode>('RUH');
  const [bulkFeedback, setBulkFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const uniqueSizes = useMemo(() => {
    const set = new Set(skus.map((s) => s.size));
    return Array.from(set);
  }, [skus]);

  const filteredSkus = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = skus.filter((s) => {
      if (modelFilter !== 'all' && s.modelId !== modelFilter) return false;
      if (colorFilter !== 'all' && s.colorCode !== colorFilter) return false;
      if (genderFilter !== 'all' && s.gender !== genderFilter) return false;
      if (ageFilter !== 'all' && s.ageGroup !== ageFilter) return false;
      if (sizeFilter !== 'all' && s.size !== sizeFilter) return false;
      if (
        q &&
        !s.sku.toLowerCase().includes(q) &&
        !s.barcode.includes(q) &&
        !s.modelName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortBy === 'priceSar') return (a.priceSar - b.priceSar) * dir;
      if (sortBy === 'totalStock') {
        const ta = a.stock.RUH + a.stock.JED + a.stock.DMM;
        const tb = b.stock.RUH + b.stock.JED + b.stock.DMM;
        return (ta - tb) * dir;
      }
      return a.sku.localeCompare(b.sku) * dir;
    });
  }, [skus, search, modelFilter, colorFilter, genderFilter, ageFilter, sizeFilter, sortBy, sortAsc]);

  const pageSize = 25;
  const totalPages = Math.max(1, Math.ceil(filteredSkus.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredSkus.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (col: 'sku' | 'priceSar' | 'totalStock') => {
    if (sortBy === col) {
      setSortAsc((prev) => !prev);
    } else {
      setSortBy(col);
      setSortAsc(true);
    }
  };

  const toggleSelectAllPage = () => {
    const pageIds = pageItems.map((i) => i.sku);
    const allSelected = pageIds.every((id) => selectedSkus.includes(id));
    if (allSelected) {
      setSelectedSkus((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedSkus((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleApplyBulk = async () => {
    const targets = selectedSkus.length > 0 ? selectedSkus : filteredSkus.map((s) => s.sku);
    if (targets.length === 0) return;

    const newPrice = bulkPriceSar.trim() ? Number(bulkPriceSar) : undefined;
    const addQty = bulkAddStock.trim() ? Number(bulkAddStock) : undefined;

    const res = await onBulkUpdateSkus(targets, {
      newPriceSar: newPrice && newPrice > 0 ? newPrice : undefined,
      addStock: addQty !== undefined && !Number.isNaN(addQty) ? addQty : undefined,
      warehouse: bulkWarehouse,
    });

    setBulkFeedback(res);
    if (res.ok) setBulkPriceSar('');
  };

  const handleExportCsv = () => {
    downloadCsvFile(
      'magento-oms-1000-skus.csv',
      ['SKU', 'Barcode', 'Model', 'Gender', 'AgeGroup', 'Color', 'Size', 'Price_SAR', 'RUH', 'JED', 'DMM'],
      filteredSkus.map((s) => [
        s.sku,
        s.barcode,
        s.modelName,
        s.gender,
        s.ageGroup,
        s.colorName,
        s.size,
        s.priceSar,
        s.stock.RUH,
        s.stock.JED,
        s.stock.DMM,
      ])
    );
  };

  return (
    <div className="space-y-6">
      {/* Configurable Models Summary Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-teal-700" />
              الكتالوج ومصفوفة الأصناف (10 موديلات أساسية · {skus.length.toLocaleString()} SKU فرعي)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              10 موديلات × 4 ألوان × 25 مقاساً وفئة عمرية موزعة على مستودعات الرياض وجدة والدمام
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
            <button
              type="button"
              onClick={() => downloadJsonFile('magento-oms-catalog.json', filteredSkus)}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير JSON</span>
            </button>
            <button
              type="button"
              data-testid="catalog-export-pdf"
              onClick={() =>
                downloadPdfReport('magento-oms-catalog.pdf', {
                  title: 'تقرير كتالوج الأصناف — مِدار OMS',
                  subtitle: `إجمالي الأصناف المصفاة: ${filteredSkus.length}`,
                  headers: ['SKU', 'الموديل', 'اللون', 'المقاس', 'السعر', 'RUH/JED/DMM'],
                  rows: filteredSkus.slice(0, 60).map((s) => [
                    s.sku,
                    s.modelName,
                    s.colorName,
                    s.size,
                    `${s.priceSar} ر.س`,
                    `${s.stock.RUH}/${s.stock.JED}/${s.stock.DMM}`,
                  ]),
                })
              }
              className="px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 flex items-center gap-1.5 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>تصدير PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {CONFIGURABLE_MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setModelFilter((prev) => (prev === m.id ? 'all' : m.id));
                setPage(1);
              }}
              className={`p-2.5 rounded-lg border text-right text-xs transition-colors cursor-pointer ${
                modelFilter === m.id
                  ? 'border-teal-700 bg-teal-50/40'
                  : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100'
              }`}
            >
              <div className="font-mono text-[11px] text-teal-800 font-semibold">{m.id} · 100 SKU</div>
              <div className="font-semibold text-slate-900 truncate mt-0.5">{m.nameAr}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {m.category === 'footwear' ? 'أحذية' : 'ملابس'} · {m.gender}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Filters & Bulk Editor */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="بحث بـ SKU أو الباركود أو الموديل..."
              className="w-full pr-8 pl-3 py-2 bg-slate-50 border border-slate-300 rounded-lg"
            />
          </div>

          <select
            value={colorFilter}
            onChange={(e) => {
              setColorFilter(e.target.value as 'all' | ColorCode);
              setPage(1);
            }}
            className="px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          >
            <option value="all">جميع الألوان (4)</option>
            {COLOR_OPTIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={genderFilter}
            onChange={(e) => {
              setGenderFilter(e.target.value as 'all' | GenderType);
              setPage(1);
            }}
            className="px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          >
            <option value="all">جميع الأجناس</option>
            <option value="رجالي">رجالي</option>
            <option value="نسائي">نسائي</option>
            <option value="للجنسين">للجنسين</option>
          </select>

          <select
            value={ageFilter}
            onChange={(e) => {
              setAgeFilter(e.target.value as 'all' | AgeGroupType);
              setPage(1);
            }}
            className="px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          >
            <option value="all">كل الفئات العمرية</option>
            <option value="بالغون">بالغون</option>
            <option value="شباب">شباب</option>
            <option value="أطفال">أطفال</option>
          </select>

          <select
            value={sizeFilter}
            onChange={(e) => {
              setSizeFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg"
          >
            <option value="all">جميع المقاسات</option>
            {uniqueSizes.map((sz) => (
              <option key={sz} value={sz}>
                {sz}
              </option>
            ))}
          </select>
        </div>

        {/* Bulk Price & Stock Action Bar */}
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="font-semibold text-slate-800">
            تعديل جماعي ({selectedSkus.length > 0 ? `${selectedSkus.length} محدد` : `كافة نتائج التصفية: ${filteredSkus.length}`}):
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              value={bulkPriceSar}
              onChange={(e) => setBulkPriceSar(e.target.value)}
              placeholder="سعر جديد (ر.س)"
              className="w-28 px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
            />
            <input
              type="number"
              value={bulkAddStock}
              onChange={(e) => setBulkAddStock(e.target.value)}
              placeholder="+/- كمية"
              className="w-24 px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
            />
            <select
              value={bulkWarehouse}
              onChange={(e) => setBulkWarehouse(e.target.value as WarehouseCode)}
              className="px-2.5 py-1.5 bg-white border border-slate-300 rounded"
            >
              <option value="RUH">مستودع الرياض (RUH)</option>
              <option value="JED">مستودع جدة (JED)</option>
              <option value="DMM">مستودع الدمام (DMM)</option>
            </select>
            <button
              type="button"
              onClick={handleApplyBulk}
              className="px-3.5 py-1.5 font-semibold text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
            >
              تطبيق التعديل الجماعي
            </button>
          </div>
        </div>

        {bulkFeedback && (
          <div
            className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
              bulkFeedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <CheckCircle2 className={`w-4 h-4 shrink-0 ${bulkFeedback.ok ? 'text-emerald-700' : 'text-rose-700'}`} />
            <span>{bulkFeedback.message}</span>
          </div>
        )}

        {/* SKU Matrix Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                <th className="py-2.5 px-3 w-8">
                  <input
                    type="checkbox"
                    checked={pageItems.length > 0 && pageItems.every((i) => selectedSkus.includes(i.sku))}
                    onChange={toggleSelectAllPage}
                    className="rounded border-slate-300 cursor-pointer"
                    aria-label="تحديد الصفحة"
                  />
                </th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('sku')}
                    className="flex items-center gap-1 cursor-pointer hover:text-slate-900"
                  >
                    <span>SKU / الباركود</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3">الموديل</th>
                <th className="py-2.5 px-3">التصنيف (جنس / عمر)</th>
                <th className="py-2.5 px-3">اللون والمقاس</th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('priceSar')}
                    className="flex items-center gap-1 cursor-pointer hover:text-slate-900"
                  >
                    <span>السعر</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('totalStock')}
                    className="flex items-center gap-1 cursor-pointer hover:text-slate-900"
                  >
                    <span>الرياض / جدة / الدمام</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pageItems.map((item) => {
                const total = item.stock.RUH + item.stock.JED + item.stock.DMM;
                return (
                  <tr key={item.sku} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3">
                      <input
                        type="checkbox"
                        checked={selectedSkus.includes(item.sku)}
                        onChange={() =>
                          setSelectedSkus((prev) =>
                            prev.includes(item.sku) ? prev.filter((x) => x !== item.sku) : [...prev, item.sku]
                          )
                        }
                        className="rounded border-slate-300 cursor-pointer"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono">
                      <div className="font-bold text-slate-900">{item.sku}</div>
                      <div className="text-[11px] text-slate-500">{item.barcode}</div>
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{item.modelName}</td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {item.gender} · {item.ageGroup}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-3 h-3 rounded border border-slate-300 inline-block shrink-0"
                          style={{ backgroundColor: item.colorHex }}
                        />
                        <span>{item.colorName}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono font-semibold text-slate-900">{item.size}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-900">
                      {item.priceSar} ر.س
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">
                      <span className="text-slate-800">
                        {item.stock.RUH} / {item.stock.JED} / {item.stock.DMM}
                      </span>{' '}
                      <span className={`text-[11px] ${total <= 4 ? 'text-rose-700 font-bold' : 'text-slate-500'}`}>
                        (المجموع {total})
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
          <span className="font-mono tabular-nums">
            عرض {pageItems.length} من أصل {filteredSkus.length.toLocaleString()} SKU · صفحة {safePage} من {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              السابق
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              التالي
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
