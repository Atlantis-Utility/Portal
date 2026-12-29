// This file contains only type definitions.
// All runtime data lives in Firestore — use lib/db/employees.ts to read/write.

export type EmployeeStatus = 'active' | 'on-leave' | 'remote';

export type AccessRole = "Administrator" | "Manager" | "Analyst" | "Contributor" | "Viewer";

export interface Employee {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  accessRole?: AccessRole;
  status: EmployeeStatus;
  startDate: string;
  location: string;
  access?: string[];
  /**
   * Which dashboard panels they see (lib/dashboard-widgets.ts). Absent
   * means the default: their own day, and nothing about the business.
   */
  dashboard?: string[];
  /**
   * Grants that sit inside a page they already hold - today only whether
   * the Customers page shows them money (lib/page-options.ts). Absent
   * means none of them.
   */
  pageOptions?: string[];
  /** How much of Messages they see (lib/messages/scope.ts). Absent = everything. */
  messagesScope?: { mode: "all" | "numbers" | "internal"; numbers: string[] };
  /** What the AI assistant may do for them (lib/ai/abilities.ts). Absent = everything. */
  aiAccess?: string[];
  salary: number;
  department?: string;
  manager?: string;
  skills?: string[];
  /** Optional, set by the person or an administrator; picks the default avatar's set. Never guessed. */
  gender?: "woman" | "man" | "unspecified";
  /** Their chosen avatar (lib/avatars.ts); absent = the default for their gender. */
  avatar?: string;
}

export interface MonthlyData {
  month: string;
  revenue: number;
  expenses: number;
  headcount: number;
}

export interface ActivityItem {
  id: string;
  type: 'hire' | 'promotion' | 'leave' | 'return' | 'review';
  employee: string;
  description: string;
  date: string;
  avatar: string;
}

// Kept for legacy imports — real data is in Firestore
export const employees: Employee[] = [];
export const monthlyData: MonthlyData[] = [];
export const recentActivity: ActivityItem[] = [];
export const dashboardStats = {
  totalEmployees: 0,
  activeEmployees: 0,
  openPositions: 0,
  avgTenure: '-',
  monthlyRevenue: '-',
  revenueGrowth: '-',
  activeProjects: 0,
  completedThisMonth: 0,
};
