import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { serveStatic } from 'hono/cloudflare-workers'
import { setCookie, getCookie, deleteCookie } from 'hono/cookie'

// ─── Types ───────────────────────────────────────────────────────────────────
type Bindings = {
  DB: D1Database
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  STRIPE_SECRET_KEY: string
  STRIPE_WEBHOOK_SECRET: string
  STRIPE_PRICE_MONTHLY: string
  STRIPE_PRICE_YEARLY: string
  RESEND_API_KEY: string
  APP_URL: string
}

type User = {
  id: number; name: string; email: string; password_hash: string | null;
  google_id: string | null; avatar_url: string | null;
  is_premium: number; premium_until: string | null;
  stripe_customer_id: string | null; stripe_subscription_id: string | null;
  reset_token: string | null; reset_token_exp: number | null;
  consent_given: number; consent_at: string | null;
}

const app = new Hono<{ Bindings: Bindings }>()
app.use('/api/*', cors())
app.use('/static/*', serveStatic({ root: './public' }))

// ─── Utilitários ─────────────────────────────────────────────────────────────
async function hashPassword(password: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(password + 'salt_gastos_2024')
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('')
}

async function createToken(userId: number, email: string): Promise<string> {
  const payload = { userId, email, exp: Math.floor(Date.now() / 1000) + 86400 * 7 }
  return btoa(JSON.stringify(payload))
}

async function verifyToken(token: string): Promise<{ userId: number; email: string } | null> {
  try {
    const payload = JSON.parse(atob(token))
    if (payload.exp < Math.floor(Date.now() / 1000)) return null
    return { userId: payload.userId, email: payload.email }
  } catch { return null }
}

function generateToken(len = 48): string {
  const arr = new Uint8Array(len)
  crypto.getRandomValues(arr)
  return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('')
}

async function sendEmail(apiKey: string, to: string, subject: string, html: string): Promise<boolean> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'GastosMes <noreply@gastosmes.app>', to, subject, html })
    })
    return res.ok
  } catch { return false }
}

async function authMiddleware(c: any, next: any) {
  const token = getCookie(c, 'auth_token')
  if (!token) return c.redirect('/login')
  const user = await verifyToken(token)
  if (!user) { deleteCookie(c, 'auth_token', { path: '/' }); return c.redirect('/login') }
  c.set('userId', user.userId)
  c.set('userEmail', user.email)
  await next()
}

async function createDefaultCategories(db: D1Database, userId: number) {
  const defaults = [
    ['Moradia', '#6366f1', 'fa-home'], ['Alimentação', '#10b981', 'fa-utensils'],
    ['Transporte', '#f59e0b', 'fa-car'], ['Saúde', '#ef4444', 'fa-heart'],
    ['Lazer', '#8b5cf6', 'fa-gamepad'], ['Educação', '#06b6d4', 'fa-graduation-cap'],
    ['Outros', '#64748b', 'fa-ellipsis-h'],
  ]
  for (const [n, color, icon] of defaults) {
    await db.prepare('INSERT INTO categories (user_id, name, color, icon) VALUES (?, ?, ?, ?)').bind(userId, n, color, icon).run()
  }
}

// ─── CSS & Scripts ────────────────────────────────────────────────────────────
const CSS = `
:root{--bg:#f8fafc;--bg-card:#ffffff;--bg-input:#f1f5f9;--text:#0f172a;--text-muted:#64748b;--border:#e2e8f0;--primary:#6366f1;--primary-hover:#4f46e5;--danger:#ef4444;--success:#10b981;--warning:#f59e0b;--shadow:0 1px 3px rgba(0,0,0,.08),0 1px 2px rgba(0,0,0,.06);--shadow-lg:0 10px 15px -3px rgba(0,0,0,.1),0 4px 6px -2px rgba(0,0,0,.05);--radius:12px;--tr:all .2s ease}
[data-theme=dark]{--bg:#0f172a;--bg-card:#1e293b;--bg-input:#334155;--text:#f1f5f9;--text-muted:#94a3b8;--border:#334155;--shadow:0 1px 3px rgba(0,0,0,.3);--shadow-lg:0 10px 15px -3px rgba(0,0,0,.4)}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Inter',-apple-system,BlinkMacSystemFont,sans-serif;background:var(--bg);color:var(--text);transition:var(--tr);min-height:100vh}
a{color:var(--primary);text-decoration:none}a:hover{text-decoration:underline}
button,.btn{cursor:pointer;border:none;border-radius:8px;font-size:14px;font-weight:600;transition:var(--tr);display:inline-flex;align-items:center;gap:6px}
.btn-primary{background:var(--primary);color:#fff;padding:10px 20px}.btn-primary:hover{background:var(--primary-hover);transform:translateY(-1px);box-shadow:var(--shadow-lg)}
.btn-danger{background:var(--danger);color:#fff;padding:6px 12px;font-size:12px}.btn-danger:hover{opacity:.85}
.btn-ghost{background:transparent;color:var(--text-muted);padding:8px 12px;border:1px solid var(--border)}.btn-ghost:hover{background:var(--bg-input);color:var(--text)}
.btn-google{background:#fff;color:#3c4043;border:1px solid #dadce0;padding:12px 20px;width:100%;justify-content:center;font-size:15px;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.1)}.btn-google:hover{background:#f8f9fa;box-shadow:0 2px 6px rgba(0,0,0,.15)}
.btn-success{background:var(--success);color:#fff;padding:10px 20px}.btn-success:hover{opacity:.9}
.card{background:var(--bg-card);border-radius:var(--radius);box-shadow:var(--shadow);border:1px solid var(--border)}
.input{width:100%;padding:10px 14px;border-radius:8px;border:1.5px solid var(--border);background:var(--bg-input);color:var(--text);font-size:14px;transition:var(--tr);outline:none}
.input:focus{border-color:var(--primary);box-shadow:0 0 0 3px rgba(99,102,241,.15)}
label{font-size:13px;font-weight:600;color:var(--text-muted);margin-bottom:4px;display:block}
.badge{display:inline-flex;align-items:center;padding:3px 10px;border-radius:20px;font-size:12px;font-weight:600}
.badge-premium{background:linear-gradient(135deg,#f59e0b,#f97316);color:#fff}
.badge-free{background:var(--bg-input);color:var(--text-muted)}
.divider{display:flex;align-items:center;gap:12px;margin:20px 0;color:var(--text-muted);font-size:13px}.divider::before,.divider::after{content:'';flex:1;height:1px;background:var(--border)}
.alert-error{background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:12px;border-radius:8px;margin-bottom:20px;font-size:14px}
.alert-success{background:#f0fdf4;color:#166534;border:1px solid #bbf7d0;padding:12px;border-radius:8px;margin-bottom:20px;font-size:14px}
.alert-info{background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;padding:12px;border-radius:8px;margin-bottom:20px;font-size:14px}
.premium-banner{background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;border-radius:var(--radius);padding:20px;margin-bottom:20px}
.modal-overlay{position:fixed;inset:0;background:rgba(0,0,0,.5);backdrop-filter:blur(4px);z-index:200;align-items:center;justify-content:center;padding:20px}
.tab-btn{padding:10px 20px;border:none;background:transparent;cursor:pointer;font-size:14px;font-weight:600;color:var(--text-muted);border-bottom:2px solid transparent;transition:var(--tr)}
.tab-btn.active{color:var(--primary);border-bottom-color:var(--primary)}
.cookie-bar{position:fixed;bottom:0;left:0;right:0;background:var(--bg-card);border-top:1px solid var(--border);padding:16px 24px;z-index:999;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;box-shadow:0 -4px 20px rgba(0,0,0,.1)}
@media(max-width:640px){.hide-mobile{display:none}.cookie-bar{flex-direction:column}}
@media(max-width:768px){.grid-2{grid-template-columns:1fr!important;display:flex!important;flex-direction:column!important}}
`

const THEME_INIT = `(function(){const t=localStorage.getItem('theme')||'light';document.documentElement.setAttribute('data-theme',t);})()`

function page(title: string, body: string, scripts = '', headExtra = '') {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<meta name="description" content="GastosMes - Calculadora de gastos mensais gratuita. Controle suas finanças pessoais, categorize despesas e exporte relatórios em PDF."/>
<meta name="robots" content="index, follow"/>
<title>${title} – GastosMes</title>
<link rel="preconnect" href="https://fonts.googleapis.com"/>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet"/>
<link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet"/>
<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js"></script>
<script src="https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"></script>
${headExtra}
<style>${CSS}</style>
<script>${THEME_INIT}</script>
</head>
<body>
${body}
<script>${scripts}</script>
</body>
</html>`
}

// ─── Cookie Consent Bar ───────────────────────────────────────────────────────
const cookieBar = `
<div id="cookieBar" class="cookie-bar" style="display:none;">
  <div style="flex:1;min-width:200px;">
    <p style="font-weight:600;margin-bottom:4px;font-size:14px;"><i class="fas fa-cookie-bite" style="color:var(--warning);"></i> Usamos cookies</p>
    <p style="font-size:13px;color:var(--text-muted);">Utilizamos cookies para melhorar sua experiência, personalizar conteúdo e exibir anúncios relevantes. <a href="/privacy" target="_blank">Política de Privacidade</a></p>
  </div>
  <div style="display:flex;gap:10px;flex-shrink:0;">
    <button class="btn btn-ghost" style="font-size:13px;" onclick="rejectCookies()">Apenas essenciais</button>
    <button class="btn btn-primary" style="font-size:13px;" onclick="acceptCookies()"><i class="fas fa-check"></i> Aceitar todos</button>
  </div>
</div>
<script>
(function(){
  if(!localStorage.getItem('cookie_consent')){document.getElementById('cookieBar').style.display='flex';}
})();
function acceptCookies(){
  localStorage.setItem('cookie_consent','all');
  document.getElementById('cookieBar').style.display='none';
  fetch('/api/consent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({consent:'all'})});
  if(window.gtag)gtag('consent','update',{'analytics_storage':'granted','ad_storage':'granted'});
}
function rejectCookies(){
  localStorage.setItem('cookie_consent','essential');
  document.getElementById('cookieBar').style.display='none';
  fetch('/api/consent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({consent:'essential'})});
}
</script>
`

// ─── Tela Inicial de Login (seleção de método) ───────────────────────────────
app.get('/login', (c) => {
  const err = c.req.query('error')
  const msg = c.req.query('msg')
  const errMap: Record<string, string> = {
    invalid: 'E-mail ou senha inválidos.',
    exists: 'Este e-mail já está cadastrado.',
    oauth: 'Erro na autenticação com Google. Tente novamente.',
    expired: 'Sessão expirada. Faça login novamente.',
    err: 'Ocorreu um erro. Tente novamente.',
  }
  const msgMap: Record<string, string> = {
    reset_sent: 'Link de recuperação enviado! Verifique seu e-mail.',
    reset_ok: 'Senha redefinida com sucesso! Faça login.',
    registered: 'Conta criada com sucesso! Faça login.',
  }
  return c.html(page('Entrar', `
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg);">
    <div style="width:100%;max-width:420px;">
      <!-- Logo -->
      <div style="text-align:center;margin-bottom:32px;">
        <div style="width:64px;height:64px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:18px;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;box-shadow:0 8px 24px rgba(99,102,241,.4);">
          <i class="fas fa-wallet" style="color:white;font-size:28px;"></i>
        </div>
        <h1 style="font-size:28px;font-weight:700;letter-spacing:-.5px;">GastosMes</h1>
        <p style="color:var(--text-muted);font-size:14px;margin-top:4px;">Controle seus gastos mensais</p>
      </div>

      <div class="card" style="padding:32px;">
        ${err ? `<div class="alert-error"><i class="fas fa-exclamation-circle"></i> ${errMap[err] || errMap['err']}</div>` : ''}
        ${msg ? `<div class="alert-success"><i class="fas fa-check-circle"></i> ${msgMap[msg] || ''}</div>` : ''}

        <!-- Tabs -->
        <div style="display:flex;border-bottom:1px solid var(--border);margin-bottom:24px;">
          <button class="tab-btn active" id="tab-login" onclick="showTab('login')">Entrar</button>
          <button class="tab-btn" id="tab-register" onclick="showTab('register')">Criar conta</button>
        </div>

        <!-- Google OAuth -->
        <a href="/api/auth/google" style="text-decoration:none;display:block;margin-bottom:8px;">
          <button class="btn-google" type="button">
            <svg width="20" height="20" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
            Continuar com Google
          </button>
        </a>

        <div class="divider">ou</div>

        <!-- Login Form -->
        <div id="panel-login">
          <form method="POST" action="/api/auth/login">
            <div style="margin-bottom:14px;"><label>E-mail</label><input class="input" type="email" name="email" placeholder="seu@email.com" autocomplete="email" required/></div>
            <div style="margin-bottom:8px;"><label>Senha</label><input class="input" type="password" name="password" placeholder="••••••••" autocomplete="current-password" required/></div>
            <div style="text-align:right;margin-bottom:20px;"><a href="/forgot-password" style="font-size:13px;color:var(--text-muted);">Esqueci minha senha</a></div>
            <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;font-size:15px;">
              <i class="fas fa-sign-in-alt"></i> Entrar
            </button>
          </form>
        </div>

        <!-- Register Form -->
        <div id="panel-register" style="display:none;">
          <form method="POST" action="/api/auth/register">
            <div style="margin-bottom:14px;"><label>Nome completo</label><input class="input" type="text" name="name" placeholder="Seu nome" autocomplete="name" required/></div>
            <div style="margin-bottom:14px;"><label>E-mail</label><input class="input" type="email" name="email" placeholder="seu@email.com" autocomplete="email" required/></div>
            <div style="margin-bottom:14px;"><label>Senha</label><input class="input" type="password" name="password" placeholder="Mínimo 6 caracteres" autocomplete="new-password" minlength="6" required/></div>
            <div style="margin-bottom:20px;display:flex;align-items:flex-start;gap:10px;">
              <input type="checkbox" name="consent" id="consent" required style="margin-top:3px;accent-color:var(--primary);width:16px;height:16px;flex-shrink:0;"/>
              <label for="consent" style="font-size:12px;color:var(--text-muted);font-weight:400;cursor:pointer;">Li e concordo com os <a href="/terms" target="_blank">Termos de Uso</a> e a <a href="/privacy" target="_blank">Política de Privacidade</a>. Autorizo o tratamento dos meus dados conforme a LGPD.</label>
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;font-size:15px;">
              <i class="fas fa-user-plus"></i> Criar Conta Gratuita
            </button>
          </form>
        </div>
      </div>

      <!-- Theme toggle -->
      <div style="text-align:center;margin-top:16px;">
        <button class="btn btn-ghost" onclick="toggleTheme()" style="font-size:13px;">
          <i id="themeIcon" class="fas fa-moon"></i> Alternar tema
        </button>
      </div>
    </div>
  </div>
  ${cookieBar}
  `, `
    function showTab(t) {
      document.getElementById('panel-login').style.display = t==='login'?'block':'none';
      document.getElementById('panel-register').style.display = t==='register'?'block':'none';
      document.getElementById('tab-login').className = 'tab-btn'+(t==='login'?' active':'');
      document.getElementById('tab-register').className = 'tab-btn'+(t==='register'?' active':'');
    }
    function toggleTheme() {
      const cur = document.documentElement.getAttribute('data-theme')||'light';
      const next = cur==='light'?'dark':'light';
      document.documentElement.setAttribute('data-theme',next);
      localStorage.setItem('theme',next);
      document.getElementById('themeIcon').className = next==='dark'?'fas fa-sun':'fas fa-moon';
    }
    (function(){
      const t=localStorage.getItem('theme')||'light';
      document.getElementById('themeIcon').className=t==='dark'?'fas fa-sun':'fas fa-moon';
    })();
  `))
})

// ─── Forgot Password ──────────────────────────────────────────────────────────
app.get('/forgot-password', (c) => {
  const msg = c.req.query('msg')
  const err = c.req.query('error')
  return c.html(page('Recuperar Senha', `
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;">
    <div class="card" style="width:100%;max-width:420px;padding:36px;">
      <div style="text-align:center;margin-bottom:28px;">
        <div style="width:56px;height:56px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:14px;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;box-shadow:0 6px 20px rgba(99,102,241,.3);">
          <i class="fas fa-lock" style="color:white;font-size:22px;"></i>
        </div>
        <h2 style="font-size:22px;font-weight:700;">Recuperar Senha</h2>
        <p style="color:var(--text-muted);font-size:14px;margin-top:6px;">Enviaremos um link para seu e-mail</p>
      </div>
      ${msg === 'sent' ? `<div class="alert-success"><i class="fas fa-envelope"></i> Link enviado! Verifique sua caixa de entrada (e o spam).</div>` : ''}
      ${err ? `<div class="alert-error"><i class="fas fa-exclamation-circle"></i> ${err === 'notfound' ? 'E-mail não encontrado.' : 'Erro ao enviar. Tente novamente.'}</div>` : ''}
      <form method="POST" action="/api/auth/forgot-password">
        <div style="margin-bottom:20px;"><label>Seu e-mail</label><input class="input" type="email" name="email" placeholder="seu@email.com" required/></div>
        <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;">
          <i class="fas fa-paper-plane"></i> Enviar link de recuperação
        </button>
      </form>
      <p style="text-align:center;margin-top:20px;font-size:14px;"><a href="/login"><i class="fas fa-arrow-left"></i> Voltar ao login</a></p>
    </div>
  </div>
  `))
})

app.get('/reset-password', async (c) => {
  const token = c.req.query('token') || ''
  const err = c.req.query('error')
  if (!token) return c.redirect('/login?error=expired')
  return c.html(page('Nova Senha', `
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;">
    <div class="card" style="width:100%;max-width:420px;padding:36px;">
      <div style="text-align:center;margin-bottom:28px;">
        <div style="width:56px;height:56px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:14px;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
          <i class="fas fa-key" style="color:white;font-size:22px;"></i>
        </div>
        <h2 style="font-size:22px;font-weight:700;">Nova Senha</h2>
        <p style="color:var(--text-muted);font-size:14px;margin-top:6px;">Escolha uma senha forte</p>
      </div>
      ${err ? `<div class="alert-error"><i class="fas fa-exclamation-circle"></i> ${err === 'expired' ? 'Link expirado. Solicite um novo.' : 'Erro. Tente novamente.'}</div>` : ''}
      <form method="POST" action="/api/auth/reset-password">
        <input type="hidden" name="token" value="${token}"/>
        <div style="margin-bottom:14px;"><label>Nova senha</label><input class="input" type="password" name="password" placeholder="Mínimo 6 caracteres" minlength="6" autocomplete="new-password" required/></div>
        <div style="margin-bottom:24px;"><label>Confirmar senha</label><input class="input" type="password" name="confirm" placeholder="Repita a senha" minlength="6" autocomplete="new-password" required/></div>
        <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;">
          <i class="fas fa-check"></i> Redefinir senha
        </button>
      </form>
    </div>
  </div>
  `))
})

// ─── Auth API ─────────────────────────────────────────────────────────────────
app.post('/api/auth/register', async (c) => {
  const body = await c.req.parseBody()
  const name = String(body.name || '').trim()
  const email = String(body.email || '').trim().toLowerCase()
  const password = String(body.password || '')
  const consent = body.consent === 'on'
  if (!name || !email || password.length < 6) return c.redirect('/login?error=err')
  try {
    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first()
    if (existing) return c.redirect('/login?error=exists')
    const hash = await hashPassword(password)
    const result = await c.env.DB.prepare(
      'INSERT INTO users (name,email,password_hash,consent_given,consent_at) VALUES (?,?,?,?,?)'
    ).bind(name, email, hash, consent ? 1 : 0, new Date().toISOString()).run()
    const userId = result.meta.last_row_id as number
    await createDefaultCategories(c.env.DB, userId)
    const token = await createToken(userId, email)
    setCookie(c, 'auth_token', token, { httpOnly: true, path: '/', maxAge: 86400 * 7 })
    return c.redirect('/')
  } catch { return c.redirect('/login?error=err') }
})

app.post('/api/auth/login', async (c) => {
  const body = await c.req.parseBody()
  const email = String(body.email || '').trim().toLowerCase()
  const password = String(body.password || '')
  try {
    const user = await c.env.DB.prepare('SELECT id,password_hash FROM users WHERE email=?').bind(email).first() as any
    if (!user || !user.password_hash) return c.redirect('/login?error=invalid')
    const hash = await hashPassword(password)
    if (hash !== user.password_hash) return c.redirect('/login?error=invalid')
    const token = await createToken(user.id, email)
    setCookie(c, 'auth_token', token, { httpOnly: true, path: '/', maxAge: 86400 * 7 })
    return c.redirect('/')
  } catch { return c.redirect('/login?error=err') }
})

app.get('/api/auth/logout', (c) => {
  deleteCookie(c, 'auth_token', { path: '/' })
  return c.redirect('/login')
})

app.post('/api/auth/forgot-password', async (c) => {
  const body = await c.req.parseBody()
  const email = String(body.email || '').trim().toLowerCase()
  const user = await c.env.DB.prepare('SELECT id,name FROM users WHERE email=?').bind(email).first() as any
  if (!user) return c.redirect('/forgot-password?error=notfound')
  const token = generateToken()
  const exp = Math.floor(Date.now() / 1000) + 3600
  await c.env.DB.prepare('UPDATE users SET reset_token=?,reset_token_exp=? WHERE id=?').bind(token, exp, user.id).run()
  const appUrl = c.env.APP_URL || `https://${c.req.header('host')}`
  const resetLink = `${appUrl}/reset-password?token=${token}`
  const html = `
    <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;padding:32px;">
      <div style="background:linear-gradient(135deg,#6366f1,#8b5cf6);padding:24px;border-radius:12px 12px 0 0;text-align:center;">
        <h1 style="color:white;font-size:24px;margin:0;">🔐 GastosMes</h1>
      </div>
      <div style="background:#ffffff;padding:32px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
        <h2 style="font-size:20px;color:#0f172a;margin-bottom:8px;">Olá, ${user.name}!</h2>
        <p style="color:#64748b;margin-bottom:24px;">Recebemos uma solicitação para redefinir sua senha. Clique no botão abaixo:</p>
        <a href="${resetLink}" style="display:inline-block;background:#6366f1;color:white;padding:14px 28px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px;">Redefinir minha senha</a>
        <p style="color:#94a3b8;font-size:13px;margin-top:24px;">Link válido por <strong>1 hora</strong>. Se não solicitou, ignore este e-mail.</p>
        <p style="color:#94a3b8;font-size:12px;margin-top:8px;">Ou copie: ${resetLink}</p>
      </div>
    </div>
  `
  const sent = c.env.RESEND_API_KEY
    ? await sendEmail(c.env.RESEND_API_KEY, email, 'Recuperação de senha – GastosMes', html)
    : false
  if (!sent) {
    // Fallback: mostra o link diretamente (dev mode)
    console.log('RESET LINK:', resetLink)
  }
  return c.redirect('/forgot-password?msg=sent')
})

app.post('/api/auth/reset-password', async (c) => {
  const body = await c.req.parseBody()
  const token = String(body.token || '')
  const password = String(body.password || '')
  const confirm = String(body.confirm || '')
  if (password !== confirm || password.length < 6) return c.redirect(`/reset-password?token=${token}&error=mismatch`)
  const user = await c.env.DB.prepare('SELECT id,reset_token_exp FROM users WHERE reset_token=?').bind(token).first() as any
  if (!user) return c.redirect('/reset-password?token=&error=expired')
  if (user.reset_token_exp < Math.floor(Date.now() / 1000)) return c.redirect(`/reset-password?token=${token}&error=expired`)
  const hash = await hashPassword(password)
  await c.env.DB.prepare('UPDATE users SET password_hash=?,reset_token=NULL,reset_token_exp=NULL WHERE id=?').bind(hash, user.id).run()
  return c.redirect('/login?msg=reset_ok')
})

// ─── Google OAuth ─────────────────────────────────────────────────────────────
app.get('/api/auth/google', (c) => {
  const clientId = c.env.GOOGLE_CLIENT_ID
  if (!clientId) return c.redirect('/login?error=oauth')
  const appUrl = c.env.APP_URL || `https://${c.req.header('host')}`
  const redirectUri = `${appUrl}/api/auth/google/callback`
  const state = generateToken(16)
  setCookie(c, 'oauth_state', state, { httpOnly: true, path: '/', maxAge: 600 })
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    access_type: 'offline',
    prompt: 'select_account',
  })
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`)
})

app.get('/api/auth/google/callback', async (c) => {
  const code = c.req.query('code')
  const state = c.req.query('state')
  const savedState = getCookie(c, 'oauth_state')
  deleteCookie(c, 'oauth_state', { path: '/' })
  if (!code || state !== savedState) return c.redirect('/login?error=oauth')
  try {
    const appUrl = c.env.APP_URL || `https://${c.req.header('host')}`
    const redirectUri = `${appUrl}/api/auth/google/callback`
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: c.env.GOOGLE_CLIENT_ID, client_secret: c.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri, grant_type: 'authorization_code',
      }),
    })
    const tokenData: any = await tokenRes.json()
    if (!tokenData.access_token) return c.redirect('/login?error=oauth')
    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    })
    const profile: any = await profileRes.json()
    if (!profile.email) return c.redirect('/login?error=oauth')
    let user = await c.env.DB.prepare('SELECT * FROM users WHERE google_id=? OR email=?').bind(profile.sub, profile.email).first() as User | null
    if (!user) {
      const result = await c.env.DB.prepare(
        'INSERT INTO users (name,email,google_id,avatar_url,consent_given,consent_at) VALUES (?,?,?,?,1,?)'
      ).bind(profile.name || profile.email.split('@')[0], profile.email, profile.sub, profile.picture || null, new Date().toISOString()).run()
      await createDefaultCategories(c.env.DB, result.meta.last_row_id as number)
      user = await c.env.DB.prepare('SELECT * FROM users WHERE id=?').bind(result.meta.last_row_id).first() as User
    } else if (!user.google_id) {
      await c.env.DB.prepare('UPDATE users SET google_id=?,avatar_url=? WHERE id=?').bind(profile.sub, profile.picture || null, user.id).run()
    }
    const token = await createToken(user.id, user.email)
    setCookie(c, 'auth_token', token, { httpOnly: true, path: '/', maxAge: 86400 * 7 })
    return c.redirect('/')
  } catch (e) {
    console.error('Google OAuth error:', e)
    return c.redirect('/login?error=oauth')
  }
})

// ─── Consent API ──────────────────────────────────────────────────────────────
app.post('/api/consent', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const { consent } = await c.req.json()
  await c.env.DB.prepare('UPDATE users SET consent_given=?,consent_at=? WHERE id=?').bind(consent === 'all' ? 2 : 1, new Date().toISOString(), userId).run()
  return c.json({ ok: true })
})

// ─── Expenses API ─────────────────────────────────────────────────────────────
app.get('/api/expenses', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const month = c.req.query('month') || new Date().toISOString().slice(0, 7)
  const rows = await c.env.DB.prepare(
    `SELECT e.*,c.name as cat_name,c.color as cat_color,c.icon as cat_icon
     FROM expenses e LEFT JOIN categories c ON e.category_id=c.id
     WHERE e.user_id=? AND e.month=? ORDER BY e.date DESC,e.created_at DESC`
  ).bind(userId, month).all()
  return c.json({ expenses: rows.results, month })
})

app.post('/api/expenses', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const { description, amount, category_id, date } = await c.req.json()
  if (!description || !amount || !date) return c.json({ error: 'Campos obrigatórios' }, 400)
  const month = date.slice(0, 7)
  const result = await c.env.DB.prepare(
    'INSERT INTO expenses (user_id,category_id,description,amount,date,month) VALUES (?,?,?,?,?,?)'
  ).bind(userId, category_id || null, description, parseFloat(amount), date, month).run()
  return c.json({ id: result.meta.last_row_id, success: true })
})

app.delete('/api/expenses/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  await c.env.DB.prepare('DELETE FROM expenses WHERE id=? AND user_id=?').bind(c.req.param('id'), userId).run()
  return c.json({ success: true })
})

app.put('/api/expenses/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const { description, amount, category_id, date } = await c.req.json()
  const month = date.slice(0, 7)
  await c.env.DB.prepare('UPDATE expenses SET description=?,amount=?,category_id=?,date=?,month=? WHERE id=? AND user_id=?')
    .bind(description, parseFloat(amount), category_id || null, date, month, c.req.param('id'), userId).run()
  return c.json({ success: true })
})

// ─── Categories API ───────────────────────────────────────────────────────────
app.get('/api/categories', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const rows = await c.env.DB.prepare('SELECT * FROM categories WHERE user_id=? ORDER BY name').bind(userId).all()
  return c.json({ categories: rows.results })
})

app.post('/api/categories', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const { name, color, icon } = await c.req.json()
  if (!name) return c.json({ error: 'Nome obrigatório' }, 400)
  const result = await c.env.DB.prepare('INSERT INTO categories (user_id,name,color,icon) VALUES (?,?,?,?)')
    .bind(userId, name, color || '#6366f1', icon || 'fa-tag').run()
  return c.json({ id: result.meta.last_row_id, success: true })
})

app.delete('/api/categories/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  await c.env.DB.prepare('DELETE FROM categories WHERE id=? AND user_id=?').bind(c.req.param('id'), userId).run()
  return c.json({ success: true })
})

// ─── Summary API ──────────────────────────────────────────────────────────────
app.get('/api/summary', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const month = c.req.query('month') || new Date().toISOString().slice(0, 7)
  const total = await c.env.DB.prepare('SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE user_id=? AND month=?').bind(userId, month).first() as any
  const byCategory = await c.env.DB.prepare(
    `SELECT c.name,c.color,c.icon,COALESCE(SUM(e.amount),0) as total,COUNT(e.id) as count
     FROM categories c LEFT JOIN expenses e ON e.category_id=c.id AND e.month=?
     WHERE c.user_id=? GROUP BY c.id ORDER BY total DESC`
  ).bind(month, userId).all()
  const user = await c.env.DB.prepare('SELECT name,email,avatar_url,is_premium,premium_until FROM users WHERE id=?').bind(userId).first() as any
  const trend = await c.env.DB.prepare(
    `SELECT month, SUM(amount) as total FROM expenses WHERE user_id=? AND month >= ? ORDER BY month ASC`
  ).bind(userId, getPrev6Months(month)[0]).all()
  return c.json({ total: total?.total || 0, byCategory: byCategory.results, user, month, trend: trend.results })
})

function getPrev6Months(current: string): string[] {
  const [y, m] = current.split('-').map(Number)
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(y, m - 1 - (5 - i), 1)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
  })
}

// ─── Stripe API ───────────────────────────────────────────────────────────────
app.post('/api/stripe/checkout', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const { plan } = await c.req.json()
  const stripeKey = c.env.STRIPE_SECRET_KEY
  if (!stripeKey) return c.json({ error: 'Stripe não configurado' }, 503)
  const user = await c.env.DB.prepare('SELECT email,stripe_customer_id FROM users WHERE id=?').bind(userId).first() as any
  const appUrl = c.env.APP_URL || `https://${c.req.header('host')}`
  const priceId = plan === 'yearly' ? c.env.STRIPE_PRICE_YEARLY : c.env.STRIPE_PRICE_MONTHLY
  try {
    let customerId = user.stripe_customer_id
    if (!customerId) {
      const custRes = await fetch('https://api.stripe.com/v1/customers', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${stripeKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ email: user.email }),
      })
      const cust: any = await custRes.json()
      customerId = cust.id
      await c.env.DB.prepare('UPDATE users SET stripe_customer_id=? WHERE id=?').bind(customerId, userId).run()
    }
    const sessionRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${stripeKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        customer: customerId,
        mode: 'subscription',
        'line_items[0][price]': priceId,
        'line_items[0][quantity]': '1',
        success_url: `${appUrl}/?premium=success`,
        cancel_url: `${appUrl}/premium`,
        'metadata[user_id]': String(userId),
        'subscription_data[metadata][user_id]': String(userId),
      }),
    })
    const session: any = await sessionRes.json()
    return c.json({ url: session.url })
  } catch (e) { return c.json({ error: 'Erro ao criar sessão' }, 500) }
})

app.post('/api/stripe/webhook', async (c) => {
  const body = await c.req.text()
  const sig = c.req.header('stripe-signature') || ''
  const stripeKey = c.env.STRIPE_SECRET_KEY
  if (!stripeKey) return c.json({ ok: true })
  try {
    const event = JSON.parse(body)
    if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
      const sub = event.data.object
      const userId = sub.metadata?.user_id
      if (userId && sub.status === 'active') {
        const until = new Date(sub.current_period_end * 1000).toISOString()
        await c.env.DB.prepare('UPDATE users SET is_premium=1,premium_until=?,stripe_subscription_id=? WHERE id=?')
          .bind(until, sub.id, userId).run()
      }
    }
    if (event.type === 'customer.subscription.deleted') {
      const sub = event.data.object
      const userId = sub.metadata?.user_id
      if (userId) {
        await c.env.DB.prepare('UPDATE users SET is_premium=0,premium_until=NULL WHERE id=?').bind(userId).run()
      }
    }
    return c.json({ ok: true })
  } catch { return c.json({ ok: true }) }
})

app.get('/api/stripe/portal', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const user = await c.env.DB.prepare('SELECT stripe_customer_id FROM users WHERE id=?').bind(userId).first() as any
  if (!user?.stripe_customer_id || !c.env.STRIPE_SECRET_KEY) return c.redirect('/premium')
  const appUrl = c.env.APP_URL || `https://${c.req.header('host')}`
  const res = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${c.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ customer: user.stripe_customer_id, return_url: `${appUrl}/` }),
  })
  const session: any = await res.json()
  return c.redirect(session.url || '/premium')
})

// ─── Premium Page ─────────────────────────────────────────────────────────────
app.get('/premium', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const user = await c.env.DB.prepare('SELECT name,is_premium,premium_until FROM users WHERE id=?').bind(userId).first() as any
  const isPremium = user?.is_premium === 1
  return c.html(page('Premium', `
  <nav style="background:var(--bg-card);border-bottom:1px solid var(--border);position:sticky;top:0;z-index:100;box-shadow:var(--shadow);">
    <div style="max-width:900px;margin:0 auto;padding:0 20px;height:60px;display:flex;align-items:center;justify-content:space-between;">
      <a href="/" style="display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--text);">
        <div style="width:34px;height:34px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:9px;display:flex;align-items:center;justify-content:center;">
          <i class="fas fa-wallet" style="color:white;font-size:15px;"></i>
        </div>
        <span style="font-weight:700;font-size:17px;">GastosMes</span>
      </a>
      <button class="btn btn-ghost" onclick="toggleTheme()"><i id="themeIcon" class="fas fa-moon"></i></button>
    </div>
  </nav>
  <div style="max-width:900px;margin:40px auto;padding:0 20px;">
    <div style="text-align:center;margin-bottom:48px;">
      <span class="badge badge-premium" style="font-size:13px;padding:6px 16px;margin-bottom:16px;display:inline-flex;">
        <i class="fas fa-crown"></i>&nbsp;GastosMes Premium
      </span>
      <h1 style="font-size:36px;font-weight:800;letter-spacing:-.5px;margin-bottom:12px;">Desbloqueie todo o potencial</h1>
      <p style="color:var(--text-muted);font-size:17px;max-width:500px;margin:0 auto;">Recursos avançados para quem leva finanças a sério.</p>
    </div>

    ${isPremium ? `
    <div class="premium-banner" style="text-align:center;margin-bottom:32px;">
      <i class="fas fa-crown" style="font-size:32px;margin-bottom:12px;display:block;"></i>
      <h2 style="font-size:22px;font-weight:700;">Você é Premium!</h2>
      <p style="opacity:.85;margin-top:6px;">Valido até: ${new Date(user.premium_until).toLocaleDateString('pt-BR')}</p>
      <a href="/api/stripe/portal" class="btn" style="background:rgba(255,255,255,.2);color:#fff;margin-top:16px;padding:10px 20px;display:inline-flex;">Gerenciar assinatura</a>
    </div>
    ` : `
    <!-- Plans -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:48px;" class="grid-2">
      <!-- Mensal -->
      <div class="card" style="padding:32px;">
        <p style="color:var(--text-muted);font-size:14px;font-weight:600;margin-bottom:8px;">MENSAL</p>
        <div style="font-size:40px;font-weight:800;margin-bottom:4px;">R$&nbsp;9<span style="font-size:18px;font-weight:400;color:var(--text-muted)">,90/mês</span></div>
        <p style="color:var(--text-muted);font-size:13px;margin-bottom:24px;">Cancele quando quiser</p>
        <button class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;" onclick="checkout('monthly')">
          <i class="fas fa-credit-card"></i> Assinar Mensal
        </button>
      </div>
      <!-- Anual -->
      <div class="card" style="padding:32px;border:2px solid var(--primary);position:relative;overflow:hidden;">
        <div style="position:absolute;top:16px;right:-20px;background:var(--primary);color:#fff;padding:4px 36px;font-size:12px;font-weight:700;transform:rotate(45deg) translateX(-8px);transform-origin:center;">MELHOR OFERTA</div>
        <p style="color:var(--primary);font-size:14px;font-weight:600;margin-bottom:8px;">ANUAL</p>
        <div style="font-size:40px;font-weight:800;margin-bottom:4px;">R$&nbsp;79<span style="font-size:18px;font-weight:400;color:var(--text-muted)">,90/ano</span></div>
        <p style="color:var(--success);font-size:13px;font-weight:600;margin-bottom:24px;">Economia de R$ 38,90 vs mensal</p>
        <button class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;" onclick="checkout('yearly')">
          <i class="fas fa-crown"></i> Assinar Anual
        </button>
      </div>
    </div>
    `}

    <!-- Features grid -->
    <h2 style="font-size:22px;font-weight:700;margin-bottom:24px;text-align:center;">O que está incluso no Premium</h2>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin-bottom:48px;">
      ${[
        ['fa-chart-bar','Gráficos Avançados','Visualização de tendências dos últimos 6 meses, gráfico de barras e linha.'],
        ['fa-file-excel','Exportar para Excel','Baixe seus gastos em formato .xlsx para análise no Excel ou Google Sheets.'],
        ['fa-filter','Filtros Avançados','Filtre por categoria, intervalo de datas e valor mínimo/máximo.'],
        ['fa-bullseye','Metas Mensais','Defina um orçamento por categoria e acompanhe o progresso.'],
        ['fa-bell','Alertas de Gastos','Receba alertas quando ultrapassar o orçamento definido.'],
        ['fa-infinity','Sem Anúncios','Experiência limpa sem nenhuma publicidade.'],
      ].map(([icon, title, desc]) => `
        <div class="card" style="padding:20px;display:flex;align-items:flex-start;gap:14px;">
          <div style="width:40px;height:40px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
            <i class="fas ${icon}" style="color:white;font-size:16px;"></i>
          </div>
          <div><p style="font-weight:700;margin-bottom:4px;">${title}</p><p style="font-size:13px;color:var(--text-muted);">${desc}</p></div>
        </div>
      `).join('')}
    </div>
  </div>
  `, `
    function toggleTheme(){const c=document.documentElement.getAttribute('data-theme')||'light',n=c==='light'?'dark':'light';document.documentElement.setAttribute('data-theme',n);localStorage.setItem('theme',n);document.getElementById('themeIcon').className=n==='dark'?'fas fa-sun':'fas fa-moon';}
    (function(){const t=localStorage.getItem('theme')||'light';document.getElementById('themeIcon').className=t==='dark'?'fas fa-sun':'fas fa-moon';})();
    async function checkout(plan){
      const r=await fetch('/api/stripe/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({plan})});
      const d=await r.json();
      if(d.url)window.location.href=d.url;
      else alert('Stripe não configurado ainda. Configure STRIPE_SECRET_KEY nas variáveis de ambiente.');
    }
  `))
})

// ─── Privacy & Terms Pages ────────────────────────────────────────────────────
app.get('/privacy', (c) => c.html(page('Política de Privacidade', `
<div style="max-width:800px;margin:0 auto;padding:48px 24px;">
  <h1 style="font-size:28px;font-weight:700;margin-bottom:8px;">Política de Privacidade</h1>
  <p style="color:var(--text-muted);margin-bottom:32px;">Última atualização: ${new Date().toLocaleDateString('pt-BR')}</p>
  ${privacyContent()}
  <p style="margin-top:32px;"><a href="/">&larr; Voltar ao app</a></p>
</div>`)))

app.get('/terms', (c) => c.html(page('Termos de Uso', `
<div style="max-width:800px;margin:0 auto;padding:48px 24px;">
  <h1 style="font-size:28px;font-weight:700;margin-bottom:8px;">Termos de Uso</h1>
  <p style="color:var(--text-muted);margin-bottom:32px;">Última atualização: ${new Date().toLocaleDateString('pt-BR')}</p>
  ${termsContent()}
  <p style="margin-top:32px;"><a href="/">&larr; Voltar ao app</a></p>
</div>`)))

function privacyContent(): string {
  return `
  <div style="line-height:1.8;color:var(--text);">
    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">1. Informações que coletamos</h2>
    <p>Ao usar o GastosMes, coletamos as seguintes informações:</p>
    <ul style="padding-left:20px;margin-top:8px;">
      <li><strong>Dados de conta:</strong> nome, e-mail e senha (armazenada com hash SHA-256)</li>
      <li><strong>Dados financeiros:</strong> registros de gastos, categorias e valores inseridos por você</li>
      <li><strong>Dados de uso:</strong> páginas acessadas, interações com o app</li>
      <li><strong>Dados de pagamento:</strong> gerenciados pelo Stripe (não armazenamos dados de cartão)</li>
      <li><strong>Dados de acesso social:</strong> nome e e-mail do Google, se usar login via Google</li>
    </ul>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">2. Como usamos suas informações</h2>
    <ul style="padding-left:20px;">
      <li>Fornecer e melhorar os serviços do GastosMes</li>
      <li>Processar pagamentos de assinatura Premium</li>
      <li>Enviar e-mails transacionais (recuperação de senha, confirmações)</li>
      <li>Exibir publicidade relevante (Google AdSense) para usuários da versão gratuita</li>
      <li>Análise de uso para melhorar a experiência</li>
    </ul>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">3. Compartilhamento de dados</h2>
    <p>Não vendemos seus dados. Compartilhamos somente com:</p>
    <ul style="padding-left:20px;margin-top:8px;">
      <li><strong>Stripe:</strong> processamento de pagamentos</li>
      <li><strong>Google:</strong> autenticação OAuth e exibição de anúncios</li>
      <li><strong>Resend:</strong> envio de e-mails transacionais</li>
      <li><strong>Cloudflare:</strong> infraestrutura e hospedagem</li>
    </ul>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">4. Cookies e tecnologias similares</h2>
    <p>Usamos cookies para:</p>
    <ul style="padding-left:20px;margin-top:8px;">
      <li><strong>Essenciais:</strong> autenticação e segurança da sessão</li>
      <li><strong>Funcionais:</strong> preferências de tema (claro/escuro)</li>
      <li><strong>Publicidade:</strong> Google AdSense (apenas com seu consentimento)</li>
      <li><strong>Análise:</strong> comportamento de uso anônimo (apenas com consentimento)</li>
    </ul>
    <p style="margin-top:8px;">Você pode gerenciar suas preferências de cookies a qualquer momento nas configurações do app.</p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">5. Seus direitos (LGPD)</h2>
    <p>Conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018), você tem direito a:</p>
    <ul style="padding-left:20px;margin-top:8px;">
      <li>Acessar seus dados pessoais</li>
      <li>Corrigir dados incompletos ou inexatos</li>
      <li>Solicitar a exclusão dos seus dados</li>
      <li>Revogar o consentimento a qualquer momento</li>
      <li>Portabilidade dos dados</li>
    </ul>
    <p style="margin-top:8px;">Para exercer seus direitos, entre em contato: <strong>privacidade@gastosmes.app</strong></p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">6. Retenção de dados</h2>
    <p>Seus dados são mantidos enquanto sua conta estiver ativa. Ao excluir a conta, todos os dados são removidos em até 30 dias.</p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">7. Segurança</h2>
    <p>Utilizamos criptografia em trânsito (HTTPS/TLS), senhas com hash criptográfico e infraestrutura Cloudflare com proteção DDoS.</p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">8. Contato</h2>
    <p>Encarregado de Proteção de Dados (DPO): <strong>privacidade@gastosmes.app</strong></p>
  </div>`
}

function termsContent(): string {
  return `
  <div style="line-height:1.8;color:var(--text);">
    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">1. Aceitação dos Termos</h2>
    <p>Ao criar uma conta no GastosMes, você concorda com estes Termos de Uso. Se não concordar, não utilize o serviço.</p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">2. Descrição do Serviço</h2>
    <p>O GastosMes é uma calculadora de gastos mensais que permite registrar, categorizar e visualizar suas despesas pessoais. Oferecemos planos gratuito e premium.</p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">3. Conta de Usuário</h2>
    <ul style="padding-left:20px;">
      <li>Você é responsável pela segurança da sua senha</li>
      <li>Não compartilhe suas credenciais de acesso</li>
      <li>Uma conta por pessoa física</li>
      <li>Você deve ter pelo menos 16 anos para usar o serviço</li>
    </ul>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">4. Plano Gratuito e Premium</h2>
    <p>O plano gratuito inclui funcionalidades básicas com exibição de anúncios. O plano Premium remove anúncios e adiciona funcionalidades avançadas. Preços e condições estão na <a href="/premium">página de planos</a>.</p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">5. Pagamentos e Cancelamento</h2>
    <ul style="padding-left:20px;">
      <li>Assinaturas são cobradas via Stripe (cartão de crédito)</li>
      <li>Você pode cancelar a qualquer momento pelo portal do cliente</li>
      <li>Não há reembolsos para períodos parcialmente utilizados</li>
      <li>Preços podem ser alterados com aviso prévio de 30 dias</li>
    </ul>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">6. Uso Adequado</h2>
    <p>É proibido usar o GastosMes para atividades ilegais, fraude, engenharia reversa ou tentativas de acesso não autorizado.</p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">7. Limitação de Responsabilidade</h2>
    <p>O GastosMes é uma ferramenta de controle pessoal. Não nos responsabilizamos por decisões financeiras tomadas com base nos dados registrados no app.</p>

    <h2 style="font-size:18px;font-weight:700;margin:24px 0 8px;">8. Contato</h2>
    <p>Dúvidas: <strong>contato@gastosmes.app</strong></p>
  </div>`
}

// ─── Dashboard ────────────────────────────────────────────────────────────────
app.get('/', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const user = await c.env.DB.prepare('SELECT name,email,avatar_url,is_premium FROM users WHERE id=?').bind(userId).first() as any
  const isPremium = user?.is_premium === 1

  const DASH_SCRIPT = `
// ── State ──────────────────────────────────────────────────────────────────
let expenses=[],categories=[],summary={total:0,byCategory:[],user:null,trend:[]};
let currentMonth=new Date().toISOString().slice(0,7);
let editingId=null,chartInstance=null,trendChartInstance=null;
let isPremium=${isPremium};
let activeView='overview'; // overview | trend | detail
let filterCat='',filterMin='',filterMax='';

// ── Theme ──────────────────────────────────────────────────────────────────
function toggleTheme(){
  const c=document.documentElement.getAttribute('data-theme')||'light',n=c==='light'?'dark':'light';
  document.documentElement.setAttribute('data-theme',n);localStorage.setItem('theme',n);
  document.getElementById('themeIcon').className=n==='dark'?'fas fa-sun':'fas fa-moon';
  if(chartInstance)setTimeout(renderChart,100);
  if(trendChartInstance)setTimeout(renderTrendChart,100);
}
(function(){const t=localStorage.getItem('theme')||'light';const el=document.getElementById('themeIcon');if(el)el.className=t==='dark'?'fas fa-sun':'fas fa-moon';})();

// ── Format ─────────────────────────────────────────────────────────────────
const fmt=v=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v);
const fmtDate=d=>{if(!d)return'';const[y,m,day]=d.split('-');return day+'/'+m+'/'+y};
function monthLabel(m){const[y,mo]=m.split('-');return['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'][parseInt(mo)-1]+' '+y}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// ── API ─────────────────────────────────────────────────────────────────────
const api=async(url,opts={})=>(await fetch(url,{headers:{'Content-Type':'application/json'},...opts})).json();

// ── Load ────────────────────────────────────────────────────────────────────
async function loadAll(){
  const[expData,sumData,catData]=await Promise.all([
    api('/api/expenses?month='+currentMonth),
    api('/api/summary?month='+currentMonth),
    api('/api/categories')
  ]);
  expenses=expData.expenses||[];
  summary=sumData;
  categories=catData.categories||[];
  renderAll();
}

// ── Render ──────────────────────────────────────────────────────────────────
function renderAll(){
  document.getElementById('monthLabel').textContent=monthLabel(currentMonth);
  renderCards();
  renderChart();
  renderCategoryBreakdown();
  renderExpenses();
  populateCategoryOptions();
  if(isPremium&&activeView==='trend')renderTrendChart();
  // AdSense placeholder para users free
  const adZone=document.getElementById('adZone');
  if(adZone)adZone.style.display=isPremium?'none':'block';
}

function renderCards(){
  const days=new Date(currentMonth.split('-')[0],currentMonth.split('-')[1],0).getDate();
  document.getElementById('totalCard').innerHTML=
    '<div style="font-size:12px;color:var(--text-muted);font-weight:600;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;"><i class="fas fa-wallet"></i> Total do Mês</div>'+
    '<div style="font-size:30px;font-weight:800;color:var(--primary);line-height:1;">'+fmt(summary.total)+'</div>'+
    '<div style="font-size:12px;color:var(--text-muted);margin-top:6px;">'+expenses.length+' transaç'+(expenses.length===1?'ão':'ões')+'</div>';
  document.getElementById('avgCard').innerHTML=
    '<div style="font-size:12px;color:var(--text-muted);font-weight:600;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;"><i class="fas fa-calendar-day"></i> Média Diária</div>'+
    '<div style="font-size:30px;font-weight:800;color:#10b981;line-height:1;">'+fmt(summary.total/days)+'</div>'+
    '<div style="font-size:12px;color:var(--text-muted);margin-top:6px;">Média por dia útil</div>';
  const top=(summary.byCategory||[]).filter(c=>c.total>0)[0];
  document.getElementById('topCard').innerHTML=
    '<div style="font-size:12px;color:var(--text-muted);font-weight:600;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;"><i class="fas fa-fire"></i> Maior Categoria</div>'+
    '<div style="font-size:20px;font-weight:800;color:#f59e0b;line-height:1;">'+(top?esc(top.name):'—')+'</div>'+
    '<div style="font-size:12px;color:var(--text-muted);margin-top:6px;">'+(top?fmt(top.total):'Nenhum gasto')+'</div>';
}

function renderChart(){
  const canvas=document.getElementById('pieChart');if(!canvas)return;
  const data=(summary.byCategory||[]).filter(c=>c.total>0);
  if(!data.length){canvas.parentElement.innerHTML='<div style="text-align:center;color:var(--text-muted);padding:40px 0;"><i class="fas fa-chart-pie" style="font-size:40px;opacity:.2;display:block;margin-bottom:8px;"></i>Sem dados</div>';return;}
  if(chartInstance){chartInstance.destroy();chartInstance=null;}
  const isDark=document.documentElement.getAttribute('data-theme')==='dark';
  chartInstance=new Chart(canvas,{type:'doughnut',data:{labels:data.map(c=>c.name),datasets:[{data:data.map(c=>c.total),backgroundColor:data.map(c=>c.color),borderWidth:2,borderColor:isDark?'#1e293b':'#fff'}]},options:{responsive:true,plugins:{legend:{display:false},tooltip:{callbacks:{label:ctx=>' '+ctx.label+': '+fmt(ctx.parsed)+' ('+(ctx.parsed/summary.total*100).toFixed(1)+'%)'}}}},cutout:'68%'});
}

function renderTrendChart(){
  if(!isPremium)return;
  const canvas=document.getElementById('trendChart');if(!canvas)return;
  const trend=summary.trend||[];
  if(!trend.length){canvas.parentElement.innerHTML='<div style="text-align:center;color:var(--text-muted);padding:40px;">Sem dados de tendência</div>';return;}
  if(trendChartInstance){trendChartInstance.destroy();trendChartInstance=null;}
  const isDark=document.documentElement.getAttribute('data-theme')==='dark';
  trendChartInstance=new Chart(canvas,{type:'bar',data:{labels:trend.map(t=>monthLabel(t.month).split(' ')[0]),datasets:[{label:'Total Mensal',data:trend.map(t=>t.total),backgroundColor:'rgba(99,102,241,.7)',borderColor:'rgba(99,102,241,1)',borderWidth:2,borderRadius:6}]},options:{responsive:true,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>fmt(v)},grid:{color:isDark?'rgba(255,255,255,.05)':'rgba(0,0,0,.05)'}},x:{grid:{display:false}}}}});
}

function renderCategoryBreakdown(){
  const el=document.getElementById('catBreakdown');if(!el)return;
  const data=(summary.byCategory||[]).filter(c=>c.total>0);
  if(!data.length){el.innerHTML='<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px;">Nenhum gasto registrado</p>';return;}
  el.innerHTML=data.map(c=>{const pct=summary.total>0?((c.total/summary.total)*100).toFixed(1):0;return'<div style="margin-bottom:14px;"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;"><span style="font-size:13px;font-weight:600;display:flex;align-items:center;gap:6px;"><i class="fas '+c.icon+'" style="color:'+c.color+'"></i>'+esc(c.name)+'</span><span style="font-size:13px;font-weight:700;">'+fmt(c.total)+'</span></div><div style="background:var(--bg-input);border-radius:99px;height:6px;"><div style="background:'+c.color+';width:'+pct+'%;height:100%;border-radius:99px;transition:width .5s ease;"></div></div><div style="font-size:11px;color:var(--text-muted);margin-top:2px;">'+pct+'% · '+c.count+' itens</div></div>';}).join('');
}

function getFilteredExpenses(){
  return expenses.filter(e=>{
    if(filterCat&&String(e.category_id)!==filterCat)return false;
    if(filterMin&&e.amount<parseFloat(filterMin))return false;
    if(filterMax&&e.amount>parseFloat(filterMax))return false;
    return true;
  });
}

function renderExpenses(){
  const el=document.getElementById('expenseList');if(!el)return;
  const list=getFilteredExpenses();
  if(!list.length){el.innerHTML='<div style="text-align:center;padding:48px 24px;"><i class="fas fa-receipt" style="font-size:48px;color:var(--border);margin-bottom:16px;display:block;"></i><p style="color:var(--text-muted);">Nenhum gasto encontrado.</p></div>';return;}
  el.innerHTML=list.map(e=>'<div style="display:flex;align-items:center;gap:12px;padding:13px 0;border-bottom:1px solid var(--border);"><div style="width:38px;height:38px;border-radius:10px;background:'+(e.cat_color||'#64748b')+'22;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><i class="fas '+(e.cat_icon||'fa-tag')+'" style="color:'+(e.cat_color||'#64748b')+';font-size:15px;"></i></div><div style="flex:1;min-width:0;"><div style="font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+esc(e.description)+'</div><div style="font-size:12px;color:var(--text-muted);">'+(e.cat_name||'Sem categoria')+' · '+fmtDate(e.date)+'</div></div><div style="font-size:16px;font-weight:700;color:var(--primary);flex-shrink:0;">'+fmt(e.amount)+'</div><div style="display:flex;gap:6px;flex-shrink:0;"><button class="btn btn-ghost" style="padding:6px 10px;" onclick="openEdit('+e.id+')"><i class="fas fa-pen" style="font-size:11px;"></i></button><button class="btn btn-danger" onclick="deleteExpense('+e.id+')"><i class="fas fa-trash" style="font-size:11px;"></i></button></div></div>').join('');
}

function populateCategoryOptions(){
  ['expCat','editExpCat','filterCatSel'].forEach(id=>{
    const s=document.getElementById(id);if(!s)return;
    const v=s.value;
    s.innerHTML=(id==='filterCatSel'?'<option value="">Todas</option>':'<option value="">Sem categoria</option>')+categories.map(c=>'<option value="'+c.id+'">'+esc(c.name)+'</option>').join('');
    s.value=v;
  });
}

// ── Month Nav ──────────────────────────────────────────────────────────────
function changeMonth(d){
  const[y,m]=currentMonth.split('-').map(Number);
  const dt=new Date(y,m-1+d,1);
  currentMonth=dt.getFullYear()+'-'+String(dt.getMonth()+1).padStart(2,'0');
  loadAll();
}

// ── Add Expense ────────────────────────────────────────────────────────────
function openAddModal(){
  document.getElementById('expDate').value=new Date().toISOString().split('T')[0];
  document.getElementById('expDesc').value='';
  document.getElementById('expAmount').value='';
  document.getElementById('expCat').value='';
  document.getElementById('addModal').style.display='flex';
}
function closeAddModal(){document.getElementById('addModal').style.display='none';}
async function submitExpense(){
  const desc=document.getElementById('expDesc').value.trim();
  const amt=document.getElementById('expAmount').value;
  const cat=document.getElementById('expCat').value;
  const date=document.getElementById('expDate').value;
  if(!desc||!amt||!date)return alert('Preencha todos os campos.');
  await api('/api/expenses',{method:'POST',body:JSON.stringify({description:desc,amount:parseFloat(amt),category_id:cat||null,date})});
  closeAddModal();loadAll();
}

// ── Edit Expense ───────────────────────────────────────────────────────────
function openEdit(id){
  const e=expenses.find(x=>x.id===id);if(!e)return;
  editingId=id;
  document.getElementById('editExpDesc').value=e.description;
  document.getElementById('editExpAmount').value=e.amount;
  document.getElementById('editExpCat').value=e.category_id||'';
  document.getElementById('editExpDate').value=e.date;
  document.getElementById('editModal').style.display='flex';
}
function closeEditModal(){document.getElementById('editModal').style.display='none';editingId=null;}
async function submitEdit(){
  if(!editingId)return;
  const desc=document.getElementById('editExpDesc').value.trim();
  const amt=document.getElementById('editExpAmount').value;
  const cat=document.getElementById('editExpCat').value;
  const date=document.getElementById('editExpDate').value;
  if(!desc||!amt||!date)return alert('Preencha todos os campos.');
  await api('/api/expenses/'+editingId,{method:'PUT',body:JSON.stringify({description:desc,amount:parseFloat(amt),category_id:cat||null,date})});
  closeEditModal();loadAll();
}
async function deleteExpense(id){
  if(!confirm('Remover este gasto?'))return;
  await api('/api/expenses/'+id,{method:'DELETE'});loadAll();
}

// ── Categories ─────────────────────────────────────────────────────────────
const catIcons=['fa-home','fa-utensils','fa-car','fa-heart','fa-gamepad','fa-graduation-cap','fa-shopping-bag','fa-bolt','fa-music','fa-plane','fa-dumbbell','fa-baby','fa-dog','fa-laptop','fa-tshirt','fa-pills','fa-tag','fa-ellipsis-h'];
async function openCategories(){renderCategoriesModal();document.getElementById('catModal').style.display='flex';}
function closeCatModal(){document.getElementById('catModal').style.display='none';}
function renderCategoriesModal(){
  document.getElementById('catList').innerHTML=categories.map(c=>'<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);"><div style="width:32px;height:32px;border-radius:8px;background:'+c.color+'22;display:flex;align-items:center;justify-content:center;"><i class="fas '+c.icon+'" style="color:'+c.color+'"></i></div><span style="flex:1;font-weight:600;font-size:14px;">'+esc(c.name)+'</span><button class="btn btn-danger" onclick="deleteCategory('+c.id+')"><i class="fas fa-trash" style="font-size:11px;"></i></button></div>').join('');
  const s=document.getElementById('newCatIcon');
  if(s&&!s.children.length)catIcons.forEach(ic=>{const o=document.createElement('option');o.value=ic;o.textContent=ic.replace('fa-','');s.appendChild(o);});
}
async function addCategory(){
  const name=document.getElementById('newCatName').value.trim();
  const color=document.getElementById('newCatColor').value;
  const icon=document.getElementById('newCatIcon').value;
  if(!name)return alert('Informe o nome.');
  await api('/api/categories',{method:'POST',body:JSON.stringify({name,color,icon})});
  document.getElementById('newCatName').value='';
  const d=await api('/api/categories');categories=d.categories||[];
  renderCategoriesModal();populateCategoryOptions();
}
async function deleteCategory(id){
  if(!confirm('Remover esta categoria?'))return;
  await api('/api/categories/'+id,{method:'DELETE'});
  const d=await api('/api/categories');categories=d.categories||[];
  renderCategoriesModal();populateCategoryOptions();
}

// ── Premium Filters (apenas premium) ──────────────────────────────────────
function applyFilters(){
  if(!isPremium){showPremiumNag();return;}
  filterCat=document.getElementById('filterCatSel').value;
  filterMin=document.getElementById('filterMin').value;
  filterMax=document.getElementById('filterMax').value;
  renderExpenses();
}
function clearFilters(){filterCat='';filterMin='';filterMax='';document.getElementById('filterCatSel').value='';document.getElementById('filterMin').value='';document.getElementById('filterMax').value='';renderExpenses();}

// ── Views (trend apenas premium) ───────────────────────────────────────────
function setView(v){
  if(v==='trend'&&!isPremium){showPremiumNag();return;}
  activeView=v;
  ['overview','trend','detail'].forEach(n=>{
    const el=document.getElementById('view-'+n);if(el)el.style.display=n===v?'block':'none';
    const btn=document.getElementById('vbtn-'+n);if(btn){btn.className='tab-btn'+(n===v?' active':'');}
  });
  if(v==='trend')renderTrendChart();
}

function showPremiumNag(){
  document.getElementById('premiumNag').style.display='flex';
}
function closePremiumNag(){document.getElementById('premiumNag').style.display='none';}

// ── PDF Export ─────────────────────────────────────────────────────────────
async function exportPDF(){
  const{jsPDF}=window.jspdf;
  const doc=new jsPDF();
  doc.setFillColor(99,102,241);doc.rect(0,0,210,40,'F');
  doc.setTextColor(255,255,255);doc.setFontSize(20);doc.setFont('helvetica','bold');
  doc.text('GastosMes',14,18);doc.setFontSize(11);doc.setFont('helvetica','normal');
  doc.text('Relatório — '+monthLabel(currentMonth),14,28);
  if(summary.user)doc.text('Usuário: '+summary.user.name,14,36);
  doc.setFillColor(245,247,255);doc.roundedRect(14,46,182,22,4,4,'F');
  doc.setTextColor(99,102,241);doc.setFontSize(13);doc.setFont('helvetica','bold');
  doc.text('Total:',20,57);doc.text(fmt(summary.total),60,57);
  doc.setTextColor(100);doc.setFontSize(10);doc.setFont('helvetica','normal');
  doc.text(expenses.length+' transações',20,64);
  let y=80;doc.setTextColor(30,30,30);doc.setFontSize(12);doc.setFont('helvetica','bold');doc.text('Por Categoria',14,y);y+=6;
  const catData=(summary.byCategory||[]).filter(c=>c.total>0);
  if(catData.length){doc.autoTable({startY:y,head:[['Categoria','Qtd','Total','%']],body:catData.map(c=>[c.name,c.count,fmt(c.total),summary.total>0?((c.total/summary.total)*100).toFixed(1)+'%':'0%']),styles:{fontSize:10,cellPadding:5},headStyles:{fillColor:[99,102,241],textColor:255,fontStyle:'bold'},alternateRowStyles:{fillColor:[248,250,255]},margin:{left:14,right:14}});y=doc.lastAutoTable.finalY+14;}
  doc.setFontSize(12);doc.setFont('helvetica','bold');doc.setTextColor(30,30,30);doc.text('Transações',14,y);y+=6;
  if(expenses.length){doc.autoTable({startY:y,head:[['Data','Descrição','Categoria','Valor']],body:expenses.map(e=>[fmtDate(e.date),e.description,e.cat_name||'—',fmt(e.amount)]),styles:{fontSize:9,cellPadding:4},headStyles:{fillColor:[30,41,59],textColor:255,fontStyle:'bold'},alternateRowStyles:{fillColor:[248,250,252]},columnStyles:{3:{halign:'right',fontStyle:'bold'}},margin:{left:14,right:14}});}
  const n=doc.internal.getNumberOfPages();for(let i=1;i<=n;i++){doc.setPage(i);doc.setFontSize(8);doc.setTextColor(150);doc.text('GastosMes · '+new Date().toLocaleDateString('pt-BR')+' · Página '+i+' de '+n,14,290);}
  doc.save('gastos-'+currentMonth+'.pdf');
}

// ── Excel Export (Premium) ─────────────────────────────────────────────────
function exportExcel(){
  if(!isPremium){showPremiumNag();return;}
  const wb=XLSX.utils.book_new();
  // Sheet 1: Transações
  const wsData=[['Data','Descrição','Categoria','Valor (R$)'],...expenses.map(e=>[e.date,e.description,e.cat_name||'',e.amount])];
  const ws=XLSX.utils.aoa_to_sheet(wsData);
  ws['!cols']=[{wch:12},{wch:30},{wch:20},{wch:14}];
  XLSX.utils.book_append_sheet(wb,ws,'Transações');
  // Sheet 2: Resumo por Categoria
  const catData=(summary.byCategory||[]).filter(c=>c.total>0);
  const wsCat=[['Categoria','Total (R$)','Qtd','%'],...catData.map(c=>[c.name,c.total,c.count,summary.total>0?+((c.total/summary.total)*100).toFixed(1):0])];
  const wsc=XLSX.utils.aoa_to_sheet(wsCat);
  XLSX.utils.book_append_sheet(wb,wsc,'Por Categoria');
  XLSX.writeFile(wb,'gastos-'+currentMonth+'.xlsx');
}

// ── Modal backdrop close ───────────────────────────────────────────────────
window.addEventListener('click',e=>{
  if(e.target.classList.contains('modal-overlay')){closeAddModal();closeEditModal();closeCatModal();closePremiumNag();}
});

// ── Init ────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded',()=>{
  loadAll();
  const urlParams=new URLSearchParams(window.location.search);
  if(urlParams.get('premium')==='success'){
    document.getElementById('premiumSuccess').style.display='flex';
    window.history.replaceState({},'','/');
  }
});
`

  return c.html(page('Dashboard', `
<!-- Navbar -->
<nav style="background:var(--bg-card);border-bottom:1px solid var(--border);position:sticky;top:0;z-index:100;box-shadow:var(--shadow);">
  <div style="max-width:1200px;margin:0 auto;padding:0 20px;height:62px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
    <div style="display:flex;align-items:center;gap:10px;">
      <div style="width:36px;height:36px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:10px;display:flex;align-items:center;justify-content:center;">
        <i class="fas fa-wallet" style="color:white;font-size:16px;"></i>
      </div>
      <span style="font-weight:700;font-size:18px;letter-spacing:-.3px;">GastosMes</span>
      ${isPremium ? '<span class="badge badge-premium" style="font-size:11px;padding:2px 8px;"><i class="fas fa-crown"></i>&nbsp;Premium</span>' : ''}
    </div>
    <div style="display:flex;align-items:center;gap:6px;">
      ${!isPremium ? `<a href="/premium" class="btn btn-primary" style="padding:7px 14px;font-size:13px;"><i class="fas fa-crown"></i><span class="hide-mobile"> Premium</span></a>` : ''}
      <button class="btn btn-ghost" onclick="openCategories()" style="padding:7px 12px;"><i class="fas fa-tags"></i><span class="hide-mobile" style="margin-left:4px;">Categorias</span></button>
      <button class="btn btn-ghost" onclick="exportPDF()" style="padding:7px 12px;"><i class="fas fa-file-pdf" style="color:#ef4444;"></i><span class="hide-mobile" style="margin-left:4px;">PDF</span></button>
      ${isPremium ? `<button class="btn btn-ghost" onclick="exportExcel()" style="padding:7px 12px;"><i class="fas fa-file-excel" style="color:#10b981;"></i><span class="hide-mobile" style="margin-left:4px;">Excel</span></button>` : ''}
      <button class="btn btn-ghost" onclick="toggleTheme()" style="padding:7px 12px;"><i id="themeIcon" class="fas fa-moon"></i></button>
      <a href="/api/auth/logout" class="btn btn-ghost" style="padding:7px 12px;"><i class="fas fa-sign-out-alt"></i></a>
    </div>
  </div>
</nav>

<!-- Main -->
<main style="max-width:1200px;margin:0 auto;padding:24px 20px;">

  <!-- Month nav + New -->
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:22px;flex-wrap:wrap;gap:12px;">
    <div style="display:flex;align-items:center;gap:10px;">
      <button class="btn btn-ghost" onclick="changeMonth(-1)" style="padding:8px 13px;"><i class="fas fa-chevron-left"></i></button>
      <span id="monthLabel" style="font-size:19px;font-weight:700;min-width:190px;text-align:center;"></span>
      <button class="btn btn-ghost" onclick="changeMonth(1)" style="padding:8px 13px;"><i class="fas fa-chevron-right"></i></button>
    </div>
    <button class="btn btn-primary" onclick="openAddModal()"><i class="fas fa-plus"></i> Novo Gasto</button>
  </div>

  <!-- Summary Cards -->
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-bottom:20px;">
    <div class="card" id="totalCard" style="padding:20px;"></div>
    <div class="card" id="avgCard" style="padding:20px;"></div>
    <div class="card" id="topCard" style="padding:20px;"></div>
  </div>

  <!-- AdSense Placeholder (hidden for premium) -->
  <div id="adZone" style="display:none;margin-bottom:20px;">
    <!-- Google AdSense Ad Unit -->
    <div style="background:var(--bg-card);border:1px dashed var(--border);border-radius:var(--radius);padding:16px;text-align:center;color:var(--text-muted);font-size:13px;">
      <ins class="adsbygoogle"
        style="display:block;min-height:90px;"
        data-ad-client="ca-pub-XXXXXXXXXXXXXXXX"
        data-ad-slot="XXXXXXXXXX"
        data-ad-format="auto"
        data-full-width-responsive="true"></ins>
      <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
    </div>
  </div>

  <!-- View Tabs -->
  <div style="display:flex;border-bottom:1px solid var(--border);margin-bottom:20px;gap:0;">
    <button class="tab-btn active" id="vbtn-overview" onclick="setView('overview')"><i class="fas fa-chart-pie"></i> Visão Geral</button>
    <button class="tab-btn" id="vbtn-trend" onclick="setView('trend')">
      <i class="fas fa-chart-bar"></i> Tendência ${!isPremium ? '<span class="badge badge-premium" style="font-size:10px;padding:1px 6px;margin-left:2px;"><i class="fas fa-crown"></i></span>' : ''}
    </button>
    <button class="tab-btn" id="vbtn-detail" onclick="setView('detail')"><i class="fas fa-list"></i> Detalhes</button>
  </div>

  <!-- View: Overview -->
  <div id="view-overview">
    <div style="display:grid;grid-template-columns:280px 1fr;gap:18px;margin-bottom:20px;" class="grid-2">
      <div class="card" style="padding:20px;">
        <h3 style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:14px;">Distribuição</h3>
        <canvas id="pieChart" height="200"></canvas>
      </div>
      <div class="card" style="padding:20px;">
        <h3 style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:14px;">Por Categoria</h3>
        <div id="catBreakdown"></div>
      </div>
    </div>
  </div>

  <!-- View: Trend (Premium) -->
  <div id="view-trend" style="display:none;">
    <div class="card" style="padding:24px;margin-bottom:20px;">
      <h3 style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:16px;"><i class="fas fa-chart-bar"></i> Evolução dos Últimos 6 Meses</h3>
      <canvas id="trendChart" height="120"></canvas>
    </div>
  </div>

  <!-- View: Detail (com filtros premium) -->
  <div id="view-detail" style="display:none;">
    <div class="card" style="padding:16px;margin-bottom:16px;display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;">
      <div>
        <label>Categoria ${!isPremium?'<span class="badge badge-premium" style="font-size:10px;padding:1px 6px;"><i class="fas fa-crown"></i></span>':''}</label>
        <select class="input" id="filterCatSel" style="min-width:160px;" ${!isPremium?'onclick="showPremiumNag();return false;"':''}></select>
      </div>
      <div>
        <label>Valor mín. ${!isPremium?'<span class="badge badge-premium" style="font-size:10px;padding:1px 6px;"><i class="fas fa-crown"></i></span>':''}</label>
        <input class="input" type="number" id="filterMin" style="width:110px;" placeholder="0,00" ${!isPremium?'onclick="showPremiumNag();"':''} />
      </div>
      <div>
        <label>Valor máx. ${!isPremium?'<span class="badge badge-premium" style="font-size:10px;padding:1px 6px;"><i class="fas fa-crown"></i></span>':''}</label>
        <input class="input" type="number" id="filterMax" style="width:110px;" placeholder="0,00" ${!isPremium?'onclick="showPremiumNag();"':''} />
      </div>
      <button class="btn btn-primary" onclick="applyFilters()"><i class="fas fa-filter"></i> Filtrar</button>
      <button class="btn btn-ghost" onclick="clearFilters()">Limpar</button>
    </div>
  </div>

  <!-- Expenses List (shared) -->
  <div class="card" style="padding:20px;">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
      <h3 style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;">Transações</h3>
    </div>
    <div id="expenseList"></div>
  </div>
</main>

<!-- Add Modal -->
<div id="addModal" class="modal-overlay" style="display:none;">
  <div class="card" style="width:100%;max-width:440px;padding:28px;" onclick="event.stopPropagation()">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:22px;">
      <h2 style="font-size:18px;font-weight:700;"><i class="fas fa-plus-circle" style="color:var(--primary);"></i> Novo Gasto</h2>
      <button class="btn btn-ghost" onclick="closeAddModal()" style="padding:4px 8px;"><i class="fas fa-times"></i></button>
    </div>
    <div style="display:flex;flex-direction:column;gap:13px;">
      <div><label>Descrição *</label><input class="input" id="expDesc" type="text" placeholder="Ex: Supermercado" autocomplete="off"/></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div><label>Valor (R$) *</label><input class="input" id="expAmount" type="number" step="0.01" min="0" placeholder="0,00"/></div>
        <div><label>Data *</label><input class="input" id="expDate" type="date"/></div>
      </div>
      <div><label>Categoria</label><select class="input" id="expCat"><option value="">Sem categoria</option></select></div>
    </div>
    <div style="display:flex;gap:10px;margin-top:22px;justify-content:flex-end;">
      <button class="btn btn-ghost" onclick="closeAddModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="submitExpense()"><i class="fas fa-check"></i> Salvar</button>
    </div>
  </div>
</div>

<!-- Edit Modal -->
<div id="editModal" class="modal-overlay" style="display:none;">
  <div class="card" style="width:100%;max-width:440px;padding:28px;" onclick="event.stopPropagation()">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:22px;">
      <h2 style="font-size:18px;font-weight:700;"><i class="fas fa-pen" style="color:var(--primary);"></i> Editar Gasto</h2>
      <button class="btn btn-ghost" onclick="closeEditModal()" style="padding:4px 8px;"><i class="fas fa-times"></i></button>
    </div>
    <div style="display:flex;flex-direction:column;gap:13px;">
      <div><label>Descrição *</label><input class="input" id="editExpDesc" type="text" autocomplete="off"/></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div><label>Valor (R$) *</label><input class="input" id="editExpAmount" type="number" step="0.01" min="0"/></div>
        <div><label>Data *</label><input class="input" id="editExpDate" type="date"/></div>
      </div>
      <div><label>Categoria</label><select class="input" id="editExpCat"><option value="">Sem categoria</option></select></div>
    </div>
    <div style="display:flex;gap:10px;margin-top:22px;justify-content:flex-end;">
      <button class="btn btn-ghost" onclick="closeEditModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="submitEdit()"><i class="fas fa-check"></i> Atualizar</button>
    </div>
  </div>
</div>

<!-- Categories Modal -->
<div id="catModal" class="modal-overlay" style="display:none;">
  <div class="card" style="width:100%;max-width:480px;padding:28px;max-height:80vh;overflow-y:auto;" onclick="event.stopPropagation()">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:22px;">
      <h2 style="font-size:18px;font-weight:700;"><i class="fas fa-tags" style="color:var(--primary);"></i> Categorias</h2>
      <button class="btn btn-ghost" onclick="closeCatModal()" style="padding:4px 8px;"><i class="fas fa-times"></i></button>
    </div>
    <div style="background:var(--bg-input);border-radius:10px;padding:16px;margin-bottom:18px;">
      <p style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:10px;">NOVA CATEGORIA</p>
      <input class="input" id="newCatName" type="text" placeholder="Nome da categoria" style="margin-bottom:10px;"/>
      <div style="display:flex;gap:10px;margin-bottom:10px;">
        <div style="flex:1;"><label>Cor</label><input class="input" id="newCatColor" type="color" value="#6366f1" style="height:40px;cursor:pointer;"/></div>
        <div style="flex:2;"><label>Ícone</label><select class="input" id="newCatIcon"></select></div>
      </div>
      <button class="btn btn-primary" onclick="addCategory()"><i class="fas fa-plus"></i> Adicionar</button>
    </div>
    <div id="catList"></div>
  </div>
</div>

<!-- Premium Nag Modal -->
<div id="premiumNag" class="modal-overlay" style="display:none;">
  <div class="card" style="width:100%;max-width:400px;padding:32px;text-align:center;" onclick="event.stopPropagation()">
    <div style="width:56px;height:56px;background:linear-gradient(135deg,#f59e0b,#f97316);border-radius:14px;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
      <i class="fas fa-crown" style="color:white;font-size:24px;"></i>
    </div>
    <h2 style="font-size:20px;font-weight:700;margin-bottom:8px;">Recurso Premium</h2>
    <p style="color:var(--text-muted);margin-bottom:24px;line-height:1.6;">Este recurso está disponível apenas para assinantes Premium. Assine agora e desbloqueie gráficos de tendência, filtros avançados, exportação para Excel e muito mais!</p>
    <div style="display:flex;gap:10px;justify-content:center;">
      <button class="btn btn-ghost" onclick="closePremiumNag()">Agora não</button>
      <a href="/premium" class="btn btn-primary"><i class="fas fa-crown"></i> Ver planos</a>
    </div>
  </div>
</div>

<!-- Premium Success Toast -->
<div id="premiumSuccess" class="modal-overlay" style="display:none;">
  <div class="card" style="width:100%;max-width:380px;padding:32px;text-align:center;" onclick="event.stopPropagation()">
    <div style="width:56px;height:56px;background:linear-gradient(135deg,#10b981,#059669);border-radius:14px;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
      <i class="fas fa-check" style="color:white;font-size:24px;"></i>
    </div>
    <h2 style="font-size:20px;font-weight:700;margin-bottom:8px;">Bem-vindo ao Premium! 🎉</h2>
    <p style="color:var(--text-muted);margin-bottom:24px;">Sua assinatura foi ativada com sucesso. Aproveite todos os recursos exclusivos!</p>
    <button class="btn btn-success" onclick="document.getElementById('premiumSuccess').style.display='none';loadAll();" style="width:100%;justify-content:center;padding:12px;">Começar a usar</button>
  </div>
</div>

${cookieBar}

<style>
@media(max-width:640px){.hide-mobile{display:none}}
</style>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>
`, DASH_SCRIPT))
})

app.get('*', (c) => c.redirect('/login'))
export default app
