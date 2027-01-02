import type { AuditEntry } from '../audit';
import type { PersistedStoreState } from '../store';
import type { ErpOutboxEvent, SimpleSku, StoreOrder } from '../../src/types/catalog';
import type { Shortage } from '../store';

/** Everything a report reads. Built the same way from the in-memory state or from database rows. */
export interface ReportDataset {
  orders: StoreOrder[];
  shortages: Shortage[];
  outbox: ErpOutboxEvent[];
  skus: SimpleSku[];
  audit: AuditEntry[];
  /** Result of AuditLog.verify() at the time the dataset was built. */
  auditChainOk: boolean;
}

export function datasetFromState(state: PersistedStoreState, audit: AuditEntry[], auditChainOk: boolean): ReportDataset {
  return {
    orders: state.orders,
    shortages: state.shortages,
    outbox: state.outbox,
    skus: state.skus,
    audit,
    auditChainOk,
  };
}
