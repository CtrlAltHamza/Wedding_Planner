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
