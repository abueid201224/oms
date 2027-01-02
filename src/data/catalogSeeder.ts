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
  { code: 'WHT', name: 'أبيض', hex: '#F1F5F9' },
  { code: 'NVY', name: 'كحلي', hex: '#1E3A8A' },
  { code: 'SND', name: 'بيج / زيتوني', hex: '#9C9476' },
];

export const CONFIGURABLE_MODELS: ConfigurableModel[] = [
  {
    id: 'MDL-01',
    nameAr: 'حذاء الجري الحضري برو',
    nameEn: 'Urban Runner Pro',
    category: 'footwear',
    gender: 'رجالي',
    basePriceSar: 420,
    imageUrl: '/src/assets/images/sneaker_obsidian_studio_1798714163352.jpg',
    description: 'نعل مزدوج الكثافة مع شبك مهوّى ملائم لأجواء الخليج والمشي اليومي.',
  },
  {
    id: 'MDL-02',
    nameAr: 'حذاء لوفر شامواه الصحراء',
    nameEn: 'Desert Suede Loafer',
    category: 'footwear',
    gender: 'رجالي',
    basePriceSar: 540,
    imageUrl: '/src/assets/images/loafer_sand_studio_1798714162992.jpg',
    description: 'جلد شامواه طبيعي بخياطة يدوية ونعل مطاطي مرن للمناسبات الرسمية والعمل.',
  },
  {
    id: 'MDL-03',
    nameAr: 'حذاء تدريب نسائي خفيف',
    nameEn: 'Aura Feather Trainer',
    category: 'footwear',
    gender: 'نسائي',
    basePriceSar: 390,
    imageUrl: '/src/assets/images/sneaker_obsidian_studio_1798714163352.jpg',
    description: 'تصميم خفيف الوزن ببطانة طبية داعمة لقوس القدم والنشاط الرياضي.',
  },
  {
    id: 'MDL-04',
    nameAr: 'سنيكرز أطفال سويفت',
    nameEn: 'Junior Swift Sneaker',
    category: 'footwear',
    gender: 'للجنسين',
    basePriceSar: 210,
    imageUrl: '/src/assets/images/kids_trainer_studio_1798714164246.jpg',
    description: 'سنيكرز عملي بشريط لاصق مزدوج ومقدمة معززة لحماية القدم في المدرسة واللعب.',
  },
  {
    id: 'MDL-05',
    nameAr: 'صندل جلد طبيعي مريح',
    nameEn: 'Oasis Leather Slide',
    category: 'footwear',
    gender: 'للجنسين',
    basePriceSar: 260,
    imageUrl: '/src/assets/images/loafer_sand_studio_1798714162992.jpg',
    description: 'نعل تشريحي مريح وجلد طبيعي مقاوم للرطوبة والحرارة.',
  },
  {
    id: 'MDL-06',
    nameAr: 'جاكيت أوفرشيرت تويل قطني',
    nameEn: 'Twill Overshirt Jacket',
    category: 'apparel',
    gender: 'رجالي',
    basePriceSar: 360,
    imageUrl: '/src/assets/images/jacket_navy_studio_1798714163070.jpg',
    description: 'قماش تويل متين بجيوب أمامية مزدوجة وقصّة عصرية متعددة الطبقات.',
  },
  {
    id: 'MDL-07',
    nameAr: 'هودي قطن ثقيل منسوج',
    nameEn: 'Structured Heavy Hoodie',
    category: 'apparel',
    gender: 'للجنسين',
    basePriceSar: 295,
    imageUrl: '/src/assets/images/hoodie_charcoal_studio_1798714163319.jpg',
    description: 'قطن عضوي 420 جرام بثبات عالٍ للون وملمس داخلي ناعم.',
  },
  {
    id: 'MDL-08',
    nameAr: 'قميص بولو بيكيه مهوّى',
    nameEn: 'Breathable Knit Polo',
    category: 'apparel',
    gender: 'رجالي',
    basePriceSar: 225,
    imageUrl: '/src/assets/images/polo_olive_studio_1798714164676.jpg',
    description: 'نسيج بيكيه مسامي مقاوم للتجعد مثالي لبيئة العمل المكتبية واليومية.',
  },
  {
    id: 'MDL-09',
    nameAr: 'معطف كتان عصري خفيف',
    nameEn: 'Modern Linen Coat',
    category: 'apparel',
    gender: 'نسائي',
    basePriceSar: 460,
    imageUrl: '/src/assets/images/jacket_navy_studio_1798714163070.jpg',
    description: 'مزيج كتان وقطن طبيعي بانسيابية عالية ومقاومة للانكماش.',
  },
  {
    id: 'MDL-10',
    nameAr: 'طقم رياضي متكامل',
    nameEn: 'Active Track Set',
    category: 'apparel',
    gender: 'للجنسين',
    basePriceSar: 310,
    imageUrl: '/src/assets/images/hoodie_charcoal_studio_1798714163319.jpg',
    description: 'طقم من قطعتين سريع الجفاف مناسب للتمارين والسفر.',
  },
];

const FOOTWEAR_SIZES: { size: string; ageGroup: AgeGroupType; priceFactor: number }[] = [
  { size: 'EU 28', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: 'EU 30', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: 'EU 32', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: 'EU 33', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: 'EU 34', ageGroup: 'أطفال', priceFactor: 0.8 },
  { size: 'EU 35', ageGroup: 'أطفال', priceFactor: 0.8 },
  { size: 'EU 36', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'EU 37', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'EU 38', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'EU 39', ageGroup: 'شباب', priceFactor: 0.95 },
  { size: 'EU 39.5', ageGroup: 'شباب', priceFactor: 0.95 },
  { size: 'EU 40', ageGroup: 'شباب', priceFactor: 0.95 },
  { size: 'EU 40.5', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 41', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 41.5', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 42', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 42.5', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 43', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 43.5', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 44', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 44.5', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'EU 45', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: 'EU 46', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: 'EU 47', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: 'EU 48', ageGroup: 'بالغون', priceFactor: 1.05 },
];

const APPAREL_SIZES: { size: string; ageGroup: AgeGroupType; priceFactor: number }[] = [
  { size: '4Y', ageGroup: 'أطفال', priceFactor: 0.7 },
  { size: '6Y', ageGroup: 'أطفال', priceFactor: 0.7 },
  { size: '8Y', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: '10Y', ageGroup: 'أطفال', priceFactor: 0.75 },
  { size: '12Y', ageGroup: 'أطفال', priceFactor: 0.8 },
  { size: '14Y', ageGroup: 'أطفال', priceFactor: 0.8 },
  { size: 'YXS', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'YS', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'YM', ageGroup: 'شباب', priceFactor: 0.9 },
  { size: 'YL', ageGroup: 'شباب', priceFactor: 0.95 },
  { size: 'YXL', ageGroup: 'شباب', priceFactor: 0.95 },
  { size: 'Y2XL', ageGroup: 'شباب', priceFactor: 0.95 },
  { size: 'XS', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'S', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'S-Tall', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: 'M', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'M-Tall', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: 'L', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'L-Tall', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: 'XL', ageGroup: 'بالغون', priceFactor: 1 },
  { size: 'XL-Tall', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: '2XL', ageGroup: 'بالغون', priceFactor: 1.05 },
  { size: '3XL', ageGroup: 'بالغون', priceFactor: 1.08 },
  { size: '4XL', ageGroup: 'بالغون', priceFactor: 1.1 },
  { size: '5XL', ageGroup: 'بالغون', priceFactor: 1.1 },
];

/**
 * Generates exact 10 models × 4 colors × 25 sizes = 1,000 Simple SKUs deterministically.
 */
export function generate1000Skus(): SimpleSku[] {
  const skus: SimpleSku[] = [];
  let seq = 100001;

  CONFIGURABLE_MODELS.forEach((model, mIdx) => {
    const sizeMatrix = model.category === 'footwear' ? FOOTWEAR_SIZES : APPAREL_SIZES;
    COLOR_OPTIONS.forEach((color, cIdx) => {
      sizeMatrix.forEach((variant, sIdx) => {
        const cleanSizeCode = variant.size.replace(/\s+/g, '').replace('.', '');
        const sku = `${model.id.replace('-', '')}-${color.code}-${cleanSizeCode}`;
        const barcode = `628100${String(seq).padStart(7, '0')}`;
        seq += 1;

        const priceSar = Math.round((model.basePriceSar * variant.priceFactor) / 5) * 5;
        const costSar = Math.round(priceSar * 0.58);

        // Deterministic stock distribution across Riyadh, Jeddah, Dammam
        // Include deliberate low-stock & single-unit SKUs for QA tests
        const hash = (mIdx * 100 + cIdx * 25 + sIdx) % 37;
        let ruh = 4 + ((mIdx + sIdx * 3 + cIdx) % 18);
        let jed = 3 + ((mIdx * 2 + sIdx + cIdx * 5) % 14);
        let dmm = 2 + ((mIdx + cIdx * 2 + sIdx * 2) % 10);

        if (hash === 0) {
          // Low stock alert candidate
          ruh = 1;
          jed = 0;
          dmm = 0;
        } else if (hash === 5) {
          // Out of stock in Dammam
          dmm = 0;
          jed = 2;
        }

        // Guarantee SKU-01 (MDL01-BLK-EU42) has clean test stock and a dedicated 1-unit QA SKU (MDL01-BLK-EU48)
        if (sku === 'MDL01-BLK-EU48') {
          ruh = 1;
          jed = 0;
          dmm = 0;
        }

        const zoneLetter = model.category === 'footwear' ? 'F' : 'A';
        const zone = `${zoneLetter}-${String((mIdx % 5) + 1).padStart(2, '0')}-${String((cIdx + 1) * 2).padStart(2, '0')}`;

        skus.push({
          sku,
          barcode,
          modelId: model.id,
          modelName: model.nameAr,
          category: model.category,
          gender: model.gender,
          ageGroup: variant.ageGroup,
          colorCode: color.code,
          colorName: color.name,
          colorHex: color.hex,
          size: variant.size,
          priceSar,
          costSar,
          stock: { RUH: ruh, JED: jed, DMM: dmm },
          zone,
        });
      });
    });
  });

  return skus;
}

export const INITIAL_CUSTOMERS: CustomerProfile[] = [
  {
    id: 'CUST-101',
    name: 'فيصل بن عبدالعزيز السبيعي',
    phone: '+966504118822',
    city: 'الرياض',
    segment: 'VIP',
    totalSpentSar: 6840,
    ordersCount: 9,
    // Placeholder until credit policy is set by the business: 0 means no credit is granted.
    creditLimitSar: 0,
    creditSpentSar: 0,
    lastOrderAt: '2026-12-31 10:15',
  },
  {
    id: 'CUST-102',
    name: 'ريم بنت خالد الشهري',
    phone: '+966558902311',
    city: 'جدة',
    segment: 'متكررو الشراء',
    totalSpentSar: 2150,
    ordersCount: 4,
    // Placeholder until credit policy is set by the business: 0 means no credit is granted.
    creditLimitSar: 0,
    creditSpentSar: 0,
    lastOrderAt: '2026-12-30 18:40',
  },
  {
    id: 'CUST-103',
    name: 'سلطان بن محمد العتيبي',
    phone: '+966541209877',
    city: 'الدمام',
    segment: 'عملاء جدد',
    totalSpentSar: 540,
    ordersCount: 1,
    // Placeholder until credit policy is set by the business: 0 means no credit is granted.
    creditLimitSar: 0,
    creditSpentSar: 0,
    lastOrderAt: '2026-12-29 14:22',
  },
  {
    id: 'CUST-104',
    name: 'العنود بنت ناصر الحربي',
    phone: '+966567731204',
    city: 'مكة المكرمة',
    segment: 'VIP',
    totalSpentSar: 4920,
    ordersCount: 7,
    // Placeholder until credit policy is set by the business: 0 means no credit is granted.
    creditLimitSar: 0,
    creditSpentSar: 0,
    lastOrderAt: '2026-12-31 09:05',
  },
];

export function createInitialOrders(skus: SimpleSku[]): StoreOrder[] {
  const s1 = skus.find((s) => s.sku === 'MDL01-BLK-EU42') ?? skus[0];
  const s2 = skus.find((s) => s.sku === 'MDL06-NVY-L') ?? skus[10];
  const s3 = skus.find((s) => s.sku === 'MDL02-SND-EU43') ?? skus[20];
  const s4 = skus.find((s) => s.sku === 'MDL09-BLK-M') ?? skus[30];

  return [
    {
      id: 'MAG-100451',
      customerId: 'CUST-101',
      customerName: 'فيصل بن عبدالعزيز السبيعي',
      phone: '+966504118822',
      city: 'الرياض',
      status: 'Processing',
      paymentMethod: 'مدى',
      totalSar: s1.priceSar + s2.priceSar,
      carrier: 'SMSA',
      awbNumber: 'SMSA-90881241',
      invoiceNumber: 'INV-2026-451',
      createdAt: '2026-12-31 10:15',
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
          sku: s2.sku,
          barcode: s2.barcode,
          modelName: s2.modelName,
          colorName: s2.colorName,
          size: s2.size,
          qty: 1,
          pickedQty: 0,
          unitPriceSar: s2.priceSar,
          warehouse: 'RUH',
        },
      ],
    },
    {
      id: 'MAG-100452',
      customerId: 'CUST-102',
      customerName: 'ريم بنت خالد الشهري',
      phone: '+966558902311',
      city: 'جدة',
      status: 'Pending',
      paymentMethod: 'Tabby',
      totalSar: s4.priceSar,
      carrier: 'Aramex',
      awbNumber: 'ARM-55201948',
      invoiceNumber: 'INV-2026-452',
      createdAt: '2026-12-31 11:02',
      items: [
        {
          sku: s4.sku,
          barcode: s4.barcode,
          modelName: s4.modelName,
          colorName: s4.colorName,
          size: s4.size,
          qty: 1,
          pickedQty: 0,
          unitPriceSar: s4.priceSar,
          warehouse: 'JED',
        },
      ],
    },
    {
      id: 'MAG-100453',
      customerId: 'CUST-103',
      customerName: 'سلطان بن محمد العتيبي',
      phone: '+966541209877',
      city: 'الدمام',
      status: 'Shipped',
      paymentMethod: 'COD',
      totalSar: s3.priceSar,
      carrier: 'AJEX',
      awbNumber: 'AJX-77120499',
      invoiceNumber: 'INV-2026-453',
      createdAt: '2026-12-30 16:30',
      items: [
        {
          sku: s3.sku,
          barcode: s3.barcode,
          modelName: s3.modelName,
          colorName: s3.colorName,
          size: s3.size,
          qty: 1,
          pickedQty: 1,
          unitPriceSar: s3.priceSar,
          warehouse: 'DMM',
        },
      ],
    },
  ];
}

export function createInitialErpOutbox(orders: StoreOrder[]): ErpOutboxEvent[] {
  const events: ErpOutboxEvent[] = [];
  orders.forEach((order, idx) => {
    order.items.forEach((item, itemIdx) => {
      events.push({
        id: `OUT-${1001 + idx * 10 + itemIdx}`,
        orderId: order.id,
        sku: item.sku,
        qty: item.qty,
        erpSystem: 'Oracle Fusion',
        dispensingOrderId: `ORA-DSP-${7720 + idx * 10 + itemIdx}`,
        idempotencyKey: `idem_${order.id}_${item.sku}`,
        status: idx === 1 ? 'Pending' : 'Synced',
        attempts: 1,
        createdAt: order.createdAt,
      });
    });
  });
  return events;
}

export function generate12MonthSimulation(multiplier = 1): MonthlySalesPoint[] {
  const baseMonths: Omit<MonthlySalesPoint, 'revenueSar' | 'ordersCount'>[] = [
    { month: 'يناير', seasonTag: 'تخفيضات الشتاء', apparelSharePct: 62, footwearSharePct: 38 },
    { month: 'فبراير', seasonTag: 'يوم التأسيس', apparelSharePct: 58, footwearSharePct: 42 },
    { month: 'مارس', seasonTag: 'ذروة رمضان', apparelSharePct: 64, footwearSharePct: 36 },
    { month: 'أبريل', seasonTag: 'عيد الفطر', apparelSharePct: 55, footwearSharePct: 45 },
    { month: 'مايو', seasonTag: 'موسم اعتيادي', apparelSharePct: 51, footwearSharePct: 49 },
    { month: 'يونيو', seasonTag: 'عيد الأضحى', apparelSharePct: 54, footwearSharePct: 46 },
    { month: 'يوليو', seasonTag: 'موسم السفر والصيف', apparelSharePct: 48, footwearSharePct: 52 },
    { month: 'أغسطس', seasonTag: 'العودة للمدارس', apparelSharePct: 46, footwearSharePct: 54 },
    { month: 'سبتمبر', seasonTag: 'اليوم الوطني السعودي', apparelSharePct: 56, footwearSharePct: 44 },
    { month: 'أكتوبر', seasonTag: 'تشكيلة الخريف', apparelSharePct: 59, footwearSharePct: 41 },
    { month: 'نوفمبر', seasonTag: 'ذروة الجمعة البيضاء', apparelSharePct: 53, footwearSharePct: 47 },
    { month: 'ديسمبر', seasonTag: 'موسم الشتاء والأعياد', apparelSharePct: 65, footwearSharePct: 35 },
  ];

  const baseRevenues = [
    340000, 465000, 720000, 690000, 295000, 640000, 320000, 510000, 595000, 380000, 890000, 610000,
  ];

  return baseMonths.map((m, idx) => {
    const rev = Math.round(baseRevenues[idx] * multiplier);
    const ordersCount = Math.round(rev / 415);
    return {
      ...m,
      revenueSar: rev,
      ordersCount,
    };
  });
}

/** Placeholder: no product bundles are defined yet. Bundle prices must come from the business, never from code. */
export function createInitialBundles(_skus: SimpleSku[]): ProductBundle[] {
  return [];
}
