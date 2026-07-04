const express  = require('express');
const router   = express.Router();
const multer   = require('multer');
const path     = require('path');
const fs       = require('fs');
const { authenticate, requirePermission, denyReadOnly } = require('../middleware/auth.middleware');
const { query } = require('../config/database');
const { logAudit } = require('../middleware/audit.middleware');

// ── MULTER STORAGE CONFIG ──
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadPath = process.env.UPLOAD_PATH || './uploads';
    const dir = path.join(uploadPath, req.user?.id?.slice(0,8) || 'general');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext  = path.extname(file.originalname);
    const name = `${Date.now()}-${Math.random().toString(36).slice(2,8)}${ext}`;
    cb(null, name);
  },
});

const fileFilter = (req, file, cb) => {
  const allowed = ['.pdf','.jpg','.jpeg','.png','.docx','.xlsx','.csv'];
  const ext     = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) cb(null, true);
  else cb(new Error(`File type ${ext} not allowed.`), false);
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: (parseInt(process.env.UPLOAD_MAX_SIZE_MB)||10) * 1024 * 1024 },
});

router.use(authenticate);

// ── LIST DOCUMENTS ──
router.get('/', requirePermission('customers:read'), async (req, res, next) => {
  try {
    const { customer_id, loan_id, document_type, page=1, limit=50 } = req.query;
    const params=[]; const conds=[];
    if (customer_id)    { params.push(customer_id);    conds.push(`d.customer_id=$${params.length}`); }
    if (loan_id)        { params.push(loan_id);        conds.push(`d.loan_id=$${params.length}`); }
    if (document_type)  { params.push(document_type);  conds.push(`d.document_type=$${params.length}`); }
    const where=conds.length?'WHERE '+conds.join(' AND '):'';
    params.push(limit,(page-1)*limit);
    const data = await query(`
      SELECT d.*, c.full_name AS customer_name, s.full_name AS uploaded_by_name
      FROM documents d
        LEFT JOIN customers c ON d.customer_id=c.id
        LEFT JOIN staff s ON d.uploaded_by=s.id
      ${where} ORDER BY d.created_at DESC
      LIMIT $${params.length-1} OFFSET $${params.length}`, params);
    res.json({ success:true, data: data.rows });
  } catch(err){ next(err); }
});

// ── UPLOAD DOCUMENT ──
router.post('/', denyReadOnly, requirePermission('customers:write'),
  upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ success:false, message:'No file uploaded.' });
    const { customerId, loanId, documentType } = req.body;
    if (!documentType) return res.status(400).json({ success:false, message:'documentType is required.' });

    const filePath = req.file.path;
    const fileUrl  = `/uploads/${path.relative('./uploads', filePath).replace(/\\/g,'/')}`;

    const result = await query(
      `INSERT INTO documents (customer_id, loan_id, document_type, file_name, file_path, file_url,
         mime_type, file_size_kb, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [customerId||null, loanId||null, documentType,
       req.file.originalname, filePath, fileUrl,
       req.file.mimetype, Math.round(req.file.size/1024),
       req.user.id]
    );

    await logAudit({ userId:req.user.id, email:req.user.email, role:req.user.role,
      action:'UPLOAD_DOCUMENT', module:'documents', recordId:result.rows[0].id,
      description:`Document uploaded: ${req.file.originalname} (${documentType})`, ip:req.ip });

    res.status(201).json({ success:true, message:'Document uploaded.', data: result.rows[0] });
  } catch(err){ next(err); }
});

// ── VERIFY DOCUMENT ──
router.patch('/:id/verify', denyReadOnly, requirePermission('customers:write'), async (req, res, next) => {
  try {
    const { verified } = req.body;
    await query(
      `UPDATE documents SET is_verified=$1, verified_by=$2, verified_at=CASE WHEN $1 THEN NOW() ELSE NULL END WHERE id=$3`,
      [verified!==false, req.user.id, req.params.id]
    );
    res.json({ success:true, message:`Document ${verified!==false?'verified':'unverified'}.` });
  } catch(err){ next(err); }
});

// ── DELETE DOCUMENT ──
router.delete('/:id', denyReadOnly, requirePermission('customers:write'), async (req, res, next) => {
  try {
    const doc = await query('SELECT * FROM documents WHERE id=$1', [req.params.id]);
    if (!doc.rows[0]) return res.status(404).json({ success:false, message:'Document not found.' });
    // Delete file from disk
    if (doc.rows[0].file_path && fs.existsSync(doc.rows[0].file_path)) {
      fs.unlinkSync(doc.rows[0].file_path);
    }
    await query('DELETE FROM documents WHERE id=$1', [req.params.id]);
    res.json({ success:true, message:'Document deleted.' });
  } catch(err){ next(err); }
});

// ── STORAGE STATS ──
router.get('/stats', requirePermission('customers:read'), async (req, res, next) => {
  try {
    const stats = await query(`SELECT COUNT(*) AS total,
      COALESCE(SUM(file_size_kb)/1024,0) AS total_size_mb,
      COUNT(*) FILTER (WHERE is_verified=true) AS verified,
      COUNT(*) FILTER (WHERE is_verified=false) AS unverified
      FROM documents`);
    res.json({ success:true, data: stats.rows[0] });
  } catch(err){ next(err); }
});

module.exports = router;
