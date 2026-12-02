'use client';

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { UsageBucket } from '@/lib/api/keys';

const axisTick = { fontSize: 11, fill: '#a8a29e' };

const hourLabel = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric' });

/** Calls and failed calls per hour over the last week, across the app's keys. */
export default function ApiUsageChart({ buckets }: { buckets: UsageBucket[] }) {
  const data = buckets.map((b) => ({ hour: hourLabel(b.hour), ok: b.calls - b.errors, errors: b.errors }));
  return (
    <div className="h-48">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 5, right: 5, bottom: 5, left: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" vertical={false} />
          <XAxis dataKey="hour" tick={axisTick} tickLine={false} axisLine={{ stroke: '#e7e5e4' }} minTickGap={24} />
          <YAxis tick={axisTick} tickLine={false} axisLine={false} allowDecimals={false} width={40} />
          <Tooltip cursor={{ fill: '#f5f5f4', opacity: 0.5 }} contentStyle={{ fontSize: 12 }} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Bar name="Answered" dataKey="ok" stackId="calls" fill="#34d399" isAnimationActive={false} />
          <Bar name="Refused or failed" dataKey="errors" stackId="calls" fill="#fb7185" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
