import { apiFetch, getApiBaseUrl } from './apiConfig';

export interface SettlementSummaryData {
  dayId: number | null;
  businessDate: string;
  dayStatus: string;
  startedDate: string | null;
  startedBy: string | null;
  closedDate: string | null;
  closedBy: string | null;
  cards: {
    openingAmount: number;
    cashIn: number;
    cashOut: number;
    netSales: number;
    closingAmount: number;
  };
  salesSummary: {
    totalVehiclesServiced: number;
    totalCarWashBills: number;
    completedServices: number;
    pendingServices: number;
    carWashServiceSales: number;
    additionalServiceSales: number;
    totalDiscount: number;
    gst: number;
    cancelledBills: number;
    refundAmount: number;
    netSales: number;
    outstandingCredit: number;
  };
  paymentSummary: Array<{
    key: string;
    label: string;
    cashIn: number;
    cashOut: number;
  }>;
  cashMovements: Array<{
    movementId: number;
    movementType: 'CASH_IN' | 'CASH_OUT';
    amount: number;
    category: string;
    reason: string;
    referenceNo: string;
    enteredBy: string;
    createdDate: string;
  }>;
  serviceSummary: Array<{ name: string; qty: number; amount: number }>;
  vehicleSummary: Array<{ name: string; qty: number; amount: number }>;
  cashiers: Array<{ userName: string; fullName: string }>;
}

export async function fetchSettlementSummary(
  date?: string,
  userId?: string,
  fromDate?: string,
  toDate?: string
): Promise<SettlementSummaryData> {
  const params = new URLSearchParams();
  if (fromDate && toDate) {
    params.append('fromDate', fromDate);
    params.append('toDate', toDate);
  } else if (date) {
    params.append('date', date);
  }
  if (userId && userId !== 'ALL') params.append('userId', userId);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await apiFetch(`${getApiBaseUrl()}/api/settlement/summary${qs}`);
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.message || 'Failed to load settlement summary');
  return json.data;
}

export async function recordCashMovement(payload: {
  dayId: number | null;
  businessDate: string;
  movementType: 'CASH_IN' | 'CASH_OUT';
  amount: number;
  category: string;
  reason: string;
  referenceNo?: string;
  enteredBy: string;
}) {
  const res = await apiFetch(`${getApiBaseUrl()}/api/settlement/cash-movement`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.message || 'Failed to record cash movement');
  return json.data;
}

export async function fetchSettlementHistory() {
  const res = await apiFetch(`${getApiBaseUrl()}/api/settlement/history`);
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.message || 'Failed to load settlement history');
  return json.data as Array<{
    DayId: number;
    BusinessDate: string;
    DayStatus: string;
    OpeningFloat: number;
    StartedDate: string | null;
    StartedBy: string | null;
    ClosedDate: string | null;
    ClosedBy: string | null;
  }>;
}

export async function updateSettlementAmounts(payload: {
  dayId: number | null;
  openingAmount?: number;
  closingAmount?: number;
}) {
  const res = await apiFetch(`${getApiBaseUrl()}/api/settlement/update-amounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.message || 'Failed to update amounts');
  return json;
}

export async function submitSettlementDayEnd(payload: {
  dayId: number | null;
  actualCashCount: number;
  closingRemarks: string;
  closedBy: string;
}) {
  const res = await apiFetch(`${getApiBaseUrl()}/api/settlement/day-end`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.message || 'Failed to complete Day End');
  return json;
}

export async function printSettlementReport(summary: SettlementSummaryData) {
  const res = await apiFetch(`${getApiBaseUrl()}/api/settlement/print-report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ summary }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.message || 'Failed to print settlement report');
  return json;
}
