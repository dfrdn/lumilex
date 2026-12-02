import { z } from 'zod';
import { day, num, optStr, str, timestamp, type Row } from './common';

export const INVOICE_COLUMNS =
  'id, invoice_number, invoice_kind, client_id, client_name, matter_id, matter_name, billing_month, status, currency, '
  + 'total_hours, total_amount, total_expenses, sent_date, due_date, paid_date, paid_amount, created_at, updated_at';
export const PAYMENT_COLUMNS = 'id, invoice_id, amount, payment_date, payment_method, created_at';

export const paymentSchema = z.object({
  object: z.literal('payment'),
  id: z.number().int(),
  amount: z.number(),
  paid_on: day.nullable(),
  method: z.string().nullable(),
  created_at: timestamp.nullable(),
});

export const invoiceSchema = z.object({
  object: z.literal('invoice'),
  id: z.number().int(),
  number: z.string().nullable(),
  kind: z.string().nullable(),
  client_id: z.string().nullable(),
  client_name: z.string().nullable(),
  matter_id: z.string().nullable(),
  matter_name: z.string().nullable(),
  billing_month: z.string().nullable(),
  status: z.string().nullable(),
  currency: z.string().nullable(),
  total_hours: z.number().nullable(),
  total_amount: z.number().nullable(),
  total_expenses: z.number().nullable(),
  sent_on: day.nullable(),
  due_on: day.nullable(),
  paid_on: day.nullable(),
  paid_amount: z.number().nullable(),
  payments: z.array(paymentSchema).optional(),
  created_at: timestamp.nullable(),
  updated_at: timestamp.nullable(),
});
export type InvoiceDto = z.infer<typeof invoiceSchema>;

export function toPayment(r: Row): z.infer<typeof paymentSchema> {
  return {
    object: 'payment',
    id: num(r, 'id') ?? 0,
    amount: num(r, 'amount') ?? 0,
    paid_on: optStr(r, 'payment_date'),
    method: optStr(r, 'payment_method'),
    created_at: optStr(r, 'created_at'),
  };
}

export function toInvoice(r: Row, payments?: Row[]): InvoiceDto {
  return {
    object: 'invoice',
    id: num(r, 'id') ?? 0,
    number: optStr(r, 'invoice_number'),
    kind: optStr(r, 'invoice_kind'),
    client_id: optStr(r, 'client_id'),
    client_name: optStr(r, 'client_name'),
    matter_id: optStr(r, 'matter_id'),
    matter_name: optStr(r, 'matter_name'),
    billing_month: optStr(r, 'billing_month'),
    status: optStr(r, 'status'),
    currency: optStr(r, 'currency'),
    total_hours: num(r, 'total_hours'),
    total_amount: num(r, 'total_amount'),
    total_expenses: num(r, 'total_expenses'),
    sent_on: optStr(r, 'sent_date'),
    due_on: optStr(r, 'due_date'),
    paid_on: optStr(r, 'paid_date'),
    paid_amount: num(r, 'paid_amount'),
    ...(payments ? { payments: payments.map(toPayment) } : {}),
    created_at: optStr(r, 'created_at'),
    updated_at: optStr(r, 'updated_at') ?? str(r, 'created_at'),
  };
}
