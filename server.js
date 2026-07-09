require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(cors());
app.use(express.json());

// Supabase 連線
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

/* ═══════════════════════════════════
   健康檢查
═══════════════════════════════════ */
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: '高尚空間設計 HR API' });
});

/* ═══════════════════════════════════
   員工 API
═══════════════════════════════════ */

// 取得所有員工
app.get('/api/employees', async (req, res) => {
  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .order('created_at');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 用 LINE ID 查詢員工
app.get('/api/employees/line/:lineId', async (req, res) => {
  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .eq('line_id', req.params.lineId)
    .single();
  if (error) return res.status(404).json({ error: '員工不存在' });
  res.json(data);
});

// 新增員工
app.post('/api/employees', async (req, res) => {
  const { id, name, role, hire_date, avatar, base_salary, line_id, system_role } = req.body;
  if (!name) return res.status(400).json({ error: '請填寫員工姓名' });
  const { data, error } = await supabase
    .from('employees')
    .insert([{ id: id || 'E' + Date.now(), name, role, hire_date, avatar: avatar || name.charAt(0), base_salary: base_salary || 0, line_id, system_role: system_role || 'staff', status: 'active' }])
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 更新員工（含薪資、LINE ID、狀態）
app.patch('/api/employees/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('employees')
    .update(req.body)
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 停用員工
app.patch('/api/employees/:id/disable', async (req, res) => {
  const { data, error } = await supabase
    .from('employees')
    .update({ status: 'inactive' })
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

/* ═══════════════════════════════════
   打卡 API
═══════════════════════════════════ */

// 上班/下班打卡
app.post('/api/checkins', async (req, res) => {
  const { emp_id, type, lat, lng, office_id, shift_key } = req.body;
  if (!emp_id || !type) return res.status(400).json({ error: '缺少必要資料' });

  // 防重複打卡（5分鐘內）
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { data: recent } = await supabase
    .from('checkins')
    .select('id')
    .eq('emp_id', emp_id)
    .eq('type', type)
    .gte('checked_at', fiveMinAgo);
  if (recent && recent.length > 0) {
    return res.status(429).json({ error: '5分鐘內已打過卡' });
  }

  const { data, error } = await supabase
    .from('checkins')
    .insert([{ emp_id, type, lat, lng, office_id, shift_key }])
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 查詢今日打卡
app.get('/api/checkins/today/:empId', async (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  const { data, error } = await supabase
    .from('checkins')
    .select('*')
    .eq('emp_id', req.params.empId)
    .gte('checked_at', today + 'T00:00:00')
    .lte('checked_at', today + 'T23:59:59')
    .order('checked_at');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 查詢月出勤紀錄
app.get('/api/checkins/month/:empId', async (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const { data, error } = await supabase
    .from('checkins')
    .select('*')
    .eq('emp_id', req.params.empId)
    .gte('checked_at', month + '-01T00:00:00')
    .lte('checked_at', month + '-31T23:59:59')
    .order('checked_at');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

/* ═══════════════════════════════════
   請假 API
═══════════════════════════════════ */

// 申請請假
app.post('/api/leaves', async (req, res) => {
  const { emp_id, leave_type, start_date, end_date, reason, require_proof } = req.body;
  if (!emp_id || !leave_type || !start_date || !end_date) {
    return res.status(400).json({ error: '缺少必要資料' });
  }
  const { data, error } = await supabase
    .from('leave_requests')
    .insert([{ emp_id, leave_type, start_date, end_date, reason, require_proof: require_proof || false }])
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 查詢請假紀錄
app.get('/api/leaves/:empId', async (req, res) => {
  const { data, error } = await supabase
    .from('leave_requests')
    .select('*')
    .eq('emp_id', req.params.empId)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 查詢所有請假（主管用）
app.get('/api/leaves', async (req, res) => {
  const { data, error } = await supabase
    .from('leave_requests')
    .select('*, employees(name, role)')
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 核准/拒絕假單
app.patch('/api/leaves/:id', async (req, res) => {
  const { status } = req.body;
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: '無效狀態' });
  }
  const { data, error } = await supabase
    .from('leave_requests')
    .update({ status })
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 刪除假單（行政/老闆）
app.delete('/api/leaves/:id', async (req, res) => {
  const { error } = await supabase
    .from('leave_requests')
    .delete()
    .eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
});

/* ═══════════════════════════════════
   代墊款 API
═══════════════════════════════════ */

// 申請代墊款
app.post('/api/expenses', async (req, res) => {
  const { emp_id, emp_name, date, case_id, case_name, cat, cat_name, description, invoice, amount, photo_url } = req.body;
  if (!emp_id || !amount || !description) {
    return res.status(400).json({ error: '缺少必要資料' });
  }
  const { data, error } = await supabase
    .from('expenses')
    .insert([{ emp_id, emp_name, date, case_id, case_name, cat, cat_name, description, invoice, amount, photo_url }])
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 查詢代墊款（個人）
app.get('/api/expenses/:empId', async (req, res) => {
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .eq('emp_id', req.params.empId)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 查詢所有代墊款（行政/會計/老闆）
app.get('/api/expenses', async (req, res) => {
  const month = req.query.month;
  let query = supabase.from('expenses').select('*').order('created_at', { ascending: false });
  if (month) {
    query = query.gte('date', month + '-01').lte('date', month + '-31');
  }
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 更新代墊款狀態
app.patch('/api/expenses/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('expenses')
    .update(req.body)
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

/* ═══════════════════════════════════
   補卡 API
═══════════════════════════════════ */

// 申請補卡
app.post('/api/makeups', async (req, res) => {
  const { emp_id, date, type, time, shift_key, reason } = req.body;
  if (!emp_id || !date || !type || !time || !reason) {
    return res.status(400).json({ error: '缺少必要資料' });
  }
  const { data, error } = await supabase
    .from('makeup_requests')
    .insert([{ emp_id, date, type, time, shift_key, reason }])
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 查詢所有補卡申請（行政/老闆）
app.get('/api/makeups', async (req, res) => {
  const { data, error } = await supabase
    .from('makeup_requests')
    .select('*, employees(name, role)')
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 核准/拒絕補卡
app.patch('/api/makeups/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('makeup_requests')
    .update(req.body)
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

/* ═══════════════════════════════════
   啟動伺服器
═══════════════════════════════════ */
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 高尚空間設計 HR API 啟動於 port ${PORT}`);
});
