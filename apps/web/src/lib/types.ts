export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}
export interface Wedding {
  id: string;
  name: string;
  weddingDate: string;
  timezone: string;
  currency: string;
  totalBudgetMinor: number;
  role: 'owner' | 'editor' | 'viewer';
}
export interface WeddingOutlet {
  wedding: Wedding;
}

export interface EventRecord {
  id: string;
  weddingId: string;
  name: string;
  type: string;
  startsAt: string;
  endsAt: string | null;
  timezone: string;
  venue: string;
  address: string;
}
export interface GuestRecord {
  id: string;
  weddingId: string;
  name: string;
  phone: string;
  partySize: number;
  rsvpStatus: string;
  consentGivenAt: string | null;
  consentSource: string | null;
  eventRsvpStatus?: string;
}
export interface TaskRecord {
  id: string;
  weddingId: string;
  title: string;
  eventId: string | null;
  assignedTo: string | null;
  status: string;
  dueAt: string | null;
}
export interface VendorRecord {
  id: string;
  weddingId: string;
  name: string;
  category: string;
  phone: string | null;
  email: string | null;
  notes: string;
}
export interface MemberRecord {
  id: string;
  userId: string;
  displayName: string;
  email: string;
  role: 'owner' | 'editor' | 'viewer';
}
export interface FinanceSummary {
  currency: string;
  budgetMinor: number;
  categoryBudgetMinor: number;
  committedMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  byCategory: {
    category: string;
    budgetMinor: number;
    committedMinor: number;
    paidMinor: number;
  }[];
  overTime: { date: string; committedMinor: number; paidMinor: number }[];
}
export type Collection = 'events' | 'guests' | 'tasks' | 'vendors';
export type DomainRecord = EventRecord | GuestRecord | TaskRecord | VendorRecord;

export interface DashboardData {
  guests: {
    total: number;
    people: number;
    consented: number;
    byStatus: { status: string; guests: number; people: number }[];
  };
  tasks: { total: number; done: number; upcoming: TaskRecord[] };
  events: { total: number; upcoming: EventRecord[] };
  vendors: { total: number };
}

export interface ExpenseRecord {
  id: string;
  weddingId: string;
  eventId: string;
  vendorId: string | null;
  description: string;
  amountMinor: number;
  currency: string;
  category: string;
  incurredOn: string;
  paidMinor: number;
  outstandingMinor: number;
  status: 'unpaid' | 'partial' | 'paid';
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export interface PaymentRecord {
  id: string;
  expenseId: string;
  amountMinor: number;
  paidAt: string;
  reference: string;
}
export interface ReceiptRecord {
  id: string;
  filename: string;
  mediaType: string;
  sha256: string;
  size: number;
  createdAt: string;
}
export interface BudgetRecord {
  id: string;
  category: string;
  amountMinor: number;
}
