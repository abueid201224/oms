import { NOT_MEASURED_AR, type DepartmentReport } from './metrics';

/** Text that spreadsheets would run as a formula is prefixed so it stays plain text. */
export function csvCell(value: string | number): string {
  if (typeof value === 'number') return String(value);
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/** UTF-8 with a byte-order mark so Excel reads Arabic correctly. */
export function reportToCsv(report: DepartmentReport): string {
  const lines: (string | number)[][] = [];
  lines.push([report.titleAr]);
  lines.push(['تاريخ الإنشاء (UTC)', report.generatedAt]);
  lines.push(['الفلاتر', JSON.stringify(report.filters)]);
  for (const note of report.notesAr) lines.push(['ملاحظة', note]);
  lines.push([]);
  lines.push(['المؤشر', 'القيمة', 'الوحدة', 'الحالة', 'المعادلة', 'الأساس']);
  for (const k of report.kpis) {
    lines.push([k.labelAr, k.value === null ? NOT_MEASURED_AR : k.value, k.unit, k.status === 'measured' ? 'مقاس' : 'غير مقاس', k.formulaAr, k.basisAr]);
  }
  for (const t of report.tables) {
    lines.push([]);
    lines.push([t.titleAr]);
    lines.push(t.columns);
    for (const row of t.rows) lines.push(row);
  }
  return `\uFEFF${lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
