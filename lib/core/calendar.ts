import { ApiProblem } from '@/lib/api/v1/problem';
import type { Page } from '@/lib/api/v1/paging';
import type { Row } from '@/lib/api/v1/dto/common';
import {
  DEADLINE_COLUMNS, HEARING_COLUMNS, MEETING_COLUMNS, deadlineItem, hearingItem, meetingItem, type CalendarItemDto,
} from '@/lib/api/v1/dto/calendar';
import { addDays, manilaDayEnd, manilaDayStart } from '@/lib/dates';
import { fetchAllRows } from '@/lib/supabase-paginate';
import { requireScope, type CoreContext } from './context';

/** The widest window one call reads. */
export const CALENDAR_MAX_DAYS = 31;

export interface CalendarWindow {
  /** YYYY-MM-DD, Manila. */
  from: string;
  to: string;
}

/** Hearings, meetings and filing deadlines whose day falls in the window, in time order. */
export async function listCalendarItems(ctx: CoreContext, window: CalendarWindow): Promise<Page<CalendarItemDto>> {
  requireScope(ctx, 'calendar:read');
  if (window.to < window.from || addDays(window.from, CALENDAR_MAX_DAYS) < window.to) {
    throw new ApiProblem('validation_failed', {
      errors: [{ pointer: '/to', detail: `to is on or after from, and at most ${CALENDAR_MAX_DAYS} days later` }],
    });
  }
  const start = manilaDayStart(window.from);
  const end = manilaDayEnd(window.to);
  const [hearings, meetings, deadlines] = await Promise.all([
    fetchAllRows<Row>((from, to) => ctx.db.from('hearings').select(HEARING_COLUMNS)
      .gte('date', start).lte('date', end).order('notion_id').range(from, to)),
    fetchAllRows<Row>((from, to) => ctx.db.from('meetings').select(MEETING_COLUMNS)
      .gte('date_start', start).lte('date_start', end).order('notion_id').range(from, to)),
    fetchAllRows<Row>((from, to) => ctx.db.from('deliverables').select(DEADLINE_COLUMNS)
      .gte('external_due_date', window.from).lte('external_due_date', window.to).order('notion_id').range(from, to)),
  ]);
  const data = [...hearings.map(hearingItem), ...meetings.map(meetingItem), ...deadlines.map(deadlineItem)]
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
  return { data, next_cursor: null };
}
