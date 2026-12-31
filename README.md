# منصة مِدار للتجارة الإلكترونية وإدارة الطلبات (Magento-Style Apparel & Footwear OMS)

نموذج تشغيلي ومعماري متكامل لقطاع **الملابس والأحذية** في السوق الخليجي، يحاكي بنية وتبويبات **Magento** الإدارية مع تلافي بطئه وتعقيده، ويربط لحظياً بين **تطبيق المبيعات الافتراضي (Storefront / POS)** و **طبقة التكامل مع أنظمة إدارة الموارد (Oracle / SAP / Odoo)** و **بيئة الاختبار (QA Sandbox)**.

---

## المزايا والقدرات الرئيسية

1. **كتالوج رياضي مضبوط (1,000 Simple SKUs):**
   - **10 موديلات أساسية (Configurable Products)** موزعة بين الملابس والأحذية.
   - **4 ألوان محددة** لكل موديل (`أسود BLK`، `أبيض WHT`، `كحلي NVY`، `بيج/زيتوني SND`).
   - **25 متغير مقاس وفئة عمرية** لكل لون (`أطفال`، `شباب`، `بالغون`) بإجمالي فعلي **1,000 صنف فرعي فريد (SKU)** ولكل صنف باركود GS1 وسعر ومخزون مستقل عبر 3 مستودعات (`الرياض RUH`، `جدة JED`، `الدمام DMM`).
2. **لوحة تحكم إدارية بأسلوب Magento (RTL):**
   - **لوحة المعلومات:** المبيعات، الطلبات المعلقة، توزيع الألوان والفئات العمرية، وتنبيهات انخفاض المخزون.
   - **الكتالوج:** مصفوفة الـ 1,000 صنف مع فلاتر متعددة، فرز، تعديل جماعي للسعر والمخزون، وتصدير CSV/JSON.
   - **المبيعات والطلبات:** متابعة الطلبات الواردة من تطبيق المبيعات وإصدار الفواتير وبوالص الشحن.
   - **العملاء:** شرائح `VIP`، `متكررو الشراء`، و`عملاء جدد` مع سجل الطلبات.
   - **المستودعات والتجهيز:** ماسح باركود مع حماية التكرار، تجميع الطلبات (Batch Picking)، والتوزيع الذكي للمستودعات.
   - **التقارير والتحليلات:** محاكاة 12 شهراً بمواسم الذروة الخليجية وتحليلات الجنس والفئة العمرية والألوان.
   - **إدارة التكامل (ERP Middleware):** طابور Outbox Log مع محاكاة انقطاع الاتصال وإعادة المحاولة (Retry Queue).
3. **تطبيق المبيعات الافتراضي (Virtual Storefront):**
   - تصفح الموديلات ومصفوفة الألوان والمقاسات مع خصم لحظي من المخزون ودعم `مدى` و`Apple Pay` و`Tabby` و`Tamara` و`COD`.
4. **بيئة الاختبار (QA Sandbox):**
   - محاكاة مبيعات 12 شهراً، واختبارات منع البيع الزائد (Overselling)، واستعادة طابور الـ ERP، وتكرار مسح الباركود.

---

## هيكلية المشروع

```text
src/
├── assets/images/           # صور المنتجات المولدة للاستوديو
├── data/
│   └── catalogSeeder.ts     # مولد الـ 1,000 SKU والموديلات والعملاء والـ 12 شهراً
├── services/
│   └── erp/
│       └── erpMiddleware.ts # طبقة Outbox Middleware و Retry Queue
├── pages/
│   ├── AdminDashboardPage.tsx
│   ├── CatalogPage.tsx
│   ├── SalesOrdersPage.tsx
│   ├── CustomersPage.tsx
│   ├── InventoryFulfillmentPage.tsx
│   ├── ReportsPage.tsx
│   ├── ErpIntegrationsPage.tsx
│   ├── VirtualStorefrontPage.tsx
│   └── QaSandboxPage.tsx
├── types/
│   └── catalog.ts           # تعريفات TypeScript الصارمة
├── utils/
│   └── exportCsvJson.ts     # تصدير الجداول CSV (UTF-8 BOM) و JSON
└── App.tsx
```

---

## التشغيل المحلي

```bash
npm install
npm run dev
```

للتحقق من سلامة الأنواع والبناء قبل النشر:

```bash
npm run lint
npm run build
```

---

## خطوات المزامنة والرفع على GitHub

1. أنشئ مستودعاً جديداً على GitHub، ثم نفّذ الأوامر التالية في مجلد المشروع:

```bash
git init
git add .
git commit -m "feat: initial Magento-style Apparel & Footwear OMS with 1000 SKUs and ERP Sandbox"
git branch -M main
git remote add origin https://github.com/<USERNAME>/<REPO_NAME>.git
git push -u origin main
```

2. يتحقق مسار العمل التلقائي `.github/workflows/ci.yml` من سلامة `npm run lint` و `npm run build` عند كل `push` أو `pull_request` على فرع `main`.
