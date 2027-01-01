require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Supabase 連線
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

/* ═══════════════════════════════════
   LINE 推播通知
═══════════════════════════════════ */
const LINE_TOKEN = process.env.LINE_CHANNEL_TOKEN;
const ESTHER_LINE_ID = 'U5b0281c36ad0b3eca858b136aca3d195';

async function sendLineNotify(userId, message) {
  if (!LINE_TOKEN) return;
  try {
    await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${LINE_TOKEN}`
      },
      body: JSON.stringify({
        to: userId,
        messages: [{ type: 'text', text: message }]
      })
    });
  } catch(e) {
    console.error('LINE 通知發送失敗', e.message);
  }
}

/* ═══════════════════════════════════
   健康檢查
═══════════════════════════════════ */
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: '高尚空間設計 HR API' });
});

/* ═══════════════════════════════════
   LINE 通知 API（前端呼叫）
═══════════════════════════════════ */
app.post('/api/notify', async (req, res) => {
  const { message } = req.body;
  if (!message) return res.status(400).json({ error: '缺少訊息' });
  await sendLineNotify(ESTHER_LINE_ID, message);
  res.json({ success: true });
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

  // 通知 Esther
  const leaveMap = {annual:'特休',sick:'病假',menstrual:'生理假',personal:'事假',comp:'補休'};
  const leaveName = leaveMap[leave_type] || leave_type;
  const emp = await supabase.from('employees').select('name').eq('id', emp_id).single();
  const empName = emp.data?.name || emp_id;
  sendLineNotify(ESTHER_LINE_ID,
    `📋 請假申請通知\n\n員工：${empName}\n假別：${leaveName}\n日期：${start_date} ～ ${end_date}${reason ? '\n事由：' + reason : ''}\n\n請至系統審核 👉\nhttps://liff.line.me/2010371976-U8wLomXx`
  );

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

// 補件通知：只對「狀態為 need_info 且已寫入補件說明」的假單，推播給該員工本人。
// 訊息內容完全由資料庫的假單資料組成，不接受呼叫端自訂文字，避免被拿來亂發訊息。
const needInfoLastSent = new Map(); // 假單 id -> 上次推播時間，30 秒內不重複推播
app.post('/api/leaves/:id/notify-need-info', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: '假單編號錯誤' });

  const last = needInfoLastSent.get(id) || 0;
  if (Date.now() - last < 30 * 1000) {
    return res.status(429).json({ error: '請稍後再試' });
  }

  const { data: leave, error } = await supabase
    .from('leave_requests')
    .select('id, emp_id, leave_type, start_date, end_date, status, review_note')
    .eq('id', id)
    .single();
  if (error || !leave) return res.status(404).json({ error: '找不到假單' });
  if (leave.status !== 'need_info' || !leave.review_note) {
    return res.status(400).json({ error: '此假單不是待補件狀態' });
  }

  const { data: emp } = await supabase
    .from('employees')
    .select('name, line_id, status')
    .eq('id', leave.emp_id)
    .single();
  if (!emp || emp.status !== 'active' || !emp.line_id) {
    return res.status(400).json({ error: '員工未綁定 LINE 或已停用' });
  }

  const leaveMap = {annual:'特休',sick:'病假',menstrual:'生理假',personal:'事假',comp:'補休',checkup:'產檢假'};
  const leaveName = leaveMap[leave.leave_type] || leave.leave_type;
  const dateText = leave.start_date === leave.end_date
    ? leave.start_date
    : `${leave.start_date} ～ ${leave.end_date}`;

  needInfoLastSent.set(id, Date.now());
  await sendLineNotify(emp.line_id,
    `📝 請假補件通知\n\n你的${leaveName}（${dateText}）需要補件：\n${leave.review_note}\n\n請打開打卡系統的「請假」頁，在這張假單按「📎 補上證明照片」上傳（可多張），或直接傳給行政。\nhttps://liff.line.me/2010371976-U8wLomXx`
  );
  res.json({ success: true });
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

  // 通知 Esther
  sendLineNotify(ESTHER_LINE_ID,
    `💳 代墊款申請通知\n\n員工：${emp_name}\n案場：${case_name}\n分類：${cat_name}\n金額：NT$${amount?.toLocaleString()}\n說明：${description}${invoice ? '\n發票：' + invoice : ''}\n\n請至系統審核 👉\nhttps://liff.line.me/2010371976-U8wLomXx`
  );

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

/* ═══════════════════════════════════
   加班申請 API
═══════════════════════════════════ */

// 申請加班
app.post('/api/overtimes', async (req, res) => {
  const { emp_id, emp_name, date, site_name, start_time, end_time, hours, reason } = req.body;
  if (!emp_id || !date || !site_name || !hours) {
    return res.status(400).json({ error: '缺少必要資料' });
  }
  const { data, error } = await supabase
    .from('overtimes')
    .insert([{ emp_id, emp_name, date, site_name, start_time, end_time, hours, reason }])
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });

  // 通知 Esther
  sendLineNotify(ESTHER_LINE_ID,
    `⏰ 加班申請通知\n\n員工：${emp_name}\n日期：${date}\n案場：${site_name}\n時數：${hours} 小時${start_time ? '\n時間：' + start_time + '～' + end_time : ''}${reason ? '\n說明：' + reason : ''}\n\n請至系統審核 👉\nhttps://liff.line.me/2010371976-U8wLomXx`
  );

  res.json(data);
});

// 查詢加班申請（個人）
app.get('/api/overtimes/:empId', async (req, res) => {
  const { data, error } = await supabase
    .from('overtimes')
    .select('*')
    .eq('emp_id', req.params.empId)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 查詢所有加班（主管用）
app.get('/api/overtimes', async (req, res) => {
  const month = req.query.month;
  let query = supabase.from('overtimes').select('*').order('date', { ascending: false });
  if (month) query = query.gte('date', month + '-01').lte('date', month + '-31');
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 核准/拒絕加班
app.patch('/api/overtimes/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('overtimes')
    .update(req.body)
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

/* ═══════════════════════════════════
   工作日誌 API
═══════════════════════════════════ */
const WORKLOG_LIST_COLS =
  'id, emp_id, emp_name, date, went_site, site_names, progress, crews, issues, tomorrow, need_decision, photo_count, created_at, updated_at';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const cleanText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// 案場清單（all=1 時連停用的也回傳，管理畫面用）
app.get('/api/worklog-sites', async (req, res) => {
  let q = supabase.from('worklog_sites').select('*').order('sort_order').order('id');
  if (req.query.all !== '1') q = q.eq('active', true);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.post('/api/worklog-sites', async (req, res) => {
  const name = cleanText(req.body.name, 60);
  if (!name) return res.status(400).json({ error: '請填案場名稱' });
  const { data, error } = await supabase
    .from('worklog_sites')
    .insert([{ name, sort_order: 100 }])
    .select()
    .single();
  if (error) {
    const dup = /duplicate|unique/i.test(error.message);
    return res.status(dup ? 409 : 500).json({ error: dup ? '案場名稱已存在' : error.message });
  }
  res.json(data);
});

app.patch('/api/worklog-sites/:id', async (req, res) => {
  const upd = {};
  if (typeof req.body.active === 'boolean') upd.active = req.body.active;
  if (typeof req.body.name === 'string' && req.body.name.trim()) upd.name = cleanText(req.body.name, 60);
  if (!Object.keys(upd).length) return res.status(400).json({ error: '沒有要更新的內容' });
  const { data, error } = await supabase
    .from('worklog_sites')
    .update(upd)
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 送出／修改當日日誌（同一人同一天只有一筆，重送＝覆蓋）
app.post('/api/worklogs', async (req, res) => {
  const b = req.body || {};
  const date = b.date;
  const progress = cleanText(b.progress, 3000);
  if (!b.emp_id || !date || !DATE_RE.test(date)) return res.status(400).json({ error: '缺少必要資料' });
  if (!progress) return res.status(400).json({ error: '請填今日進度' });

  const { data: emp, error: empErr } = await supabase
    .from('employees')
    .select('id, name, status, worklog_photo_enabled')
    .eq('id', b.emp_id)
    .single();
  if (empErr || !emp) return res.status(400).json({ error: '找不到員工' });
  if (emp.status !== 'active') return res.status(403).json({ error: '此帳號已停用' });

  // 沒帶 photos 欄位＝不動原有照片（編輯文字時不會把照片洗掉）；帶了就整批取代
  let photos = null;
  if (Array.isArray(b.photos)) {
    if (b.photos.length && !emp.worklog_photo_enabled) return res.status(403).json({ error: '此帳號未開放上傳照片' });
    photos = b.photos
      .filter(p => typeof p === 'string' && p.startsWith('data:image/') && p.length < 600000)
      .slice(0, 3);
  }

  const siteNames = Array.isArray(b.site_names)
    ? b.site_names.map(x => cleanText(x, 60)).filter(Boolean).slice(0, 10)
    : [];

  const row = {
    emp_id: emp.id,
    emp_name: emp.name,
    date,
    went_site: !!b.went_site,
    site_names: siteNames,
    progress,
    crews: cleanText(b.crews, 500) || null,
    issues: cleanText(b.issues, 2000) || null,
    tomorrow: cleanText(b.tomorrow, 1000) || null,
    need_decision: !!b.need_decision,
    updated_at: new Date().toISOString()
  };
  if (photos) { row.photos = photos; row.photo_count = photos.length; }
  const { data, error } = await supabase
    .from('worklogs')
    .upsert([row], { onConflict: 'emp_id,date' })
    .select(WORKLOG_LIST_COLS)
    .single();
  if (error) return res.status(500).json({ error: error.message });

  if (row.need_decision) {
    sendLineNotify(ESTHER_LINE_ID,
      `📝 工作日誌：需要決定\n\n員工：${emp.name}\n日期：${date}${siteNames.length ? '\n案場：' + siteNames.join('、') : ''}\n進度：${progress.slice(0, 120)}${row.issues ? '\n待處理：' + row.issues.slice(0, 120) : ''}`
    );
  }
  res.json(data);
});

// 沒填日誌的人（某一天）：在職、已到職、當天沒有整天請假、沒有日誌
// 這條路由必須放在 /api/worklogs/:id 之前
app.get('/api/worklogs/missing', async (req, res) => {
  const date = req.query.date;
  if (!date || !DATE_RE.test(date)) return res.status(400).json({ error: '缺少日期' });
  const [emps, logs, leaves] = await Promise.all([
    supabase.from('employees').select('id, name, hire_date, status').eq('status', 'active'),
    supabase.from('worklogs').select('emp_id').eq('date', date),
    supabase.from('leave_requests').select('emp_id, day_part')
      .eq('status', 'approved').lte('start_date', date).gte('end_date', date)
  ]);
  const err = emps.error || logs.error || leaves.error;
  if (err) return res.status(500).json({ error: err.message });
  const done = new Set(logs.data.map(l => l.emp_id));
  const offFull = new Set(leaves.data.filter(l => !l.day_part || l.day_part === 'full').map(l => l.emp_id));
  const missing = emps.data
    .filter(e => (!e.hire_date || e.hire_date <= date) && !done.has(e.id) && !offFull.has(e.id))
    .map(e => ({ emp_id: e.id, name: e.name }));
  res.json(missing);
});

// 日誌照片（依需要才載入，清單不帶照片以免太慢）
app.get('/api/worklogs/:id/photos', async (req, res) => {
  const { data, error } = await supabase
    .from('worklogs')
    .select('photos')
    .eq('id', req.params.id)
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data.photos || []);
});

// 查詢日誌：?date=YYYY-MM-DD（全員）、?emp_id=B001&month=YYYY-MM、或單獨 ?month=
app.get('/api/worklogs', async (req, res) => {
  const { date, month, emp_id } = req.query;
  let q = supabase.from('worklogs').select(WORKLOG_LIST_COLS)
    .order('date', { ascending: false }).order('emp_name');
  if (date) {
    if (!DATE_RE.test(date)) return res.status(400).json({ error: '日期格式錯誤' });
    q = q.eq('date', date);
  } else if (month) {
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: '月份格式錯誤' });
    q = q.gte('date', month + '-01').lte('date', month + '-31');
  } else {
    q = q.limit(60);
  }
  if (emp_id) q = q.eq('emp_id', emp_id);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

/* ═══════════════════════════════════
   月出勤報表 API
═══════════════════════════════════ */

app.get('/api/report/monthly', async (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const start = month + '-01';
  const end = month + '-31';

  // 取得所有員工
  const { data: employees } = await supabase
    .from('employees')
    .select('*')
    .eq('status', 'active')
    .not('employee_type', 'eq', 'external');

  // 取得當月打卡
  const { data: checkins } = await supabase
    .from('checkins')
    .select('*')
    .gte('checked_at', start + 'T00:00:00')
    .lte('checked_at', end + 'T23:59:59');

  // 取得當月請假
  const { data: leaves } = await supabase
    .from('leave_requests')
    .select('*')
    .gte('start_date', start)
    .lte('end_date', end)
    .eq('status', 'approved');

  // 取得當月加班
  const { data: overtimes } = await supabase
    .from('overtimes')
    .select('*')
    .gte('date', start)
    .lte('date', end)
    .eq('status', 'approved');

  // 整理每個員工的報表
  const report = employees.map(emp => {
    const empCheckins = (checkins || []).filter(c => c.emp_id === emp.id);
    const empLeaves = (leaves || []).filter(l => l.emp_id === emp.id);
    const empOvertimes = (overtimes || []).filter(o => o.emp_id === emp.id);

    // 計算出勤天數
    const workDays = [...new Set(empCheckins.map(c => c.checked_at.slice(0, 10)))].length;

    // 計算遲到（從09:30算，每超出1分鐘記錄）
    const lateCheckins = empCheckins.filter(c => {
      if (c.type !== 'in') return false;
      const t = new Date(c.checked_at);
      const mins = t.getHours() * 60 + t.getMinutes();
      return mins > 9 * 60 + 30; // 超過09:30
    });
    const totalLateMins = lateCheckins.reduce((sum, c) => {
      const t = new Date(c.checked_at);
      const mins = t.getHours() * 60 + t.getMinutes();
      return sum + (mins - (9 * 60 + 30));
    }, 0);
    const bufferMins = 30;
    const overLateMins = Math.max(0, totalLateMins - bufferMins);
    const latePenalty = overLateMins * 3;

    // 請假統計
    const leaveStats = {};
    empLeaves.forEach(l => {
      leaveStats[l.leave_type] = (leaveStats[l.leave_type] || 0) + 1;
    });

    // 加班統計
    const totalOvertimeHours = empOvertimes.reduce((sum, o) => sum + (o.hours || 0), 0);
    const overtimeSites = [...new Set(empOvertimes.map(o => o.site_name))].join('、');

    return {
      id: emp.id,
      name: emp.name,
      role: emp.role,
      employee_type: emp.employee_type,
      work_days: workDays,
      late_count: lateCheckins.length,
      late_mins: totalLateMins,
      over_late_mins: overLateMins,
      late_penalty: latePenalty,
      annual_leave: leaveStats['annual'] || 0,
      sick_leave: leaveStats['sick'] || 0,
      personal_leave: leaveStats['personal'] || 0,
      menstrual_leave: leaveStats['menstrual'] || 0,
      comp_leave: leaveStats['comp'] || 0,
      overtime_hours: totalOvertimeHours,
      overtime_sites: overtimeSites,
    };
  });

  res.json({ month, report });
});

/* ═══════════════════════════════════
   CSV 匯出 API
═══════════════════════════════════ */

app.get('/api/report/csv', async (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);

  // 取得報表資料
  const reportRes = await fetch(`http://localhost:${process.env.PORT || 3000}/api/report/monthly?month=${month}`);
  const { report } = await reportRes.json();

  // 產生 CSV
  const headers = ['員工編號','姓名','職稱','類型','出勤天數','遲到次數','遲到分鐘','超出緩衝','遲到扣款','特休','病假','事假','生理假','補休','加班時數','加班案場'];
  const rows = report.map(r => [
    r.id, r.name, r.role, r.employee_type === 'intern' ? '實習' : '全職',
    r.work_days, r.late_count, r.late_mins, r.over_late_mins, r.late_penalty,
    r.annual_leave, r.sick_leave, r.personal_leave, r.menstrual_leave, r.comp_leave,
    r.overtime_hours, r.overtime_sites || '-'
  ]);

  const csv = '\uFEFF' + [headers, ...rows].map(r => r.join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="出勤報表_${month}.csv"`);
  res.send(csv);
});
