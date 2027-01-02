import { buildOutboxEventsForOrder } from '../services/erp/erpMiddleware';
import {
  AgeGroupType,
  ColorOption,
  ConfigurableModel,
  CustomerProfile,
  ErpOutboxEvent,
  MonthlySalesPoint,
  ProductBundle,
  SimpleSku,
  StoreOrder,
} from '../types/catalog';

export const COLOR_OPTIONS: ColorOption[] = [
  { code: 'BLK', name: 'أسود', hex: '#18181B' },
  { code: 'WHT', name: 'أبيض', hex: '#F8FAFC' },
  { code: 'NVY', name: 'كحلي', hex: '#1E3A8A' },
  { code: 'SND', name: 'بيج / زيتوني', hex: '#847D64' },
];

export const CONFIGURABLE_MODELS: ConfigurableModel[] = [
  {
    id: 'MOD-01',
    nameAr: 'حذاء جري رياضي أوبسيديان',
    nameEn: 'Obsidian Runner Sneaker',
    category: 'footwear',
    gender: 'رجالي',
    basePriceSar: 420,
    imageUrl: '/src/assets/images/sneaker_obsidian_studio_1798714163352.jpg',
    description: 'حذاء جري شبكي عالي التهوية بنعل ممتص للصدمات، مصمم للأجواء الحارة والاستخدام اليومي المكثف.',
  },
  {
    id: 'MOD-02',
    nameAr: 'حذاء لوفر كلاسيك رملي',
    nameEn: 'Sand Classic Suede Loafer',
    category: 'footwear',
    gender: 'رجالي',
    basePriceSar: 390,
    imageUrl: '/src/assets/images/loafer_sand_studio_1798714162992.jpg',
    description: 'لوفر شمواه فاخر ببطانة جلدية مرنة يناسب الإطلالات الرسمية والكاجوال الأنيق في الخليج.',
  },
  {
    id: 'MOD-03',
    nameAr: 'جاكيت أوفرشيرت كحلي رسمي',
    nameEn: 'Navy Structured Overshirt',
    category: 'apparel',
    gender: 'رجالي',
    basePriceSar: 340,
    imageUrl: '/src/assets/images/jacket_navy_studio_1798714163070.jpg',
    description: 'جاكيت خفيف بقصة عملية وأزرار معدنية مخفية، مثالي للأمسيات المعتدلة والعمل.',
  },
  {
    id: 'MOD-04',
    nameAr: 'هودي قطن ثقيل فحمي',
    nameEn: 'Charcoal Heavyweight Hoodie',
    category: 'apparel',
    gender: 'للجنسين',
    basePriceSar: 280,
    imageUrl: '/src/assets/images/hoodie_charcoal_studio_1798714163319.jpg',
    description: 'هودي قطن عضوي 100% بكثافة 420 جم/م²، قصة مريحة مناسبة للشتاء والسفر.',
  },
  {
    id: 'MOD-05',
    nameAr: 'حذاء رياضي خفيف للنشاط',
    nameEn: 'Active Junior Trainer',
    category: 'footwear',
    gender: 'للجنسين',
    basePriceSar: 260,
    imageUrl: '/src/assets/images/kids_trainer_studio_1798714164246.jpg',
    description: 'حذاء مرن بخفة عالية ونعل مانع للانزلاق مخصص للحركة المستمرة والأنشطة المدرسية والرياضية.',
  },
  {
    id: 'MOD-06',
    nameAr: 'تيشيرت بولو بيكيه زيتوني',
    nameEn: 'Olive Pique Polo Shirt',
    category: 'apparel',
    gender: 'رجالي',
    basePriceSar: 195,
    imageUrl: '/src/assets/images/polo_olive_studio_1798714164676.jpg',
    description: 'تيشيرت بولو بقطن بيكيه مسامي مقاوم للتجعد ومناسب لأجواء الصيف الخليجية.',
  },
  {
    id: 'MOD-07',
    nameAr: 'سنيكرز يومي مبطن',
    nameEn: 'Urban Cushioned Sneaker',
    category: 'footwear',
    gender: 'نسائي',
    basePriceSar: 360,
    imageUrl: '/src/assets/images/sneaker_obsidian_studio_1798714163352.jpg',
    description: 'سنيكرز عصري بنعل داخلي رغوي داعم لقوس القدم وتصميم انسيابي خفيف الوزن.',
  },
  {
    id: 'MOD-08',
    nameAr: 'كارديجان صوف خفيف',
    nameEn: 'Essential Knit Cardigan',
    category: 'apparel',
    gender: 'نسائي',
    basePriceSar: 310,
    imageUrl: '/src/assets/images/jacket_navy_studio_1798714163070.jpg',
    description: 'كارديجان منسوج بمزيج قطن وصوف ناعم يوفر الدفء الخفيف والأناقة اليومية.',
  },
  {
    id: 'MOD-09',
    nameAr: 'حذاء سليب أون مريح',
    nameEn: 'Comfort Slip-On Moccasin',
    category: 'footwear',
    gender: 'نسائي',
    basePriceSar: 330,
    imageUrl: '/src/assets/images/loafer_sand_studio_1798714162992.jpg',
    description: 'حذاء سهل الارتداء ببطانة فائقة النعومة وخياطة يدوية متينة.',
  },
  {
    id: 'MOD-10',
    nameAr: 'طقم رياضي قطني ناعم',
    nameEn: 'Soft Cotton Tracksuit Set',
    category: 'apparel',
    gender: 'للجنسين',
    basePriceSar: 350,
    imageUrl: '/src/assets/images/hoodie_charcoal_studio_1798714163319.jpg',
    description: 'طقم قطني متكامل من قطعتين بملمس ناعم وثبات لون عالٍ بعد الغسيل المتكرر.',
  },
];

interface SizeSpec {
  size: string;
  slug: string;
  ageGroup: AgeGroupType;
  priceFactor: number;
}

const FOOTWEAR_SIZES: SizeSpec[] = [
  { size: 'EU 28', slug: 'E28', ageGroup: 'أطفال', priceFactor: 0.72 },
  { size: 'EU 29', slug: 'E29', ageGroup: 'أطفال', priceFactor: 0.72 },
  { size: 'EU 30', slug: 'E30', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: 'EU 31', slug: 'E31', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: 'EU 32', slug: 'E32', ageGroup: 'أطفال', priceFactor: 0.78 },
  { size: 'EU 33', slug: 'E33', ageGroup: 'أطفال', priceFactor: 0.78 },
  { size: 'EU 34', slug: 'E34', ageGroup: 'شباب', priceFactor: 0.86 },
  { size: 'EU 35', slug: 'E35', ageGroup: 'شباب', priceFactor: 0.86 },
  { size: 'EU 36', slug: 'E36', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'EU 37', slug: 'E37', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'EU 38', slug: 'E38', ageGroup: 'شباب', priceFactor: 0.92 },
  { size: 'EU 39', slug: 'E39', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 40', slug: 'E40', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 40.5', slug: 'E40H', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 41', slug: 'E41', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 41.5', slug: 'E41H', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 42', slug: 'E42', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 42.5', slug: 'E42H', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 43', slug: 'E43', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 43.5', slug: 'E43H', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 44', slug: 'E44', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'EU 44.5', slug: 'E44H', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: 'EU 45', slug: 'E45', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: 'EU 46', slug: 'E46', ageGroup: 'بالغون', priceFactor: 1.08 },
  { size: 'EU 47', slug: 'E47', ageGroup: 'بالغون', priceFactor: 1.08 },
];

const APPAREL_SIZES: SizeSpec[] = [
  { size: 'K-4Y', slug: 'K04', ageGroup: 'أطفال', priceFactor: 0.7 },
  { size: 'K-6Y', slug: 'K06', ageGroup: 'أطفال', priceFactor: 0.72 },
  { size: 'K-8Y', slug: 'K08', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: 'K-10Y', slug: 'K10', ageGroup: 'أطفال', priceFactor: 0.78 },
  { size: 'K-12Y', slug: 'K12', ageGroup: 'أطفال', priceFactor: 0.8 },
  { size: 'K-14Y', slug: 'K14', ageGroup: 'أطفال', priceFactor: 0.82 },
  { size: 'Y-XS', slug: 'YXS', ageGroup: 'شباب', priceFactor: 0.88 },
  { size: 'Y-S', slug: 'YSM', ageGroup: 'شباب', priceFactor: 0.88 },
  { size: 'Y-M', slug: 'YMD', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'Y-L', slug: 'YLG', ageGroup: 'شباب', priceFactor: 0.92 },
  { size: 'Y-XL', slug: 'YXL', ageGroup: 'شباب', priceFactor: 0.92 },
  { size: 'XS', slug: 'AXS', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'S', slug: 'ASM', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'M', slug: 'AMD', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'L', slug: 'ALG', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'XL', slug: 'AXL', ageGroup: 'بالغون', priceFactor: 1.0 },
  { size: 'XXL', slug: 'A2X', ageGroup: 'بالغون', priceFactor: 1.04 },
  { size: '3XL', slug: 'A3X', ageGroup: 'بالغون', priceFactor: 1.06 },
  { size: 'S-Tall', slug: 'STL', ageGroup: 'بالغون', priceFactor: 1.04 },
  { size: 'M-Tall', slug: 'MTL', ageGroup: 'بالغون', priceFactor: 1.04 },
  { size: 'L-Tall', slug: 'LTL', ageGroup: 'بالغون', priceFactor: 1.04 },
  { size: 'XL-Tall', slug: 'XTL', ageGroup: 'بالغون', priceFactor: 1.06 },
  { size: 'XXL-Tall', slug: '2TL', ageGroup: 'بالغون', priceFactor: 1.08 },
  { size: 'M-Slim', slug: 'MSL', ageGroup: 'بالغون', priceFactor: 1.02 },
  { size: 'L-Slim', slug: 'LSL', ageGroup: 'بالغون', priceFactor: 1.02 },
];

export function generate1000Skus(): SimpleSku[] {
  const skus: SimpleSku[] = [];
  let seq = 0;

  for (let mIdx = 0; mIdx < CONFIGURABLE_MODELS.length; mIdx += 1) {
    const model = CONFIGURABLE_MODELS[mIdx];
    const sizeList = model.category === 'footwear' ? FOOTWEAR_SIZES : APPAREL_SIZES;

    for (let cIdx = 0; cIdx < COLOR_OPTIONS.length; cIdx += 1) {
      const color = COLOR_OPTIONS[cIdx];

      for (let sIdx = 0; sIdx < sizeList.length; sIdx += 1) {
        const spec = sizeList[sIdx];
        seq += 1;

        const priceSar = Math.round((model.basePriceSar * spec.priceFactor) / 5) * 5;
        const costSar = Math.round(priceSar * 0.52);

        // Deterministic stock: ~45 critical low-stock SKUs (total 1..4), rest healthy across RUH/JED/DMM.
        const seed = (mIdx * 97 + cIdx * 31 + sIdx * 13) % 100;
        let ruh: number;
        let jed: number;
        let dmm: number;
        if (seq > 10 && seed < 5) {
          ruh = seed % 2 === 0 ? 1 : 2;
          jed = 1;
          dmm = seed % 3 === 0 ? 1 : 0;
        } else {
          ruh = 6 + ((mIdx * 3 + cIdx * 5 + sIdx * 7) % 15);
          jed = 4 + ((mIdx * 5 + cIdx * 2 + sIdx * 3) % 12);
          dmm = 3 + ((mIdx * 2 + cIdx * 4 + sIdx * 5) % 10);
        }

        const skuCode = `${model.id.replace('-', '')}-${color.code}-${spec.slug}`;
        const barcode = `628100${String(100000 + seq)}`;
        const zone = `${String.fromCharCode(65 + (mIdx % 5))}-${String((sIdx % 12) + 1).padStart(2, '0')}`;

        skus.push({
          sku: skuCode,
          barcode,
          modelId: model.id,
          modelName: model.nameAr,
          category: model.category,
          gender: model.gender,
          ageGroup: spec.ageGroup,
          colorCode: color.code,
          colorName: color.name,
          colorHex: color.hex,
          size: spec.size,
          priceSar,
          costSar,
          stock: { RUH: ruh, JED: jed, DMM: dmm },
          zone,
        });
      }
    }
  }

  return skus;
}

export const INITIAL_CUSTOMERS: CustomerProfile[] = [
  {
    id: 'CUST-101',
    name: 'فيصل بن سعود القحطاني',
    phone: '+966504118822',
    city: 'الرياض',
    segment: 'VIP',
    totalSpentSar: 6840,
    ordersCount: 9,
    creditLimitSar: 15000,
    creditSpentSar: 1200,
    lastOrderAt: '2026-12-30 14:20',
  },
  {
    id: 'CUST-102',
    name: 'نورة بنت عبدالعزيز السبيعي',
    phone: '+966558903311',
    city: 'جدة',
    segment: 'VIP',
    totalSpentSar: 5120,
    ordersCount: 7,
    creditLimitSar: 12000,
    creditSpentSar: 800,
    lastOrderAt: '2026-12-30 11:45',
  },
  {
    id: 'CUST-103',
    name: 'خالد بن ناصر الدوسري',
    phone: '+966542219900',
    city: 'الدمام',
    segment: 'متكررو الشراء',
    totalSpentSar: 2190,
    ordersCount: 4,
    creditLimitSar: 6000,
    creditSpentSar: 0,
    lastOrderAt: '2026-12-29 19:05',
  },
  {
    id: 'CUST-104',
    name: 'سارة بنت محمد الغامدي',
    phone: '+966567741122',
    city: 'مكة المكرمة',
    segment: 'متكررو الشراء',
    totalSpentSar: 1640,
    ordersCount: 3,
    creditLimitSar: 5000,
    creditSpentSar: 0,
    lastOrderAt: '2026-12-28 16:30',
  },
  {
    id: 'CUST-105',
    name: 'عمر بن راشد العتيبي',
    phone: '+966509334455',
    city: 'الرياض',
    segment: 'عملاء جدد',
    totalSpentSar: 420,
    ordersCount: 1,
    creditLimitSar: 3000,
    creditSpentSar: 0,
    lastOrderAt: '2026-12-31 09:15',
  },
];

export function createInitialBundles(skus: SimpleSku[]): ProductBundle[] {
  const sShoe = skus[16] ?? skus[0];
  const sPolo = skus[516] ?? skus[1] ?? skus[0];
  const sJacket = skus[216] ?? skus[2] ?? skus[0];
  const sHoodie = skus[316] ?? skus[3] ?? skus[0];
  const sSlipOn = skus[816] ?? skus[4] ?? skus[0];
  const sCardigan = skus[716] ?? skus[5] ?? skus[0];

  const round5 = (n: number) => Math.max(50, Math.round((n * 0.9) / 5) * 5);

  return [
    {
      id: 'BND-01',
      bundleSku: 'BND-RUN-PRO',
      nameAr: 'حزمة الجري الرياضي المتكاملة',
      description: 'حذاء جري رياضي + تيشيرت بولو مسامي مع خصم الحزمة',
      components: [
        { sku: sShoe.sku, qty: 1 },
        { sku: sPolo.sku, qty: 1 },
      ],
      bundlePriceSar: round5(sShoe.priceSar + sPolo.priceSar),
      active: true,
    },
    {
      id: 'BND-02',
      bundleSku: 'BND-WINTER-DUO',
      nameAr: 'حزمة الشتاء الثنائية',
      description: 'جاكيت أوفرشيرت رسمي + هودي قطن ثقيل',
      components: [
        { sku: sJacket.sku, qty: 1 },
        { sku: sHoodie.sku, qty: 1 },
      ],
      bundlePriceSar: round5(sJacket.priceSar + sHoodie.priceSar),
      active: true,
    },
    {
      id: 'BND-03',
      bundleSku: 'BND-DAILY-LUX',
      nameAr: 'حزمة الإطلالة اليومية الأنيقة',
      description: 'حذاء سليب أون مريح + كارديجان قطن وصوف خفيف',
      components: [
        { sku: sSlipOn.sku, qty: 1 },
        { sku: sCardigan.sku, qty: 1 },
      ],
      bundlePriceSar: round5(sSlipOn.priceSar + sCardigan.priceSar),
      active: true,
    },
  ];
}

export function createInitialOrders(skus: SimpleSku[]): StoreOrder[] {
  const s1 = skus[16] ?? skus[0];
  const s2 = skus[116] ?? skus[1] ?? skus[0];
  const s3 = skus[240] ?? skus[2] ?? skus[0];
  const s4 = skus[365] ?? skus[3] ?? skus[0];
  const s5 = skus[612] ?? skus[4] ?? skus[0];

  const orders: StoreOrder[] = [
    {
      id: 'MAG-100401',
      customerId: 'CUST-101',
      customerName: 'فيصل بن سعود القحطاني',
      phone: '+966504118822',
      city: 'الرياض',
      status: 'Pending',
      paymentMethod: 'مدى',
      totalSar: s1.priceSar + s3.priceSar,
      carrier: 'SMSA',
      awbNumber: 'AWB-8812041',
      invoiceNumber: 'INV-2026-401',
      createdAt: '2026-12-31 09:10',
      items: [
        {
          sku: s1.sku,
          barcode: s1.barcode,
          modelName: s1.modelName,
          colorName: s1.colorName,
          size: s1.size,
          qty: 1,
          pickedQty: 0,
          unitPriceSar: s1.priceSar,
          warehouse: 'RUH',
        },
        {
          sku: s3.sku,
          barcode: s3.barcode,
          modelName: s3.modelName,
          colorName: s3.colorName,
          size: s3.size,
          qty: 1,
          pickedQty: 0,
          unitPriceSar: s3.priceSar,
          warehouse: 'RUH',
        },
      ],
    },
    {
      id: 'MAG-100402',
      customerId: 'CUST-102',
      customerName: 'نورة بنت عبدالعزيز السبيعي',
      phone: '+966558903311',
      city: 'جدة',
      status: 'Processing',
      paymentMethod: 'Tabby',
      totalSar: s4.priceSar * 2,
      carrier: 'Aramex',
      awbNumber: 'AWB-8812042',
      invoiceNumber: 'INV-2026-402',
      createdAt: '2026-12-31 08:40',
      items: [
        {
          sku: s4.sku,
          barcode: s4.barcode,
          modelName: s4.modelName,
          colorName: s4.colorName,
          size: s4.size,
          qty: 2,
          pickedQty: 1,
          unitPriceSar: s4.priceSar,
          warehouse: 'JED',
        },
      ],
    },
    {
      id: 'MAG-100403',
      customerId: 'CUST-103',
      customerName: 'خالد بن ناصر الدوسري',
      phone: '+966542219900',
      city: 'الدمام',
      status: 'Shipped',
      paymentMethod: 'Apple Pay',
      totalSar: s2.priceSar,
      carrier: 'AJEX',
      awbNumber: 'AWB-8812043',
      invoiceNumber: 'INV-2026-403',
      createdAt: '2026-12-30 18:15',
      items: [
        {
          sku: s2.sku,
          barcode: s2.barcode,
          modelName: s2.modelName,
          colorName: s2.colorName,
          size: s2.size,
          qty: 1,
          pickedQty: 1,
          unitPriceSar: s2.priceSar,
          warehouse: 'DMM',
        },
      ],
    },
    {
      id: 'MAG-100404',
      customerId: 'CUST-104',
      customerName: 'سارة بنت محمد الغامدي',
      phone: '+966567741122',
      city: 'مكة المكرمة',
      status: 'Completed',
      paymentMethod: 'Tamara',
      totalSar: s5.priceSar,
      carrier: 'SPL',
      awbNumber: 'AWB-8812044',
      invoiceNumber: 'INV-2026-404',
      createdAt: '2026-12-29 15:25',
      items: [
        {
          sku: s5.sku,
          barcode: s5.barcode,
          modelName: s5.modelName,
          colorName: s5.colorName,
          size: s5.size,
          qty: 1,
          pickedQty: 1,
          unitPriceSar: s5.priceSar,
          warehouse: 'JED',
        },
      ],
    },
  ];

  return orders;
}

export function createInitialErpOutbox(orders: StoreOrder[]): ErpOutboxEvent[] {
  return orders.flatMap((order, idx) =>
    buildOutboxEventsForOrder(order, 'Oracle Fusion', idx === 0)
  );
}

const SEASONAL_MONTHS: {
  month: string;
  seasonTag: string;
  baseRevenue: number;
  baseOrders: number;
  apparelSharePct: number;
}[] = [
  { month: 'يناير', seasonTag: 'تخفيضات الشتاء', baseRevenue: 485000, baseOrders: 1120, apparelSharePct: 62 },
  { month: 'فبراير', seasonTag: 'يوم التأسيس', baseRevenue: 590000, baseOrders: 1380, apparelSharePct: 58 },
  { month: 'مارس', seasonTag: 'موسم رمضان', baseRevenue: 740000, baseOrders: 1710, apparelSharePct: 54 },
  { month: 'أبريل', seasonTag: 'عيد الفطر المبارك', baseRevenue: 820000, baseOrders: 1920, apparelSharePct: 51 },
  { month: 'مايو', seasonTag: 'موسم الربيع', baseRevenue: 460000, baseOrders: 1060, apparelSharePct: 48 },
  { month: 'يونيو', seasonTag: 'عيد الأضحى والصيف', baseRevenue: 710000, baseOrders: 1640, apparelSharePct: 52 },
  { month: 'يوليو', seasonTag: 'إجازة الصيف والسفر', baseRevenue: 495000, baseOrders: 1150, apparelSharePct: 46 },
  { month: 'أغسطس', seasonTag: 'العودة للمدارس', baseRevenue: 655000, baseOrders: 1510, apparelSharePct: 44 },
  { month: 'سبتمبر', seasonTag: 'اليوم الوطني السعودي', baseRevenue: 730000, baseOrders: 1690, apparelSharePct: 56 },
  { month: 'أكتوبر', seasonTag: 'بداية الخريف', baseRevenue: 520000, baseOrders: 1210, apparelSharePct: 59 },
  { month: 'نوفمبر', seasonTag: 'الجمعة البيضاء', baseRevenue: 890000, baseOrders: 2080, apparelSharePct: 55 },
  { month: 'ديسمبر', seasonTag: 'موسم الرياض والشتاء', baseRevenue: 760000, baseOrders: 1760, apparelSharePct: 64 },
];

export function generate12MonthSimulation(multiplier = 1): MonthlySalesPoint[] {
  const safeMult = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return SEASONAL_MONTHS.map((m) => ({
    month: m.month,
    seasonTag: m.seasonTag,
    revenueSar: Math.round(m.baseRevenue * safeMult),
    ordersCount: Math.round(m.baseOrders * safeMult),
    apparelSharePct: m.apparelSharePct,
    footwearSharePct: 100 - m.apparelSharePct,
  }));
}
