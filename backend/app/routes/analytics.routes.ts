// /api/v1/analytics: dashboard numbers and CSV exports. Contract: contracts/API.md "Analytics". Owner and admin only.
import { Router } from 'express';
import { z } from 'zod';
import { writeCsv } from '../lib/csv.js';
import { id, isoDate } from '../lib/schemas.js';
import { ADMIN_ROLES } from '../lib/session.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as analytics from '../services/analytics.service.js';

const adminOnly = requireRole(...ADMIN_ROLES);

// from / to are YYYY-MM-DD in the clinic's timezone; the service applies the defaults and the 366-day limit.
// The ids are the doctor's user id and the department id; another clinic's id simply matches nothing.
const RangeQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  doctorId: id.optional(),
  departmentId: id.optional(),
});
const ExportQuery = RangeQuery.extend({
  report: z.enum(analytics.CSV_REPORTS, { message: 'Choose revenue, doctor-load, diagnoses or outstanding' }),
});

export function analyticsRouter() {
  const r = Router();
  const q = (req: Parameters<typeof validated>[0]) => validated<typeof RangeQuery>(req, 'query');
  const guard = [requireAuth, adminOnly, validate({ query: RangeQuery })] as const;

  r.get('/analytics/kpis', ...guard, async (req, res) => res.json(await analytics.getKpis(authOf(req), q(req))));
  r.get('/analytics/revenue-trend', ...guard, async (req, res) => res.json(await analytics.getRevenueTrend(authOf(req), q(req))));
  r.get('/analytics/doctor-load', ...guard, async (req, res) => res.json(await analytics.getDoctorLoad(authOf(req), q(req))));
  r.get('/analytics/no-show-heatmap', ...guard, async (req, res) => res.json(await analytics.getHeatmap(authOf(req), q(req))));
  r.get('/analytics/top-diagnoses', ...guard, async (req, res) => res.json(await analytics.getTopDiagnoses(authOf(req), q(req))));
  r.get('/analytics/bed-occupancy', ...guard, async (req, res) => res.json(await analytics.getBedOccupancy(authOf(req), q(req))));
  r.get('/analytics/outstanding', ...guard, async (req, res) => res.json(await analytics.getOutstanding(authOf(req), q(req))));

  r.get('/analytics/export.csv', requireAuth, adminOnly, validate({ query: ExportQuery }), async (req, res) => {
    const { report, ...filters } = validated<typeof ExportQuery>(req, 'query');
    // All reading and validation is done before the first byte is sent, so an error is still a normal JSON 4xx.
    const table = await analytics.getCsvTable(authOf(req), report, filters);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${table.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    await writeCsv(res, table.header, table.rows);
  });

  return r;
}
