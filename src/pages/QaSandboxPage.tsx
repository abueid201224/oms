import { useState } from 'react';
import { CalendarRange, CheckCircle2, FlaskConical, Play, RotateCcw, XCircle } from 'lucide-react';

interface TestRunLog {
  id: string;
  passed: boolean;
  details: string;
  ranAt: string;
}

interface QaSandboxPageProps {
  onRunMonthlySimulation: (multiplier: number) => void;
  onRunOversellingTest: () => { passed: boolean; details: string };
  onRunErpRecoveryTest: () => { passed: boolean; details: string };
  onRunDuplicateBarcodeTest: () => { passed: boolean; details: string };
  onResetSandbox: () => void;
}

export function QaSandboxPage({
  onRunMonthlySimulation,
  onRunOversellingTest,
  onRunErpRecoveryTest,
  onRunDuplicateBarcodeTest,
  onResetSandbox,
}: QaSandboxPageProps) {
  const [simScale, setSimScale] = useState<number>(1.4);
  const [simFeedback, setSimFeedback] = useState<string | null>(null);
  const [testLogs, setTestLogs] = useState<Record<string, TestRunLog>>({});

  const executeTest = (id: string, runner: () => { passed: boolean; details: string }) => {
    const res = runner();
    setTestLogs((prev) => ({
      ...prev,
      [id]: {
        id,
        passed: res.passed,
        details: res.details,
        ranAt: new Date().toLocaleTimeString('en-GB'),
      },
    }));
  };

  const testCards = [
    {
      id: 'QA-01',
      title: '1. اختبار منع البيع الزائد (Overselling Prevention)',
      description:
        'تنفيذ طلبي شراء متزامنين في نفس اللحظة على آخر قطعة متوفرة من مقاس ولون محدد (SKU بـ رصيد 1 فقط).',
      run: () => executeTest('QA-01', onRunOversellingTest),
    },
    {
      id: 'QA-02',
      title: '2. اختبار فشل مزامنة الـ ERP واستعادة الطابور (DLQ Recovery)',
      description:
        'محاكاة انقطاع خادم ERP أثناء إرسال طلب جديد، ثم استعادة الاتصال وتشغيل Retry Queue للتحقق من عدم ضياع الطلب.',
      run: () => executeTest('QA-02', onRunErpRecoveryTest),
    },
    {
      id: 'QA-03',
      title: '3. اختبار تكرار مسح الباركود في شاشة التجهيز',
      description:
        'محاولة مسح باركود الصنف مرتين لطلب يحتوي على قطعة واحدة فقط، والتحقق من رفض المسح الثاني فورياً.',
      run: () => executeTest('QA-03', onRunDuplicateBarcodeTest),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Reset Sandbox */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-teal-700" />
            بيئة الاختبار الافتراضية والمحاكاة الزمنية (QA Sandbox)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            توليد بيانات 12 شهراً بمواسم الذروة الخليجية وتشغيل اختبارات التكامل والجودة الحقيقية
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            onResetSandbox();
            setTestLogs({});
            setSimFeedback('تمت إعادة ضبط بيئة الاختبار واستعادة جميع الـ 1,000 صنف والطلبات لحالتها الأولية.');
          }}
          className="px-4 py-2 text-xs font-semibold text-rose-900 bg-rose-50 border border-rose-300 rounded-lg hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>إعادة ضبط بيئة الاختبار (Reset Sandbox)</span>
        </button>
      </section>

      {/* 12-Month Seasonal Simulation */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarRange className="w-4 h-4 text-teal-700" />
              محاكاة مبيعات 12 شهراً (رمضان · الأعياد · اليوم الوطني · الجمعة البيضاء)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              تغذية لوحة المعلومات والتقارير التحليلية بسيناريوهات نمو مختلفة للموسم السنوي
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={simScale}
              onChange={(e) => setSimScale(Number(e.target.value))}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg"
            >
              <option value={1}>موسم قياسي (1.0x)</option>
              <option value={1.4}>نمو متسارع (1.4x)</option>
              <option value={1.85}>ذروة موسمية مكثفة (1.85x)</option>
            </select>
            <button
              type="button"
              onClick={() => {
                onRunMonthlySimulation(simScale);
                setSimFeedback(
                  `تم توليد بيانات المبيعات لـ 12 شهراً بمعامل (${simScale}x) وتحديث لوحة المعلومات والتقارير.`
                );
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer"
            >
              توليد بيانات 12 شهراً
            </button>
          </div>
        </div>

        {simFeedback && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{simFeedback}</span>
          </div>
        )}
      </section>

      {/* Automated QA Test Cases Runner */}
      <section className="space-y-3">
        <h3 className="text-base font-bold text-slate-900">
          مشغّل اختبارات الجودة التفاعلي (Test Cases Runner)
        </h3>

        <div className="space-y-3">
          {testCards.map((tc) => {
            const log = testLogs[tc.id];
            return (
              <div
                key={tc.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4"
              >
                <div className="space-y-1.5 text-xs">
                  <div className="font-bold text-slate-900 text-sm">{tc.title}</div>
                  <p className="text-slate-600 leading-relaxed">{tc.description}</p>
                  {log && (
                    <div
                      className={`p-2.5 rounded-lg border flex items-center gap-2 mt-2 ${
                        log.passed
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-rose-50 border-rose-200 text-rose-900'
                      }`}
                    >
                      {log.passed ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        <strong className="font-mono">[{log.ranAt}]</strong> {log.details}
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={tc.run}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>تشغيل الاختبار</span>
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
