import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type AccountCategory = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
export type JournalEntryStatus = 'DRAFT' | 'POSTED';
export type FinancialMovementType = 'EXPENSE' | 'REVENUE';

export interface Account {
  id: string;
  code: string;
  name: string;
  category: AccountCategory;
  description?: string | null;
  isActive: boolean;
}

export interface Journal {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isActive: boolean;
}

export interface JournalLine {
  id: string;
  account: Account;
  description?: string | null;
  debit: number;
  credit: number;
  position: number;
}

export interface JournalEntry {
  id: string;
  reference: string;
  description: string;
  entryDate: string;
  status: JournalEntryStatus;
  createdAt: string;
  postedAt?: string | null;
  journal: Journal;
  createdBy: { id: string; email: string };
  postedBy?: { id: string; email: string } | null;
  debitTotal: number;
  creditTotal: number;
  lines: JournalLine[];
}

export interface FinancialMovement {
  id: string;
  type: FinancialMovementType;
  reference: string;
  description: string;
  counterparty?: string | null;
  transactionDate: string;
  amount: number;
  journal: Journal;
  debitAccount: Account;
  creditAccount: Account;
  journalEntry: { id: string; status: JournalEntryStatus; postedAt?: string | null };
  createdBy: { id: string; email: string };
  createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class AccountingApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/accounting`;

  accounts(): Observable<Account[]> {
    return this.http.get<Account[]>(`${this.baseUrl}/accounts`);
  }

  createAccount(payload: {
    code: string;
    name: string;
    category: AccountCategory;
    description?: string;
  }): Observable<Account> {
    return this.http.post<Account>(`${this.baseUrl}/accounts`, payload);
  }

  updateAccount(
    id: string,
    payload: { name?: string; description?: string; isActive?: boolean },
  ): Observable<Account> {
    return this.http.patch<Account>(`${this.baseUrl}/accounts/${id}`, payload);
  }

  journals(): Observable<Journal[]> {
    return this.http.get<Journal[]>(`${this.baseUrl}/journals`);
  }

  createJournal(payload: {
    code: string;
    name: string;
    description?: string;
  }): Observable<Journal> {
    return this.http.post<Journal>(`${this.baseUrl}/journals`, payload);
  }

  updateJournal(
    id: string,
    payload: { name?: string; description?: string; isActive?: boolean },
  ): Observable<Journal> {
    return this.http.patch<Journal>(`${this.baseUrl}/journals/${id}`, payload);
  }

  entries(): Observable<JournalEntry[]> {
    return this.http.get<JournalEntry[]>(`${this.baseUrl}/entries`);
  }

  createEntry(payload: {
    journalId: string;
    reference: string;
    description: string;
    entryDate: string;
    lines: Array<{
      accountId: string;
      description?: string;
      debit?: number;
      credit?: number;
    }>;
  }): Observable<JournalEntry> {
    return this.http.post<JournalEntry>(`${this.baseUrl}/entries`, payload);
  }

  postEntry(id: string): Observable<JournalEntry> {
    return this.http.post<JournalEntry>(`${this.baseUrl}/entries/${id}/post`, {});
  }

  deleteDraftEntry(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/entries/${id}`);
  }

  movements(): Observable<FinancialMovement[]> {
    return this.http.get<FinancialMovement[]>(`${this.baseUrl}/movements`);
  }

  createMovement(payload: {
    type: FinancialMovementType;
    reference: string;
    description: string;
    counterparty?: string;
    transactionDate: string;
    amount: number;
    journalId: string;
    debitAccountId: string;
    creditAccountId: string;
  }): Observable<FinancialMovement> {
    return this.http.post<FinancialMovement>(`${this.baseUrl}/movements`, payload);
  }
}
