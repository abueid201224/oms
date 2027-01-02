export type AdminTabId =
  | 'dashboard'
  | 'catalog'
  | 'sales'
  | 'customers'
  | 'inventory'
  | 'reports'
  | 'integrations'
  | 'sandbox'
  | 'audit'
  | 'grid'
  | 'users';

export type WorkspaceMode = 'admin' | 'storefront';

export type ProductCategory = 'footwear' | 'apparel';
export type GenderType = 'رجالي' | 'نسائي' | 'للجنسين';
export type AgeGroupType = 'أطفال' | 'شباب' | 'بالغون';
export type ColorCode = 'BLK' | 'WHT' | 'NVY' | 'SND';

export type OrderStatus = 'Pending' | 'Processing' | 'Shipped' | 'Completed' | 'Returned' | 'Cancelled';
export type PaymentMethod = 'مدى' | 'Apple Pay' | 'Tabby' | 'Tamara' | 'COD';
export type ErpSystem = 'Oracle Fusion' | 'SAP S/4HANA' | 'Odoo 17';
export type ErpSyncStatus = 'Synced' | 'Pending' | 'Failed';
export type WarehouseCode = 'RUH' | 'JED' | 'DMM';

export interface ColorOption {
  code: ColorCode;
  name: string;
  hex: string;
}

export interface ConfigurableModel {
  id: string;
  nameAr: string;
  nameEn: string;
  category: ProductCategory;
  gender: GenderType;
  basePriceSar: number;
  imageUrl?: string;
  description: string;
}

export interface SimpleSku {
  sku: string;
  barcode: string;
  modelId: string;
  modelName: string;
  category: ProductCategory;
  gender: GenderType;
  ageGroup: AgeGroupType;
  colorCode: ColorCode;
  colorName: string;
  colorHex: string;
  size: string;
  priceSar: number;
  costSar: number;
  stock: {
    RUH: number;
    JED: number;
    DMM: number;
  };
  zone: string;
}

export interface OrderLineItem {
  sku: string;
  barcode: string;
  modelName: string;
  colorName: string;
  size: string;
  qty: number;
  pickedQty: number;
  unitPriceSar: number;
  warehouse: WarehouseCode;
}

export interface StoreOrder {
  id: string;
  customerId: string;
  customerName: string;
  phone: string;
  city: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  totalSar: number;
  carrier: 'SMSA' | 'Aramex' | 'AJEX' | 'SPL';
  awbNumber: string;
  invoiceNumber: string;
  createdAt: string;
  items: OrderLineItem[];
  /** Set by the shipping job, e.g. "Ajex - Ready For Delivery". */
  shippingStatus?: string;
  shippingCarrier?: string;
  onHold?: boolean;
  labelPrinted?: boolean;
  cancelled?: { reason: string; by: string; at: string };
}

export interface CustomerProfile {
  id: string;
  name: string;
  phone: string;
  city: string;
  segment: 'VIP' | 'متكررو الشراء' | 'عملاء جدد';
  totalSpentSar: number;
  ordersCount: number;
  lastOrderAt: string;
}

export interface ErpOutboxEvent {
  id: string;
  orderId: string;
  sku: string;
  qty: number;
  erpSystem: ErpSystem;
  dispensingOrderId: string;
  idempotencyKey: string;
  status: ErpSyncStatus;
  attempts: number;
  createdAt: string;
  lastError?: string;
}

export interface MonthlySalesPoint {
  month: string;
  seasonTag: string;
  revenueSar: number;
  ordersCount: number;
  apparelSharePct: number;
  footwearSharePct: number;
}

export interface CartItem {
  sku: string;
  qty: number;
}
