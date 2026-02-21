import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { serveStatic } from 'hono/cloudflare-workers'
import { setCookie, getCookie, deleteCookie } from 'hono/cookie'
import { html } from 'hono/html'

type Bindings = {
  DB: D1Database
  JWT_SECRET: string
}

const app = new Hono<{ Bindings: Bindings }>()

app.use('/api/*', cors())

// ─── Utilitários ────────────────────────────────────────────────────────────

async function hashPassword(password: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(password + 'salt_gastos_2024')
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

async function createToken(userId: number, email: string): Promise<string> {
  const payload = { userId, email, exp: Math.floor(Date.now() / 1000) + 86400 * 7 }
  const encoded = btoa(JSON.stringify(payload))
  return encoded
}

async function verifyToken(token: string): Promise<{ userId: number; email: string } | null> {
  try {
    const payload = JSON.parse(atob(token))
    if (payload.exp < Math.floor(Date.now() / 1000)) return null
    return { userId: payload.userId, email: payload.email }
  } catch {
    return null
  }
}

// ─── Middleware de Auth ──────────────────────────────────────────────────────

async function authMiddleware(c: any, next: any) {
  const token = getCookie(c, 'auth_token')
  if (!token) {
    return c.redirect('/login')
  }
  const user = await verifyToken(token)
  if (!user) {
    deleteCookie(c, 'auth_token')
    return c.redirect('/login')
  }
  c.set('userId', user.userId)
  c.set('userEmail', user.email)
  await next()
}

// ─── Static Files ────────────────────────────────────────────────────────────

app.use('/static/*', serveStatic({ root: './public' }))

// ─── Páginas HTML ────────────────────────────────────────────────────────────

const baseStyles = `
  :root {
    --bg: #f8fafc;
    --bg-card: #ffffff;
    --bg-input: #f1f5f9;
    --text: #0f172a;
    --text-muted: #64748b;
    --border: #e2e8f0;
    --primary: #6366f1;
    --primary-hover: #4f46e5;
    --danger: #ef4444;
    --success: #10b981;
    --warning: #f59e0b;
    --shadow: 0 1px 3px rgba(0,0,0,.08), 0 1px 2px rgba(0,0,0,.06);
    --shadow-lg: 0 10px 15px -3px rgba(0,0,0,.1), 0 4px 6px -2px rgba(0,0,0,.05);
    --radius: 12px;
    --transition: all 0.2s ease;
  }
  [data-theme="dark"] {
    --bg: #0f172a;
    --bg-card: #1e293b;
    --bg-input: #334155;
    --text: #f1f5f9;
    --text-muted: #94a3b8;
    --border: #334155;
    --shadow: 0 1px 3px rgba(0,0,0,.3), 0 1px 2px rgba(0,0,0,.2);
    --shadow-lg: 0 10px 15px -3px rgba(0,0,0,.4), 0 4px 6px -2px rgba(0,0,0,.2);
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
    background: var(--bg);
    color: var(--text);
    transition: var(--transition);
    min-height: 100vh;
  }
  a { color: var(--primary); text-decoration: none; }
  a:hover { text-decoration: underline; }
  button, .btn {
    cursor: pointer;
    border: none;
    border-radius: 8px;
    font-size: 14px;
    font-weight: 600;
    transition: var(--transition);
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .btn-primary {
    background: var(--primary);
    color: white;
    padding: 10px 20px;
  }
  .btn-primary:hover { background: var(--primary-hover); transform: translateY(-1px); box-shadow: var(--shadow-lg); }
  .btn-danger {
    background: var(--danger);
    color: white;
    padding: 6px 12px;
    font-size: 12px;
  }
  .btn-danger:hover { opacity: 0.85; }
  .btn-ghost {
    background: transparent;
    color: var(--text-muted);
    padding: 8px 12px;
    border: 1px solid var(--border);
  }
  .btn-ghost:hover { background: var(--bg-input); color: var(--text); }
  .card {
    background: var(--bg-card);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    border: 1px solid var(--border);
  }
  .input {
    width: 100%;
    padding: 10px 14px;
    border-radius: 8px;
    border: 1.5px solid var(--border);
    background: var(--bg-input);
    color: var(--text);
    font-size: 14px;
    transition: var(--transition);
    outline: none;
  }
  .input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(99,102,241,.15); }
  label { font-size: 13px; font-weight: 600; color: var(--text-muted); margin-bottom: 4px; display: block; }
  .badge {
    display: inline-flex;
    align-items: center;
    padding: 3px 10px;
    border-radius: 20px;
    font-size: 12px;
    font-weight: 600;
  }
`

const themeScript = `
  (function() {
    const saved = localStorage.getItem('theme') || 'light';
    document.documentElement.setAttribute('data-theme', saved);
  })();
`

function renderPage(title: string, body: string, scripts = '') {
  return html`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${title} – GastosMes</title>
  <link rel="preconnect" href="https://fonts.googleapis.com"/>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet"/>
  <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet"/>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js"></script>
  <style>
    ${baseStyles}
  </style>
  <script>${themeScript}</script>
</head>
<body>
  ${body}
  <script>${scripts}</script>
</body>
</html>`
}

// ─── Login Page ──────────────────────────────────────────────────────────────

app.get('/login', (c) => {
  const err = c.req.query('error')
  return c.html(renderPage('Entrar', `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;">
      <div class="card" style="width:100%;max-width:420px;padding:40px;">
        <div style="text-align:center;margin-bottom:32px;">
          <div style="width:56px;height:56px;background:var(--primary);border-radius:14px;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
            <i class="fas fa-wallet" style="color:white;font-size:24px;"></i>
          </div>
          <h1 style="font-size:24px;font-weight:700;margin-bottom:4px;">GastosMes</h1>
          <p style="color:var(--text-muted);font-size:14px;">Gerencie seus gastos mensais</p>
        </div>
        ${err ? `<div style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:12px;border-radius:8px;margin-bottom:20px;font-size:14px;"><i class="fas fa-exclamation-circle"></i> ${err === 'invalid' ? 'E-mail ou senha inválidos.' : 'Erro ao fazer login.'}</div>` : ''}
        <form method="POST" action="/api/auth/login">
          <div style="margin-bottom:16px;">
            <label>E-mail</label>
            <input class="input" type="email" name="email" placeholder="seu@email.com" required/>
          </div>
          <div style="margin-bottom:24px;">
            <label>Senha</label>
            <input class="input" type="password" name="password" placeholder="••••••••" required/>
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;">
            <i class="fas fa-sign-in-alt"></i> Entrar
          </button>
        </form>
        <p style="text-align:center;margin-top:20px;font-size:14px;color:var(--text-muted);">
          Não tem conta? <a href="/register">Criar conta</a>
        </p>
      </div>
    </div>
  `))
})

// ─── Register Page ───────────────────────────────────────────────────────────

app.get('/register', (c) => {
  const err = c.req.query('error')
  return c.html(renderPage('Criar Conta', `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;">
      <div class="card" style="width:100%;max-width:420px;padding:40px;">
        <div style="text-align:center;margin-bottom:32px;">
          <div style="width:56px;height:56px;background:var(--primary);border-radius:14px;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
            <i class="fas fa-wallet" style="color:white;font-size:24px;"></i>
          </div>
          <h1 style="font-size:24px;font-weight:700;margin-bottom:4px;">GastosMes</h1>
          <p style="color:var(--text-muted);font-size:14px;">Crie sua conta gratuita</p>
        </div>
        ${err ? `<div style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:12px;border-radius:8px;margin-bottom:20px;font-size:14px;"><i class="fas fa-exclamation-circle"></i> ${err === 'exists' ? 'Este e-mail já está em uso.' : 'Erro ao criar conta.'}</div>` : ''}
        <form method="POST" action="/api/auth/register">
          <div style="margin-bottom:16px;">
            <label>Nome</label>
            <input class="input" type="text" name="name" placeholder="Seu nome" required/>
          </div>
          <div style="margin-bottom:16px;">
            <label>E-mail</label>
            <input class="input" type="email" name="email" placeholder="seu@email.com" required/>
          </div>
          <div style="margin-bottom:24px;">
            <label>Senha</label>
            <input class="input" type="password" name="password" placeholder="Mínimo 6 caracteres" minlength="6" required/>
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;">
            <i class="fas fa-user-plus"></i> Criar Conta
          </button>
        </form>
        <p style="text-align:center;margin-top:20px;font-size:14px;color:var(--text-muted);">
          Já tem conta? <a href="/login">Entrar</a>
        </p>
      </div>
    </div>
  `))
})

// ─── Auth API ────────────────────────────────────────────────────────────────

app.post('/api/auth/register', async (c) => {
  const body = await c.req.parseBody()
  const name = String(body.name || '').trim()
  const email = String(body.email || '').trim().toLowerCase()
  const password = String(body.password || '')
  if (!name || !email || password.length < 6) return c.redirect('/register?error=invalid')
  try {
    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()
    if (existing) return c.redirect('/register?error=exists')
    const hash = await hashPassword(password)
    const result = await c.env.DB.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)').bind(name, email, hash).run()
    const userId = result.meta.last_row_id as number
    // Criar categorias padrão
    const defaultCategories = [
      ['Moradia', '#6366f1', 'fa-home'],
      ['Alimentação', '#10b981', 'fa-utensils'],
      ['Transporte', '#f59e0b', 'fa-car'],
      ['Saúde', '#ef4444', 'fa-heart'],
      ['Lazer', '#8b5cf6', 'fa-gamepad'],
      ['Educação', '#06b6d4', 'fa-graduation-cap'],
      ['Outros', '#64748b', 'fa-ellipsis-h'],
    ]
    for (const [n, color, icon] of defaultCategories) {
      await c.env.DB.prepare('INSERT INTO categories (user_id, name, color, icon) VALUES (?, ?, ?, ?)').bind(userId, n, color, icon).run()
    }
    const token = await createToken(userId, email)
    setCookie(c, 'auth_token', token, { httpOnly: true, path: '/', maxAge: 86400 * 7 })
    return c.redirect('/')
  } catch {
    return c.redirect('/register?error=err')
  }
})

app.post('/api/auth/login', async (c) => {
  const body = await c.req.parseBody()
  const email = String(body.email || '').trim().toLowerCase()
  const password = String(body.password || '')
  try {
    const user = await c.env.DB.prepare('SELECT id, password_hash FROM users WHERE email = ?').bind(email).first() as any
    if (!user) return c.redirect('/login?error=invalid')
    const hash = await hashPassword(password)
    if (hash !== user.password_hash) return c.redirect('/login?error=invalid')
    const token = await createToken(user.id, email)
    setCookie(c, 'auth_token', token, { httpOnly: true, path: '/', maxAge: 86400 * 7 })
    return c.redirect('/')
  } catch {
    return c.redirect('/login?error=err')
  }
})

app.get('/api/auth/logout', (c) => {
  deleteCookie(c, 'auth_token', { path: '/' })
  return c.redirect('/login')
})

// ─── API Expenses ────────────────────────────────────────────────────────────

app.get('/api/expenses', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const month = c.req.query('month') || new Date().toISOString().slice(0, 7)
  const rows = await c.env.DB.prepare(
    `SELECT e.*, c.name as cat_name, c.color as cat_color, c.icon as cat_icon
     FROM expenses e LEFT JOIN categories c ON e.category_id = c.id
     WHERE e.user_id = ? AND e.month = ? ORDER BY e.date DESC, e.created_at DESC`
  ).bind(userId, month).all()
  return c.json({ expenses: rows.results, month })
})

app.post('/api/expenses', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const { description, amount, category_id, date } = await c.req.json()
  if (!description || !amount || !date) return c.json({ error: 'Campos obrigatórios' }, 400)
  const month = date.slice(0, 7)
  const result = await c.env.DB.prepare(
    'INSERT INTO expenses (user_id, category_id, description, amount, date, month) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(userId, category_id || null, description, parseFloat(amount), date, month).run()
  return c.json({ id: result.meta.last_row_id, success: true })
})

app.delete('/api/expenses/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  await c.env.DB.prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?').bind(id, userId).run()
  return c.json({ success: true })
})

app.put('/api/expenses/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const { description, amount, category_id, date } = await c.req.json()
  const month = date.slice(0, 7)
  await c.env.DB.prepare(
    'UPDATE expenses SET description=?, amount=?, category_id=?, date=?, month=? WHERE id=? AND user_id=?'
  ).bind(description, parseFloat(amount), category_id || null, date, month, id, userId).run()
  return c.json({ success: true })
})

// ─── API Categories ──────────────────────────────────────────────────────────

app.get('/api/categories', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const rows = await c.env.DB.prepare('SELECT * FROM categories WHERE user_id = ? ORDER BY name').bind(userId).all()
  return c.json({ categories: rows.results })
})

app.post('/api/categories', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const { name, color, icon } = await c.req.json()
  if (!name) return c.json({ error: 'Nome obrigatório' }, 400)
  const result = await c.env.DB.prepare(
    'INSERT INTO categories (user_id, name, color, icon) VALUES (?, ?, ?, ?)'
  ).bind(userId, name, color || '#6366f1', icon || 'fa-tag').run()
  return c.json({ id: result.meta.last_row_id, success: true })
})

app.delete('/api/categories/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  await c.env.DB.prepare('DELETE FROM categories WHERE id = ? AND user_id = ?').bind(id, userId).run()
  return c.json({ success: true })
})

// ─── API Summary ─────────────────────────────────────────────────────────────

app.get('/api/summary', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const month = c.req.query('month') || new Date().toISOString().slice(0, 7)
  const total = await c.env.DB.prepare(
    'SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE user_id = ? AND month = ?'
  ).bind(userId, month).first() as any
  const byCategory = await c.env.DB.prepare(
    `SELECT c.name, c.color, c.icon, COALESCE(SUM(e.amount),0) as total, COUNT(e.id) as count
     FROM categories c LEFT JOIN expenses e ON e.category_id = c.id AND e.month = ?
     WHERE c.user_id = ? GROUP BY c.id ORDER BY total DESC`
  ).bind(month, userId).all()
  const user = await c.env.DB.prepare('SELECT name, email FROM users WHERE id = ?').bind(userId).first() as any
  return c.json({ total: total?.total || 0, byCategory: byCategory.results, user, month })
})

// ─── Dashboard (Página Principal) ────────────────────────────────────────────

app.get('/', authMiddleware, (c) => {
  const dashScript = `
    // ── State ──
    let expenses = [];
    let categories = [];
    let currentMonth = new Date().toISOString().slice(0,7);
    let summary = { total: 0, byCategory: [], user: null };
    let editingId = null;
    let chartInstance = null;

    // ── Theme Toggle ──
    function toggleTheme() {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      const next = current === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('theme', next);
      const icon = document.getElementById('themeIcon');
      icon.className = next === 'dark' ? 'fas fa-sun' : 'fas fa-moon';
    }

    function initThemeIcon() {
      const t = localStorage.getItem('theme') || 'light';
      const icon = document.getElementById('themeIcon');
      if (icon) icon.className = t === 'dark' ? 'fas fa-sun' : 'fas fa-moon';
    }

    // ── Format ──
    function fmt(v) {
      return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
    }
    function fmtDate(d) {
      if (!d) return '';
      const [y,m,day] = d.split('-');
      return day+'/'+m+'/'+y;
    }
    function monthLabel(m) {
      const [y, mo] = m.split('-');
      const months = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
      return months[parseInt(mo)-1] + ' ' + y;
    }

    // ── API ──
    async function api(url, opts = {}) {
      const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
      return res.json();
    }

    // ── Load Data ──
    async function loadAll() {
      const [expData, sumData, catData] = await Promise.all([
        api('/api/expenses?month=' + currentMonth),
        api('/api/summary?month=' + currentMonth),
        api('/api/categories')
      ]);
      expenses = expData.expenses || [];
      summary = sumData;
      categories = catData.categories || [];
      renderAll();
    }

    // ── Render Summary Cards ──
    function renderSummary() {
      const avgPerDay = summary.total > 0 ? summary.total / new Date(currentMonth + '-01').getDate() : 0;
      const topCat = summary.byCategory && summary.byCategory.length > 0 ? summary.byCategory[0] : null;
      document.getElementById('totalCard').innerHTML =
        '<div style="font-size:13px;color:var(--text-muted);margin-bottom:4px;"><i class="fas fa-wallet"></i> Total do Mês</div>' +
        '<div style="font-size:28px;font-weight:700;color:var(--primary)">' + fmt(summary.total) + '</div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-top:4px;">' + expenses.length + ' transações</div>';
      document.getElementById('avgCard').innerHTML =
        '<div style="font-size:13px;color:var(--text-muted);margin-bottom:4px;"><i class="fas fa-calendar-day"></i> Média Diária</div>' +
        '<div style="font-size:28px;font-weight:700;color:#10b981">' + fmt(summary.total / 30) + '</div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-top:4px;">Estimativa 30 dias</div>';
      document.getElementById('topCard').innerHTML =
        '<div style="font-size:13px;color:var(--text-muted);margin-bottom:4px;"><i class="fas fa-fire"></i> Maior Gasto</div>' +
        '<div style="font-size:20px;font-weight:700;color:#f59e0b">' + (topCat ? topCat.name : '—') + '</div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-top:4px;">' + (topCat ? fmt(topCat.total) : 'Nenhum gasto') + '</div>';
    }

    // ── Render Chart ──
    function renderChart() {
      const canvas = document.getElementById('pieChart');
      if (!canvas) return;
      const data = (summary.byCategory || []).filter(c => c.total > 0);
      if (data.length === 0) {
        canvas.parentElement.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:40px 0;"><i class="fas fa-chart-pie" style="font-size:40px;margin-bottom:12px;opacity:.3;display:block;"></i>Nenhum dado para exibir</div>';
        return;
      }
      if (chartInstance) { chartInstance.destroy(); chartInstance = null; }
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      chartInstance = new Chart(canvas, {
        type: 'doughnut',
        data: {
          labels: data.map(c => c.name),
          datasets: [{ data: data.map(c => c.total), backgroundColor: data.map(c => c.color), borderWidth: 2, borderColor: isDark ? '#1e293b' : '#fff' }]
        },
        options: {
          responsive: true,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: function(ctx) {
                  const pct = ((ctx.parsed / summary.total) * 100).toFixed(1);
                  return ' ' + ctx.label + ': ' + fmt(ctx.parsed) + ' (' + pct + '%)';
                }
              }
            }
          },
          cutout: '65%'
        }
      });
    }

    // ── Render Category List ──
    function renderCategoryBreakdown() {
      const el = document.getElementById('catBreakdown');
      if (!el) return;
      const data = (summary.byCategory || []).filter(c => c.total > 0);
      if (data.length === 0) { el.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px;">Nenhum gasto registrado</p>'; return; }
      el.innerHTML = data.map(c => {
        const pct = summary.total > 0 ? ((c.total / summary.total) * 100).toFixed(1) : 0;
        return '<div style="margin-bottom:14px;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
          '<span style="font-size:13px;font-weight:600;display:flex;align-items:center;gap:6px;"><i class="fas ' + c.icon + '" style="color:' + c.color + '"></i>' + c.name + '</span>' +
          '<span style="font-size:13px;font-weight:600;">' + fmt(c.total) + '</span>' +
          '</div>' +
          '<div style="background:var(--bg-input);border-radius:99px;height:6px;">' +
          '<div style="background:' + c.color + ';width:' + pct + '%;height:100%;border-radius:99px;transition:width 0.5s ease;"></div>' +
          '</div>' +
          '<div style="font-size:11px;color:var(--text-muted);margin-top:3px;">' + pct + '% — ' + c.count + ' transaç' + (c.count==1?'ão':'ões') + '</div>' +
          '</div>';
      }).join('');
    }

    // ── Render Expenses Table ──
    function renderExpenses() {
      const el = document.getElementById('expenseList');
      if (!el) return;
      if (expenses.length === 0) {
        el.innerHTML = '<div style="text-align:center;padding:48px 24px;"><i class="fas fa-receipt" style="font-size:48px;color:var(--border);margin-bottom:16px;display:block;"></i><p style="color:var(--text-muted);">Nenhum gasto registrado neste mês.<br>Clique em "+ Novo Gasto" para começar.</p></div>';
        return;
      }
      el.innerHTML = expenses.map(e =>
        '<div style="display:flex;align-items:center;gap:12px;padding:14px 0;border-bottom:1px solid var(--border);">' +
        '<div style="width:36px;height:36px;border-radius:10px;background:' + (e.cat_color || '#64748b') + '22;display:flex;align-items:center;justify-content:center;flex-shrink:0;">' +
        '<i class="fas ' + (e.cat_icon || 'fa-tag') + '" style="color:' + (e.cat_color || '#64748b') + ';font-size:14px;"></i>' +
        '</div>' +
        '<div style="flex:1;min-width:0;">' +
        '<div style="font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escHtml(e.description) + '</div>' +
        '<div style="font-size:12px;color:var(--text-muted);">' + (e.cat_name || 'Sem categoria') + ' · ' + fmtDate(e.date) + '</div>' +
        '</div>' +
        '<div style="font-size:16px;font-weight:700;color:var(--primary);flex-shrink:0;">' + fmt(e.amount) + '</div>' +
        '<div style="display:flex;gap:6px;flex-shrink:0;">' +
        '<button class="btn btn-ghost" style="padding:6px 10px;" onclick="openEdit(' + e.id + ')"><i class="fas fa-pen" style="font-size:11px;"></i></button>' +
        '<button class="btn btn-danger" onclick="deleteExpense(' + e.id + ')"><i class="fas fa-trash" style="font-size:11px;"></i></button>' +
        '</div>' +
        '</div>'
      ).join('');
    }

    function escHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

    function renderAll() {
      renderSummary();
      renderChart();
      renderCategoryBreakdown();
      renderExpenses();
      populateCategoryOptions();
      document.getElementById('monthLabel').textContent = monthLabel(currentMonth);
    }

    // ── Month Navigation ──
    function changeMonth(delta) {
      const [y, m] = currentMonth.split('-').map(Number);
      const d = new Date(y, m - 1 + delta, 1);
      currentMonth = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0');
      loadAll();
    }

    // ── Category Options ──
    function populateCategoryOptions() {
      const sel = document.getElementById('expCat');
      const editSel = document.getElementById('editExpCat');
      if (sel) {
        const cur = sel.value;
        sel.innerHTML = '<option value="">Sem categoria</option>' + categories.map(c => '<option value="' + c.id + '">' + c.name + '</option>').join('');
        sel.value = cur;
      }
      if (editSel) {
        const cur = editSel.value;
        editSel.innerHTML = '<option value="">Sem categoria</option>' + categories.map(c => '<option value="' + c.id + '">' + c.name + '</option>').join('');
        editSel.value = cur;
      }
    }

    // ── Add Expense Modal ──
    function openAddModal() {
      const today = new Date().toISOString().split('T')[0];
      document.getElementById('expDate').value = today;
      document.getElementById('expDesc').value = '';
      document.getElementById('expAmount').value = '';
      document.getElementById('expCat').value = '';
      document.getElementById('addModal').style.display = 'flex';
    }
    function closeAddModal() { document.getElementById('addModal').style.display = 'none'; }

    async function submitExpense() {
      const desc = document.getElementById('expDesc').value.trim();
      const amt = document.getElementById('expAmount').value;
      const cat = document.getElementById('expCat').value;
      const date = document.getElementById('expDate').value;
      if (!desc || !amt || !date) return alert('Preencha todos os campos obrigatórios.');
      await api('/api/expenses', { method: 'POST', body: JSON.stringify({ description: desc, amount: parseFloat(amt), category_id: cat || null, date }) });
      closeAddModal();
      loadAll();
    }

    // ── Edit Expense ──
    function openEdit(id) {
      const e = expenses.find(x => x.id === id);
      if (!e) return;
      editingId = id;
      document.getElementById('editExpDesc').value = e.description;
      document.getElementById('editExpAmount').value = e.amount;
      document.getElementById('editExpCat').value = e.category_id || '';
      document.getElementById('editExpDate').value = e.date;
      document.getElementById('editModal').style.display = 'flex';
    }
    function closeEditModal() { document.getElementById('editModal').style.display = 'none'; editingId = null; }

    async function submitEdit() {
      if (!editingId) return;
      const desc = document.getElementById('editExpDesc').value.trim();
      const amt = document.getElementById('editExpAmount').value;
      const cat = document.getElementById('editExpCat').value;
      const date = document.getElementById('editExpDate').value;
      if (!desc || !amt || !date) return alert('Preencha todos os campos obrigatórios.');
      await api('/api/expenses/' + editingId, { method: 'PUT', body: JSON.stringify({ description: desc, amount: parseFloat(amt), category_id: cat || null, date }) });
      closeEditModal();
      loadAll();
    }

    async function deleteExpense(id) {
      if (!confirm('Remover este gasto?')) return;
      await api('/api/expenses/' + id, { method: 'DELETE' });
      loadAll();
    }

    // ── Categories Modal ──
    async function openCategories() {
      renderCategoriesModal();
      document.getElementById('catModal').style.display = 'flex';
    }
    function closeCatModal() { document.getElementById('catModal').style.display = 'none'; }

    const catIcons = ['fa-home','fa-utensils','fa-car','fa-heart','fa-gamepad','fa-graduation-cap','fa-shopping-bag','fa-bolt','fa-music','fa-plane','fa-dumbbell','fa-baby','fa-dog','fa-laptop','fa-tshirt','fa-pills','fa-tag','fa-ellipsis-h'];

    function renderCategoriesModal() {
      const list = document.getElementById('catList');
      list.innerHTML = categories.map(c =>
        '<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);">' +
        '<div style="width:32px;height:32px;border-radius:8px;background:' + c.color + '22;display:flex;align-items:center;justify-content:center;">' +
        '<i class="fas ' + c.icon + '" style="color:' + c.color + '"></i></div>' +
        '<span style="flex:1;font-weight:600;font-size:14px;">' + escHtml(c.name) + '</span>' +
        '<button class="btn btn-danger" onclick="deleteCategory(' + c.id + ')"><i class="fas fa-trash" style="font-size:11px;"></i></button>' +
        '</div>'
      ).join('');
      const iconSel = document.getElementById('newCatIcon');
      if (iconSel && iconSel.children.length === 0) {
        catIcons.forEach(ic => {
          const opt = document.createElement('option');
          opt.value = ic;
          opt.textContent = ic.replace('fa-','');
          iconSel.appendChild(opt);
        });
      }
    }

    async function addCategory() {
      const name = document.getElementById('newCatName').value.trim();
      const color = document.getElementById('newCatColor').value;
      const icon = document.getElementById('newCatIcon').value;
      if (!name) return alert('Informe o nome da categoria.');
      await api('/api/categories', { method: 'POST', body: JSON.stringify({ name, color, icon }) });
      document.getElementById('newCatName').value = '';
      const catData = await api('/api/categories');
      categories = catData.categories || [];
      renderCategoriesModal();
      populateCategoryOptions();
    }

    async function deleteCategory(id) {
      if (!confirm('Remover esta categoria?')) return;
      await api('/api/categories/' + id, { method: 'DELETE' });
      const catData = await api('/api/categories');
      categories = catData.categories || [];
      renderCategoriesModal();
      populateCategoryOptions();
    }

    // ── PDF Export ──
    async function exportPDF() {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      const month = monthLabel(currentMonth);
      const userName = summary.user ? summary.user.name : 'Usuário';

      // Header
      doc.setFillColor(99, 102, 241);
      doc.rect(0, 0, 210, 40, 'F');
      doc.setTextColor(255,255,255);
      doc.setFontSize(20);
      doc.setFont('helvetica', 'bold');
      doc.text('GastosMes', 14, 18);
      doc.setFontSize(11);
      doc.setFont('helvetica', 'normal');
      doc.text('Relatório Mensal — ' + month, 14, 28);
      doc.text('Usuário: ' + userName, 14, 36);

      // Summary box
      doc.setFillColor(245, 247, 255);
      doc.roundedRect(14, 46, 182, 22, 4, 4, 'F');
      doc.setTextColor(99, 102, 241);
      doc.setFontSize(13);
      doc.setFont('helvetica', 'bold');
      doc.text('Total do Mês:', 20, 57);
      doc.setFontSize(14);
      doc.text(new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(summary.total), 100, 57);
      doc.setTextColor(100);
      doc.setFontSize(10);
      doc.setFont('helvetica', 'normal');
      doc.text(expenses.length + ' transações registradas', 20, 64);

      // Category breakdown
      let y = 80;
      doc.setTextColor(30,30,30);
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text('Gastos por Categoria', 14, y);
      y += 6;
      const catData = (summary.byCategory || []).filter(c => c.total > 0);
      if (catData.length > 0) {
        doc.autoTable({
          startY: y,
          head: [['Categoria', 'Transações', 'Total', '%']],
          body: catData.map(c => [
            c.name,
            c.count,
            new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(c.total),
            summary.total > 0 ? ((c.total / summary.total) * 100).toFixed(1) + '%' : '0%'
          ]),
          styles: { fontSize: 10, cellPadding: 5 },
          headStyles: { fillColor: [99, 102, 241], textColor: 255, fontStyle: 'bold' },
          alternateRowStyles: { fillColor: [248, 250, 255] },
          margin: { left: 14, right: 14 }
        });
        y = doc.lastAutoTable.finalY + 14;
      } else {
        y += 10;
      }

      // Expenses table
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30,30,30);
      doc.text('Transações Detalhadas', 14, y);
      y += 6;
      if (expenses.length > 0) {
        doc.autoTable({
          startY: y,
          head: [['Data', 'Descrição', 'Categoria', 'Valor']],
          body: expenses.map(e => [
            fmtDate(e.date),
            e.description,
            e.cat_name || '—',
            new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(e.amount)
          ]),
          styles: { fontSize: 9, cellPadding: 4 },
          headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
          alternateRowStyles: { fillColor: [248, 250, 252] },
          columnStyles: { 3: { halign: 'right', fontStyle: 'bold' } },
          margin: { left: 14, right: 14 }
        });
      }

      // Footer
      const pageCount = doc.internal.getNumberOfPages();
      for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(150);
        doc.text('GastosMes · Gerado em ' + new Date().toLocaleDateString('pt-BR') + ' · Página ' + i + ' de ' + pageCount, 14, 290);
      }

      doc.save('gastos-' + currentMonth + '.pdf');
    }

    // ── Close modals on backdrop click ──
    window.addEventListener('click', function(e) {
      if (e.target.classList.contains('modal-overlay')) {
        closeAddModal(); closeEditModal(); closeCatModal();
      }
    });

    // ── Init ──
    document.addEventListener('DOMContentLoaded', function() {
      initThemeIcon();
      loadAll();
    });
  `

  return c.html(renderPage('Dashboard', `
    <!-- Navbar -->
    <nav style="background:var(--bg-card);border-bottom:1px solid var(--border);position:sticky;top:0;z-index:100;box-shadow:var(--shadow);">
      <div style="max-width:1200px;margin:0 auto;padding:0 20px;height:60px;display:flex;align-items:center;justify-content:space-between;">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:34px;height:34px;background:var(--primary);border-radius:9px;display:flex;align-items:center;justify-content:center;">
            <i class="fas fa-wallet" style="color:white;font-size:15px;"></i>
          </div>
          <span style="font-weight:700;font-size:17px;">GastosMes</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="btn btn-ghost" onclick="openCategories()" title="Gerenciar categorias">
            <i class="fas fa-tags"></i>
            <span class="hide-mobile">Categorias</span>
          </button>
          <button class="btn btn-ghost" onclick="exportPDF()" title="Exportar PDF">
            <i class="fas fa-file-pdf" style="color:#ef4444;"></i>
            <span class="hide-mobile">PDF</span>
          </button>
          <button class="btn btn-ghost" id="themeToggle" onclick="toggleTheme()" title="Alternar tema">
            <i id="themeIcon" class="fas fa-moon"></i>
          </button>
          <a href="/api/auth/logout" class="btn btn-ghost" title="Sair">
            <i class="fas fa-sign-out-alt"></i>
            <span class="hide-mobile">Sair</span>
          </a>
        </div>
      </div>
    </nav>

    <!-- Main -->
    <main style="max-width:1200px;margin:0 auto;padding:24px 20px;">
      <!-- Month selector + New button -->
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;flex-wrap:wrap;gap:12px;">
        <div style="display:flex;align-items:center;gap:12px;">
          <button class="btn btn-ghost" onclick="changeMonth(-1)" style="padding:8px 14px;"><i class="fas fa-chevron-left"></i></button>
          <span id="monthLabel" style="font-size:20px;font-weight:700;min-width:200px;text-align:center;"></span>
          <button class="btn btn-ghost" onclick="changeMonth(1)" style="padding:8px 14px;"><i class="fas fa-chevron-right"></i></button>
        </div>
        <button class="btn btn-primary" onclick="openAddModal()">
          <i class="fas fa-plus"></i> Novo Gasto
        </button>
      </div>

      <!-- Summary Cards -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px;margin-bottom:24px;">
        <div class="card" id="totalCard" style="padding:20px;"></div>
        <div class="card" id="avgCard" style="padding:20px;"></div>
        <div class="card" id="topCard" style="padding:20px;"></div>
      </div>

      <!-- Chart + Category breakdown -->
      <div style="display:grid;grid-template-columns:300px 1fr;gap:20px;margin-bottom:24px;">
        <div class="card" style="padding:20px;">
          <h3 style="font-size:14px;font-weight:700;margin-bottom:16px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;">Distribuição</h3>
          <div style="position:relative;">
            <canvas id="pieChart" height="220"></canvas>
          </div>
        </div>
        <div class="card" style="padding:20px;">
          <h3 style="font-size:14px;font-weight:700;margin-bottom:16px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;">Por Categoria</h3>
          <div id="catBreakdown"></div>
        </div>
      </div>

      <!-- Expenses List -->
      <div class="card" style="padding:20px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
          <h3 style="font-size:14px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;">Transações</h3>
        </div>
        <div id="expenseList"></div>
      </div>
    </main>

    <!-- Add Expense Modal -->
    <div id="addModal" class="modal-overlay" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.5);backdrop-filter:blur(4px);z-index:200;align-items:center;justify-content:center;padding:20px;">
      <div class="card" style="width:100%;max-width:440px;padding:28px;" onclick="event.stopPropagation()">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;">
          <h2 style="font-size:18px;font-weight:700;"><i class="fas fa-plus-circle" style="color:var(--primary);"></i> Novo Gasto</h2>
          <button class="btn btn-ghost" onclick="closeAddModal()" style="padding:4px 8px;"><i class="fas fa-times"></i></button>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div><label>Descrição *</label><input class="input" id="expDesc" type="text" placeholder="Ex: Supermercado Pão de Açúcar" autocomplete="off"/></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
            <div><label>Valor (R$) *</label><input class="input" id="expAmount" type="number" step="0.01" min="0" placeholder="0,00"/></div>
            <div><label>Data *</label><input class="input" id="expDate" type="date"/></div>
          </div>
          <div><label>Categoria</label><select class="input" id="expCat"><option value="">Sem categoria</option></select></div>
        </div>
        <div style="display:flex;gap:10px;margin-top:24px;justify-content:flex-end;">
          <button class="btn btn-ghost" onclick="closeAddModal()">Cancelar</button>
          <button class="btn btn-primary" onclick="submitExpense()"><i class="fas fa-check"></i> Salvar</button>
        </div>
      </div>
    </div>

    <!-- Edit Expense Modal -->
    <div id="editModal" class="modal-overlay" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.5);backdrop-filter:blur(4px);z-index:200;align-items:center;justify-content:center;padding:20px;">
      <div class="card" style="width:100%;max-width:440px;padding:28px;" onclick="event.stopPropagation()">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;">
          <h2 style="font-size:18px;font-weight:700;"><i class="fas fa-pen" style="color:var(--primary);"></i> Editar Gasto</h2>
          <button class="btn btn-ghost" onclick="closeEditModal()" style="padding:4px 8px;"><i class="fas fa-times"></i></button>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div><label>Descrição *</label><input class="input" id="editExpDesc" type="text" placeholder="Descrição" autocomplete="off"/></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
            <div><label>Valor (R$) *</label><input class="input" id="editExpAmount" type="number" step="0.01" min="0" placeholder="0,00"/></div>
            <div><label>Data *</label><input class="input" id="editExpDate" type="date"/></div>
          </div>
          <div><label>Categoria</label><select class="input" id="editExpCat"><option value="">Sem categoria</option></select></div>
        </div>
        <div style="display:flex;gap:10px;margin-top:24px;justify-content:flex-end;">
          <button class="btn btn-ghost" onclick="closeEditModal()">Cancelar</button>
          <button class="btn btn-primary" onclick="submitEdit()"><i class="fas fa-check"></i> Atualizar</button>
        </div>
      </div>
    </div>

    <!-- Categories Modal -->
    <div id="catModal" class="modal-overlay" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.5);backdrop-filter:blur(4px);z-index:200;align-items:center;justify-content:center;padding:20px;">
      <div class="card" style="width:100%;max-width:480px;padding:28px;max-height:80vh;overflow-y:auto;" onclick="event.stopPropagation()">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;">
          <h2 style="font-size:18px;font-weight:700;"><i class="fas fa-tags" style="color:var(--primary);"></i> Categorias</h2>
          <button class="btn btn-ghost" onclick="closeCatModal()" style="padding:4px 8px;"><i class="fas fa-times"></i></button>
        </div>
        <!-- Add Category -->
        <div style="background:var(--bg-input);border-radius:10px;padding:16px;margin-bottom:20px;">
          <p style="font-size:13px;font-weight:700;margin-bottom:12px;color:var(--text-muted);">NOVA CATEGORIA</p>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <input class="input" id="newCatName" type="text" placeholder="Nome da categoria"/>
            <div style="display:flex;gap:10px;">
              <div style="flex:1;"><label>Cor</label><input class="input" id="newCatColor" type="color" value="#6366f1" style="height:40px;cursor:pointer;"/></div>
              <div style="flex:2;"><label>Ícone</label><select class="input" id="newCatIcon"></select></div>
            </div>
            <button class="btn btn-primary" onclick="addCategory()" style="align-self:flex-start;">
              <i class="fas fa-plus"></i> Adicionar
            </button>
          </div>
        </div>
        <div id="catList"></div>
      </div>
    </div>

    <style>
      @media (max-width: 640px) {
        .hide-mobile { display: none; }
        #pieChart { max-height: 200px; }
      }
      @media (max-width: 768px) {
        div[style*="grid-template-columns:300px"] {
          display: flex !important;
          flex-direction: column !important;
        }
      }
    </style>

    <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>
  `, dashScript))
})

// ─── Redirect root unauthenticated ──────────────────────────────────────────

app.get('*', (c) => c.redirect('/login'))

export default app
