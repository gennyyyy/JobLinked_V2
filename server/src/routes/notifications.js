import { Router } from 'express';
import { pool } from '../db.js';
import { auth } from '../auth.js';
import { ah, err, isNumericId, pageParams } from '../util.js';
import { likeFilter } from './admin-shared.js';

const router = Router();

// BH-18: one page of rows plus the truthful counts the badge and tabs need.
// `unread`/`all` are unfiltered aggregates — they must not shrink with the
// current search or tab, or the badge would lie again.
router.get('/notifications/mine', auth, ah(async (req, res) => {
  const paging = pageParams(res, req.query, 50, 200);
  if (!paging) return;
  const { page, pageSize } = paging;
  if (req.query.search !== undefined && typeof req.query.search !== 'string') {
    return err(res, 400, 'BAD_REQUEST', 'search must be a string');
  }
  const unreadOnly = req.query.unreadOnly === 'true' || req.query.unreadOnly === '1';
  const search = (req.query.search || '').trim();

  const vals = [req.user.id];
  const where = ['user_id = $1'];
  if (unreadOnly) where.push('is_read = false');
  if (search) {
    vals.push(likeFilter(search));
    where.push(`(title ilike $${vals.length} or message ilike $${vals.length})`);
  }
  const clause = `where ${where.join(' and ')}`;
  const offset = (page - 1) * pageSize;

  const [pageQuery, totalQuery, totalsQuery] = await Promise.all([
    pool.query(
      `select * from notifications ${clause} order by created_at desc limit $${vals.length + 1} offset $${vals.length + 2}`,
      [...vals, pageSize, offset]),
    pool.query(`select count(*)::int as total from notifications ${clause}`, vals),
    pool.query(
      'select count(*)::int as all, count(*) filter (where not is_read)::int as unread from notifications where user_id = $1',
      [req.user.id]),
  ]);

  res.json({
    data: pageQuery.rows,
    total: Number(totalQuery.rows[0]?.total) || 0,
    unread: Number(totalsQuery.rows[0]?.unread) || 0,
    all: Number(totalsQuery.rows[0]?.all) || 0,
    page,
    pageSize,
  });
}));

router.post('/notifications/:id/read', auth, ah(async (req, res) => {
  if (!isNumericId(req.params.id)) return err(res, 400, 'BAD_REQUEST', 'Invalid notification id');
  // Addendum C: match DELETE — another user's id answers 404, not a
  // non-informative 200 (the update is scoped, but the response must not
  // imply the caller's row was touched).
  const { rows } = await pool.query(
    'update notifications set is_read = true where id = $1 and user_id = $2 returning id',
    [req.params.id, req.user.id]);
  if (!rows[0]) return err(res, 404, 'NOT_FOUND', 'Notification not found');
  res.json({ read: true });
}));

router.post('/notifications/read-all', auth, ah(async (req, res) => {
  await pool.query('update notifications set is_read = true where user_id = $1 and is_read = false', [req.user.id]);
  res.json({ read: true });
}));

router.delete('/notifications/:id', auth, ah(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return err(res, 400, 'BAD_REQUEST', 'Invalid notification id');
  const { rowCount } = await pool.query('delete from notifications where id = $1 and user_id = $2', [req.params.id, req.user.id]);
  if (!rowCount) return err(res, 404, 'NOT_FOUND', 'Notification not found');
  res.json({ deleted: true });
}));

export default router;
