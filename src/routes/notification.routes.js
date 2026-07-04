const express = require('express');
const router  = express.Router();
const { authenticate } = require('../middleware/auth.middleware');
const { query } = require('../config/database');

router.use(authenticate);

router.get('/', async (req, res, next) => {
  try {
    const { unread_only, page=1, limit=20 } = req.query;
    const params = [req.user.id];
    let where = 'WHERE n.staff_id=$1';
    if (unread_only === 'true') where += ' AND n.is_read=false';
    params.push(limit, (page-1)*limit);
    const data = await query(
      `SELECT * FROM notifications ${where} ORDER BY created_at DESC LIMIT $2 OFFSET $3`, params);
    const unread = await query(
      'SELECT COUNT(*) FROM notifications WHERE staff_id=$1 AND is_read=false', [req.user.id]);
    res.json({ success:true, data: data.rows, unreadCount: +unread.rows[0].count });
  } catch(err){ next(err); }
});

router.patch('/:id/read', async (req, res, next) => {
  try {
    await query('UPDATE notifications SET is_read=true, read_at=NOW() WHERE id=$1 AND staff_id=$2',
      [req.params.id, req.user.id]);
    res.json({ success:true, message:'Notification marked as read.' });
  } catch(err){ next(err); }
});

router.patch('/read-all', async (req, res, next) => {
  try {
    await query('UPDATE notifications SET is_read=true, read_at=NOW() WHERE staff_id=$1 AND is_read=false',
      [req.user.id]);
    res.json({ success:true, message:'All notifications marked as read.' });
  } catch(err){ next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const { staffId, type, title, body, actionUrl } = req.body;
    if (!staffId || !title) return res.status(400).json({ success:false, message:'staffId and title required.' });
    const result = await query(
      `INSERT INTO notifications (staff_id, type, title, body, action_url) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [staffId, type||'info', title, body||null, actionUrl||null]);
    res.status(201).json({ success:true, data: result.rows[0] });
  } catch(err){ next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await query('DELETE FROM notifications WHERE id=$1 AND staff_id=$2', [req.params.id, req.user.id]);
    res.json({ success:true, message:'Notification deleted.' });
  } catch(err){ next(err); }
});

module.exports = router;
