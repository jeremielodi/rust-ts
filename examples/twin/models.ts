// The types shared by the two versions of stats: stats.rs reads them as crate::models::Order.

export interface Order {
  id: int;
  customer: string;
  total: double;
}
