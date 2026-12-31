import { StoreOrder } from '../src/types/catalog';

/** Carriers named in the shipping step of the plan. */
export const CARRIERS = ['Aramex', 'Ajex', 'BARQ', 'SMSA'] as const;
export type Carrier = (typeof CARRIERS)[number];

export type GatedAction = 'ship' | 'cancel' | 'hold' | 'unhold' | 'print_label';

export interface GateContext {
  /** Required: which business process performed the action (recorded as "User Process"). */
  userProcess?: string;
  /** Optional channel the request came from (recorded as "From App"). */
  fromApp?: string;
}

export interface GateIssue {
  code: string;
  message: string;
  /** Blocking issues stop the action. Non-blocking issues are reported as exceptions. */
  blocking: boolean;
}

const SHIPPABLE: StoreOrder['status'][] = ['Pending', 'Processing'];
const CLOSED: StoreOrder['status'][] = ['Shipped', 'Completed', 'Returned', 'Cancelled'];

/**
 * Validation gates, evaluated before every order action.
 * Pure: reads the order and the context, never mutates anything.
 */
export function checkGates(order: StoreOrder, action: GatedAction, ctx: GateContext): GateIssue[] {
  const issues: GateIssue[] = [];
  const add = (code: string, message: string, blocking: boolean) => issues.push({ code, message, blocking });

  if (!ctx.userProcess?.trim()) {
    add('user_process_missing', 'مطلوب تحديد الإجراء المنفذ (User Process).', true);
  }
  if (order.status === 'Completed' && order.shippingStatus?.endsWith('Ready For Delivery')) {
    add('status_shipping_conflict', 'الحالة Completed تتعارض مع حالة الشحن Ready For Delivery.', true);
  }
  if (!ctx.fromApp?.trim()) {
    add('from_app_missing', 'قناة الطلب (From App) غير محددة.', false);
  }
  if ((action === 'ship' || action === 'cancel') && !order.phone?.trim()) {
    add('mobile_missing', 'رقم الجوال غير موجود، ولا يُنفذ هذا الإجراء بدونه.', true);
  }

  switch (action) {
    case 'ship':
      if (order.onHold) add('on_hold', 'الطلب معلّق، ويجب رفع التعليق أولاً.', true);
      if (!SHIPPABLE.includes(order.status)) add('invalid_state', 'الحالة لا تسمح بالشحن: ' + order.status, true);
      break;
    case 'cancel':
      if (order.status === 'Cancelled') add('already_cancelled', 'الطلب ملغى مسبقاً.', true);
      else if (CLOSED.includes(order.status)) add('invalid_state', 'لا يمكن إلغاء طلب بحالة ' + order.status + '.', true);
      break;
    case 'hold':
      if (order.onHold) add('already_on_hold', 'الطلب معلّق مسبقاً.', true);
      if (CLOSED.includes(order.status)) add('invalid_state', 'لا يمكن تعليق طلب بحالة ' + order.status + '.', true);
      break;
    case 'unhold':
      if (!order.onHold) add('not_on_hold', 'الطلب غير معلّق.', true);
      break;
    case 'print_label':
      if (!order.shippingStatus) add('not_shipped', 'لا يمكن طباعة بوليصة قبل الشحن.', true);
      if (!order.awbNumber) add('awb_missing', 'رقم البوليصة غير موجود.', true);
      break;
  }
  return issues;
}

/** First blocking issue, if any. */
export function firstBlocking(issues: GateIssue[]): GateIssue | undefined {
  return issues.find((i) => i.blocking);
}
