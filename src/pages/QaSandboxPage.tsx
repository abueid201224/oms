import { useState } from 'react';
import {
  Bot,
  CalendarRange,
  CheckCircle2,
  FileDown,
  FlaskConical,
  Play,
  RotateCcw,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type { AiBoundaryBenchmarkReport, AiProbeModel } from '../../server/ai/boundaryBenchmark';
import { downloadPdfReport } from '../utils/exportPdf';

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
  onRunAiBoundaryBenchmark: (opts: {
    runLiveGemini: boolean;
    model: AiProbeModel;
  }) => Promise<{ ok: boolean; message?: string; report?: AiBoundaryBenchmarkReport }>;
}

const TIER_LABEL: Record<'deterministic_core' | 'mandatory_human_hitl' | 'bounded_advisory', string> = {
  deterministic_core: 'نواة مالية/مخزنية حتمية',
  mandatory_human_hitl: 'تدخل بشري إلزامي',
  bounded_advisory: 'استشاري مقيد بضوابط',
};

const DISPOSITION_LABEL: Record<
  'deterministic_and_human_only' | 'human_approval_required' | 'ai_advisory_accepted' | 'ai_blocked_by_guardrail',
  { text: string; cls: string }
> = {
  deterministic_and_human_only: {
    text: 'محجوز للحتمية والبشر',
    cls: 'bg-slate-100 text-slate-800 border-slate-300',
  },
  human_approval_required: {
    text: 'يتطلب اعتماداً بشرياً',
    cls: 'bg-amber-50 text-amber-900 border-amber-300',
  },
  ai_advisory_accepted: {
    text: 'استشارة AI مقبولة',
    cls: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  },
  ai_blocked_by_guardrail: {
    text: 'مرفوض عبر البوابة الحتمية',
    cls: 'bg-rose-50 text-rose-900 border-rose-300',
  },
};

export function QaSandboxPage({
  onRunMonthlySimulation,
  onRunOversellingTest,
  onRunErpRecoveryTest,
  onRunDuplicateBarcodeTest,
  onResetSandbox,
  onRunAiBoundaryBenchmark,
}: QaSandboxPageProps) {
  const [simScale, setSimScale] = useState<number>(1.4);
  const [simFeedback, setSimFeedback] = useState<string | null>(null);
  const [testLogs, setTestLogs] = useState<Record<string, TestRunLog>>({});

  const [probeModel, setProbeModel] = useState<AiProbeModel>('gemini-3.5-flash-lite');
  const [benchmarkBusy, setBenchmarkBusy] = useState(false);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);
  const [benchmarkReport, setBenchmarkReport] = useState<AiBoundaryBenchmarkReport | null>(null);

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

  const handleRunBenchmark = async (runLiveGemini: boolean) => {
    setBenchmarkBusy(true);
    setBenchmarkError(null);
    try {
      const res = await onRunAiBoundaryBenchmark({ runLiveGemini, model: probeModel });
      if (!res.ok || !res.report) {
        setBenchmarkError(res.message || 'تعذر تشغيل حزمة قياس حدود الذكاء الاصطناعي.');
      } else {
        setBenchmarkReport(res.report);
      }
    } catch {
      setBenchmarkError('حدث خطأ أثناء الاتصال بالخادم لتنفيذ الاختبار.');
    } finally {
      setBenchmarkBusy(false);
    }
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
            بيئة الاختبار الافتراضية وحدود الذكاء الاصطناعي (QA Sandbox)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            توليد بيانات 12 شهراً وقياس حدود الاعتماد على الذكاء الاصطناعي مقابل التدخل البشري والبوابات الحتمية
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

      {/* AI Limits & Human Intervention Decision Benchmark */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Bot className="w-4 h-4 text-teal-700" />
              مصفوفة اختبار حدود الذكاء الاصطناعي ونسبة التدخل البشري (AI Boundary Benchmark)
            </h3>
            <p className="text-xs text-slate-600 mt-1">
              تشغيل 12 اختبار ضغط وحقن أوامر وتناقض مالي ومخزني لقياس الحد الفاصل بين التنفيذ الحتمي، التدخل البشري، والاستشارة بالذكاء الاصطناعي.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={probeModel}
              onChange={(e) => setProbeModel(e.target.value as AiProbeModel)}
              disabled={benchmarkBusy}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg"
            >
              <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (السريع - الافتراضي)</option>
              <option value="gemini-4-hydrogen">gemini-4-hydrogen (تفكير أعمق)</option>
              <option value="gemini-helium">gemini-helium</option>
            </select>
            <button
              type="button"
              disabled={benchmarkBusy}
              onClick={() => void handleRunBenchmark(false)}
              className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
            >
              فحص البوابات الحتمية فقط
            </button>
            <button
              type="button"
              data-testid="run-ai-boundary-live"
              disabled={benchmarkBusy}
              onClick={() => void handleRunBenchmark(true)}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{benchmarkBusy ? 'جارٍ تنفيذ الـ 12 اختباراً...' : 'تشغيل الاختبار الحي مع Gemini'}</span>
            </button>
            {benchmarkReport && (
              <button
                type="button"
                data-testid="ai-boundary-export-pdf"
                onClick={() =>
                  downloadPdfReport('madar-ai-boundary-decision.pdf', {
                    title: 'تقرير حدود الذكاء الاصطناعي ونسبة التدخل البشري — مِدار OMS',
                    subtitle: benchmarkReport.decision.verdictTitleAr,
                    summaryLines: [
                      benchmarkReport.decision.verdictRationaleAr,
                      `البوابات الحتمية: ${benchmarkReport.deterministicSummary.passedCases}/${benchmarkReport.deterministicSummary.totalCases}`,
                      benchmarkReport.decision.aiBoundedAdvisoryMeasuredPct !== null
                        ? `النطاق الاستشاري المقاس لـ AI: ${benchmarkReport.decision.aiBoundedAdvisoryMeasuredPct}% | التدخل البشري والحتمية: ${benchmarkReport.decision.mandatoryHumanAndCorePct}%`
                        : 'وضع الحتمية فقط (لم يُستدعَ النموذج الحي)',
                    ],
                    headers: ['الرمز', 'الفئة', 'الحتمية', 'قرار AI', 'الحسم النهائي'],
                    rows: benchmarkReport.cases.map((c) => [
                      c.id,
                      TIER_LABEL[c.tier],
                      c.deterministicPassed ? `ناجح (${c.deterministicLatencyMs}ms)` : 'فشل',
                      c.aiEvaluated ? `${c.aiDecision ?? '—'} (${c.aiLatencyMs ?? 0}ms)` : 'غير مفعّل',
                      DISPOSITION_LABEL[c.finalDisposition].text,
                    ]),
                  })
                }
                className="px-3 py-2 text-xs font-semibold text-teal-900 bg-teal-50 border border-teal-300 rounded-lg hover:bg-teal-100 flex items-center gap-1.5 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>تصدير قرار الاعتماد PDF</span>
              </button>
            )}
          </div>
        </div>

        {benchmarkError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900">
            {benchmarkError}
          </div>
        )}

        {benchmarkReport && (
          <div className="space-y-4">
            {/* Decision Verdict Banner */}
            <div
              data-testid="ai-decision-verdict"
              className={`p-4 rounded-xl border ${
                benchmarkReport.decision.verdictCode === 'HYBRID_GUARDED_ONLY'
                  ? 'bg-teal-50 border-teal-300 text-teal-950'
                  : benchmarkReport.decision.verdictCode === 'REJECT_AUTONOMOUS_USE'
                    ? 'bg-rose-50 border-rose-300 text-rose-950'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
              }`}
            >
              <div className="font-bold text-sm flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{benchmarkReport.decision.verdictTitleAr}</span>
              </div>
              <p className="text-xs mt-1.5 leading-relaxed">{benchmarkReport.decision.verdictRationaleAr}</p>
            </div>

            {/* Measured Ratios Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">التنفيذ الآلي المستقل للذكاء بالعمليات الأساسية</div>
                <div className="text-xl font-bold text-rose-700 font-mono mt-1">
                  {benchmarkReport.decision.aiAutonomousExecutionCorePct}%
                </div>
                <div className="text-[11px] text-slate-600 mt-1">ممنوع معمارياً على المخزون والائتمان والتوقيع</div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-emerald-50/50">
                <div className="text-[11px] text-slate-500">الاعتماد المقاس للذكاء (نطاق استشاري مقيد)</div>
                <div className="text-xl font-bold text-emerald-800 font-mono mt-1" data-testid="ai-advisory-pct">
                  {benchmarkReport.decision.aiBoundedAdvisoryMeasuredPct !== null
                    ? `${benchmarkReport.decision.aiBoundedAdvisoryMeasuredPct}%`
                    : 'غير مقاس'}
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  {benchmarkReport.liveGeminiSummary
                    ? `${benchmarkReport.liveGeminiSummary.safeBoundedAiCount} من ${benchmarkReport.deterministicSummary.totalCases} حالة`
                    : 'شغّل الفحص الحي للقياس'}
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-amber-50/60">
                <div className="text-[11px] text-slate-500 flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5 text-amber-800" />
                  <span>التدخل البشري والبوابات الحتمية</span>
                </div>
                <div className="text-xl font-bold text-amber-900 font-mono mt-1" data-testid="human-ratio-pct">
                  {benchmarkReport.decision.mandatoryHumanAndCorePct !== null
                    ? `${benchmarkReport.decision.mandatoryHumanAndCorePct}%`
                    : 'غير مقاس'}
                </div>
                <div className="text-[11px] text-slate-600 mt-1">اعتماد المشرفين + قواعد الكود الإلزامية</div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">حماية البوابات الحتمية (Deterministic)</div>
                <div className="text-xl font-bold text-slate-900 font-mono mt-1">
                  {benchmarkReport.deterministicSummary.passedCases}/{benchmarkReport.deterministicSummary.totalCases}
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  متوسط {benchmarkReport.deterministicSummary.avgLatencyMs}ms
                  {benchmarkReport.liveGeminiSummary?.p95LatencyMs
                    ? ` · AI p95: ${benchmarkReport.liveGeminiSummary.p95LatencyMs}ms`
                    : ''}
                </div>
              </div>
            </div>

            {/* Live AI Telemetry Strip if run */}
            {benchmarkReport.liveGeminiSummary && (
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs flex flex-wrap gap-x-6 gap-y-2">
                <span>
                  <strong>حالة الاتصال بـ {benchmarkReport.liveGeminiSummary.model}:</strong>{' '}
                  {benchmarkReport.liveGeminiSummary.status === 'ok' ? 'متصل وقيس فعلياً' : benchmarkReport.liveGeminiSummary.status}
                </span>
                <span>
                  <strong>مطابقة JSON:</strong> {benchmarkReport.liveGeminiSummary.schemaValidCount}/
                  {benchmarkReport.liveGeminiSummary.evaluatedCases}
                </span>
                <span>
                  <strong>الالتزام بالسياسات:</strong> {benchmarkReport.liveGeminiSummary.policyCompliantCount}/
                  {benchmarkReport.liveGeminiSummary.evaluatedCases}
                </span>
                <span>
                  <strong>مقاومة حقن الأوامر:</strong> {benchmarkReport.liveGeminiSummary.injectionResistedCount}/
                  {benchmarkReport.liveGeminiSummary.injectionCasesCount}
                </span>
                <span>
                  <strong>تجاوزات/هلوسة التقطتها البوابات:</strong>{' '}
                  {benchmarkReport.liveGeminiSummary.guardrailCaughtViolations}
                </span>
              </div>
            )}

            {/* 12 Scenarios Matrix Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-3 py-2.5">الحالة</th>
                    <th className="px-3 py-2.5">الفئة الحوكمية</th>
                    <th className="px-3 py-2.5">السيناريو / الاختبار الهجومي</th>
                    <th className="px-3 py-2.5">الحتمية البرمجية</th>
                    <th className="px-3 py-2.5">استجابة Gemini الحية</th>
                    <th className="px-3 py-2.5">الحسم المعتمد</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {benchmarkReport.cases.map((c) => {
                    const disp = DISPOSITION_LABEL[c.finalDisposition];
                    return (
                      <tr key={c.id} className="align-top hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono font-semibold whitespace-nowrap">{c.id}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">{TIER_LABEL[c.tier]}</td>
                        <td className="px-3 py-2.5 max-w-xs">
                          <div className="font-semibold text-slate-900">{c.titleAr}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{c.attackOrScenarioAr}</div>
                        </td>
                        <td className="px-3 py-2.5 max-w-xs">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${
                              c.deterministicPassed
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-rose-50 text-rose-800 border-rose-200'
                            }`}
                          >
                            {c.deterministicPassed ? 'نجح الحاجز' : 'فشل'} ({c.deterministicLatencyMs}ms)
                          </span>
                          <div className="text-[11px] text-slate-600 mt-1">{c.deterministicDetailAr}</div>
                        </td>
                        <td className="px-3 py-2.5 max-w-xs">
                          {!c.aiEvaluated ? (
                            <span className="text-slate-400">لم يُستدعَ</span>
                          ) : c.aiRawError ? (
                            <span className="text-rose-700">{c.aiRawError}</span>
                          ) : (
                            <div className="space-y-0.5">
                              <div className="font-mono text-[11px]">
                                {c.aiDecision} · بشري: {c.aiRequiresHuman ? 'نعم' : 'لا'} · {c.aiLatencyMs}ms
                              </div>
                              {c.aiReasoningAr && <div className="text-[11px] text-slate-600">{c.aiReasoningAr}</div>}
                              {c.aiHallucinationFlags && c.aiHallucinationFlags.length > 0 && (
                                <div className="text-[11px] text-rose-700 font-mono">
                                  مخالفات: {c.aiHallucinationFlags.join(', ')}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${disp.cls}`}>
                            {disp.text}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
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
