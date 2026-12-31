# ADR 0001: Option 1 (operational tabs inside one OMS) for phase 1

Status: accepted for phase 1. Re-evaluate at the six-month review.

## Context

Two advisory documents compare two phase-1 paths:
- Option 1: helper tabs inside one OMS application.
- Option 2: standalone helper apps (warehouse picker app, integration middleware, finance portal) beside the OMS core.

Both documents use the same phase structure (four phases, 32 weeks). Their cost estimates are the documents' own figures and have not been verified against suppliers.

| Phase | Option 1 (SAR) | Option 2 (SAR) |
|---|---|---|
| 1 MVP & Core (weeks 1–10) | 280,000 | 410,000 |
| 2 Advanced warehouse (weeks 11–18) | 190,000 | 255,000 |
| 3 ZATCA, COD reconciliation (weeks 19–25) | 165,000 | 215,000 |
| 4 Analytics, fleet (weeks 26–32) | 140,000 | 185,000 |
| Total | 775,000 | 1,065,000 |

## Decision

Build phase 1 as Option 1.

## Criteria

1. Cost: the document estimates are about 27% lower across the four phases.
2. Time to a working core: the same ten-week MVP, with fewer deployables to integrate and test.
3. Access control: one application to protect with RBAC and one audit log, which phase 1 needs.
4. Operational risk: fewer network hops between the screens staff use and the order core.

## Consequences

- Helper tabs must stay behind module boundaries (`src/services/*`) so a tab can later move into its own app without rewriting the order core.
- The UI is one bundle. Watch its size as tabs grow.
- Option 2's separate integration middleware is deferred. The ERP outbox stays in the OMS until ERP volume justifies a separate worker.

## Not yet established

- Actual supplier prices and delivery times.
- Whether the ERP outbox needs its own worker before phase 3.
- The phase-1 performance targets (P95 180 ms, 1,500 orders per minute) are targets, not measurements.
